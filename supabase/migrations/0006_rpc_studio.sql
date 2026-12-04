-- DUOQUEST 0006: creator studio RPCs — drafts, immutable published versions,
-- duplication, archival, private sharing. Published versions never mutate.

create or replace function public.pack_summary(p public.game_packs)
returns jsonb language sql stable as $$
  select jsonb_build_object(
    'id', p.id, 'title', p.title, 'description', p.description, 'mode', p.mode,
    'visibility', p.visibility, 'status', p.status, 'roundCount', p.round_count,
    'currentVersionId', p.current_version_id,
    'currentVersion', (select version from public.game_pack_versions v where v.id = p.current_version_id),
    'isSystem', p.owner_user_id is null, 'isOwner', p.owner_user_id = auth.uid(),
    'updatedAt', p.updated_at);
$$;

create or replace function public.list_my_packs()
returns jsonb language sql stable security definer set search_path = public, app_private, pg_temp as $$
  select coalesce(jsonb_agg(public.pack_summary(p) order by p.updated_at desc), '[]'::jsonb)
  from public.game_packs p where p.owner_user_id = auth.uid();
$$;

create or replace function public.list_playable_packs()
returns jsonb language sql stable security definer set search_path = public, app_private, pg_temp as $$
  select coalesce(jsonb_agg(public.pack_summary(p) order by p.owner_user_id is null desc, p.title), '[]'::jsonb)
  from public.game_packs p
  where p.status = 'published' and p.current_version_id is not null
    and (p.visibility = 'public' or p.owner_user_id = auth.uid());
$$;

create or replace function public.get_pack(p_pack_id uuid)
returns jsonb language plpgsql security definer set search_path = public, app_private, pg_temp as $$
declare
  uid uuid := app_private.require_auth();
  p public.game_packs;
  content jsonb;
  versions jsonb;
begin
  select * into p from public.game_packs where id = p_pack_id;
  if not found then raise exception 'Pack not found' using errcode = 'DQ013'; end if;
  if p.owner_user_id is distinct from uid and not (p.status = 'published' and p.visibility in ('public','unlisted')) then
    raise exception 'Pack not found' using errcode = 'DQ013';
  end if;
  if p.owner_user_id = uid then
    select v.content into content from public.game_pack_versions v
    where v.pack_id = p_pack_id order by (v.published_at is null) desc, v.version desc limit 1;
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', v.id, 'version', v.version, 'publishedAt', v.published_at, 'createdAt', v.created_at)
    order by v.version desc), '[]'::jsonb) into versions
  from public.game_pack_versions v where v.pack_id = p_pack_id and p.owner_user_id = uid;

  return public.pack_summary(p) || jsonb_build_object('content', content, 'versions', versions);
end;
$$;

create or replace function public.create_pack(p_content jsonb)
returns jsonb language plpgsql security definer set search_path = public, app_private, pg_temp as $$
declare
  uid uuid := app_private.require_auth();
  pack_id uuid;
  version_id uuid;
begin
  if not app_private.rate_limit('create_pack', 30, interval '1 hour') then
    raise exception 'Too many packs created. Try again later.' using errcode = 'DQ009';
  end if;
  perform app_private.validate_content(p_content);
  insert into public.game_packs(owner_user_id, title, description, mode, round_count)
  values (uid, p_content->>'title', nullif(p_content->>'description',''), p_content->>'mode',
    jsonb_array_length(p_content->'rounds'))
  returning id into pack_id;
  insert into public.game_pack_versions(pack_id, version, content)
  values (pack_id, 1, p_content) returning id into version_id;
  perform app_private.audit('pack.create', 'pack', pack_id);
  return jsonb_build_object('packId', pack_id, 'versionId', version_id);
end;
$$;

create or replace function public.save_pack_draft(p_pack_id uuid, p_content jsonb)
returns jsonb language plpgsql security definer set search_path = public, app_private, pg_temp as $$
declare
  uid uuid := app_private.require_auth();
  p public.game_packs;
  draft public.game_pack_versions;
  next_version int;
begin
  select * into p from public.game_packs where id = p_pack_id for update;
  if not found or p.owner_user_id is distinct from uid then
    raise exception 'Pack not found' using errcode = 'DQ013';
  end if;
  if p.status = 'archived' then
    raise exception 'Archived packs cannot be edited' using errcode = 'DQ017';
  end if;
  perform app_private.validate_content(p_content);

  select * into draft from public.game_pack_versions
  where pack_id = p_pack_id and published_at is null order by version desc limit 1;
  if found then
    update public.game_pack_versions set content = p_content where id = draft.id;
  else
    select coalesce(max(version),0)+1 into next_version from public.game_pack_versions where pack_id = p_pack_id;
    insert into public.game_pack_versions(pack_id, version, content)
    values (p_pack_id, next_version, p_content) returning * into draft;
  end if;

  update public.game_packs
  set title = p_content->>'title', description = nullif(p_content->>'description',''),
      mode = p_content->>'mode', round_count = jsonb_array_length(p_content->'rounds')
  where id = p_pack_id;
  return jsonb_build_object('versionId', draft.id, 'version', draft.version);
end;
$$;

create or replace function public.publish_pack(p_pack_id uuid)
returns jsonb language plpgsql security definer set search_path = public, app_private, pg_temp as $$
declare
  uid uuid := app_private.require_auth();
  p public.game_packs;
  draft public.game_pack_versions;
begin
  if not app_private.flag_enabled('content_publishing') then
    raise exception 'Publishing is temporarily disabled' using errcode = 'DQ017';
  end if;
  if not app_private.rate_limit('publish_pack', 20, interval '1 hour') then
    raise exception 'Too many publishes. Try again later.' using errcode = 'DQ009';
  end if;
  select * into p from public.game_packs where id = p_pack_id for update;
  if not found or p.owner_user_id is distinct from uid then
    raise exception 'Pack not found' using errcode = 'DQ013';
  end if;
  select * into draft from public.game_pack_versions
  where pack_id = p_pack_id and published_at is null order by version desc limit 1;
  if not found then
    raise exception 'No draft to publish' using errcode = 'DQ015';
  end if;
  perform app_private.validate_content(draft.content);
  update public.game_pack_versions
  set published_at = now(), checksum = encode(digest(draft.content::text, 'sha256'), 'hex')
  where id = draft.id;
  update public.game_packs set status = 'published', current_version_id = draft.id where id = p_pack_id;
  perform app_private.audit('pack.publish', 'pack', p_pack_id, jsonb_build_object('version', draft.version));
  return jsonb_build_object('versionId', draft.id, 'version', draft.version);
end;
$$;

create or replace function public.duplicate_pack(p_pack_id uuid)
returns jsonb language plpgsql security definer set search_path = public, app_private, pg_temp as $$
declare
  uid uuid := app_private.require_auth();
  p public.game_packs;
  src jsonb;
  new_id uuid;
  new_title text;
begin
  if not app_private.rate_limit('create_pack', 30, interval '1 hour') then
    raise exception 'Too many packs created. Try again later.' using errcode = 'DQ009';
  end if;
  select * into p from public.game_packs where id = p_pack_id;
  if not found then raise exception 'Pack not found' using errcode = 'DQ013'; end if;
  if p.owner_user_id = uid then
    select content into src from public.game_pack_versions
    where pack_id = p_pack_id order by (published_at is null) desc, version desc limit 1;
  elsif p.status = 'published' and p.visibility in ('public','unlisted') then
    select content into src from public.game_pack_versions where id = p.current_version_id;
  else
    raise exception 'Pack not found' using errcode = 'DQ013';
  end if;
  new_title := left(p.title, 70) || ' (copy)';
  src := jsonb_set(src, '{title}', to_jsonb(new_title));
  insert into public.game_packs(owner_user_id, title, description, mode, round_count)
  values (uid, new_title, p.description, p.mode, jsonb_array_length(src->'rounds'))
  returning id into new_id;
  insert into public.game_pack_versions(pack_id, version, content) values (new_id, 1, src);
  return jsonb_build_object('packId', new_id);
end;
$$;

create or replace function public.archive_pack(p_pack_id uuid)
returns jsonb language plpgsql security definer set search_path = public, app_private, pg_temp as $$
declare
  uid uuid := app_private.require_auth();
  p public.game_packs;
begin
  select * into p from public.game_packs where id = p_pack_id for update;
  if not found or p.owner_user_id is distinct from uid then
    raise exception 'Pack not found' using errcode = 'DQ013';
  end if;
  update public.game_packs set status = 'archived' where id = p_pack_id;
  return jsonb_build_object('archived', true);
end;
$$;

create or replace function public.delete_pack(p_pack_id uuid)
returns jsonb language plpgsql security definer set search_path = public, app_private, pg_temp as $$
declare
  uid uuid := app_private.require_auth();
  p public.game_packs;
  referenced boolean;
begin
  select * into p from public.game_packs where id = p_pack_id for update;
  if not found or p.owner_user_id is distinct from uid then
    raise exception 'Pack not found' using errcode = 'DQ013';
  end if;
  -- Active/historic sessions keep their immutable version; archive instead.
  select exists(
    select 1 from public.game_sessions s
    join public.game_pack_versions v on v.id = s.pack_version_id
    where v.pack_id = p_pack_id
  ) into referenced;
  if referenced then
    update public.game_packs set status = 'archived', owner_user_id = null where id = p_pack_id;
    return jsonb_build_object('deleted', false, 'archived', true);
  end if;
  delete from public.game_packs where id = p_pack_id;
  perform app_private.audit('pack.delete', 'pack', p_pack_id);
  return jsonb_build_object('deleted', true, 'archived', false);
end;
$$;

create or replace function public.set_pack_visibility(p_pack_id uuid, p_visibility text)
returns jsonb language plpgsql security definer set search_path = public, app_private, pg_temp as $$
declare
  uid uuid := app_private.require_auth();
  p public.game_packs;
begin
  select * into p from public.game_packs where id = p_pack_id for update;
  if not found or p.owner_user_id is distinct from uid then
    raise exception 'Pack not found' using errcode = 'DQ013';
  end if;
  if p_visibility not in ('private','unlisted') then
    raise exception 'Visibility must be private or unlisted' using errcode = 'DQ008';
  end if;
  update public.game_packs set visibility = p_visibility where id = p_pack_id;
  return jsonb_build_object('visibility', p_visibility);
end;
$$;

-- Graceful content validation for the moderate-content Edge Function / studio.
create or replace function public.validate_pack_content(p_content jsonb)
returns jsonb language plpgsql security definer set search_path = public, app_private, pg_temp as $$
begin
  perform app_private.validate_content(p_content);
  return jsonb_build_object('ok', true);
exception when others then
  return jsonb_build_object('ok', false, 'message', sqlerrm);
end;
$$;

revoke all on function public.validate_pack_content(jsonb) from public, anon;
grant execute on function public.validate_pack_content(jsonb) to authenticated;

revoke all on function public.list_my_packs() from public, anon;
revoke all on function public.list_playable_packs() from public, anon;
revoke all on function public.get_pack(uuid) from public, anon;
revoke all on function public.create_pack(jsonb) from public, anon;
revoke all on function public.save_pack_draft(uuid, jsonb) from public, anon;
revoke all on function public.publish_pack(uuid) from public, anon;
revoke all on function public.duplicate_pack(uuid) from public, anon;
revoke all on function public.archive_pack(uuid) from public, anon;
revoke all on function public.delete_pack(uuid) from public, anon;
revoke all on function public.set_pack_visibility(uuid, text) from public, anon;
grant execute on function public.list_my_packs() to authenticated;
grant execute on function public.list_playable_packs() to authenticated;
grant execute on function public.get_pack(uuid) to authenticated;
grant execute on function public.create_pack(jsonb) to authenticated;
grant execute on function public.save_pack_draft(uuid, jsonb) to authenticated;
grant execute on function public.publish_pack(uuid) to authenticated;
grant execute on function public.duplicate_pack(uuid) to authenticated;
grant execute on function public.archive_pack(uuid) to authenticated;
grant execute on function public.delete_pack(uuid) to authenticated;
grant execute on function public.set_pack_visibility(uuid, text) to authenticated;
