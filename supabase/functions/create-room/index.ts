import { handle } from '../_shared/http.ts';

Deno.serve((req) =>
  handle(req, async (body, client) => {
    const { data, error } = await client.rpc('create_room', {
      p_nickname: body.nickname,
      p_avatar_key: body.avatarKey ?? 'spark',
      p_title: body.title ?? null,
      p_settings: body.settings ?? {},
      p_pack_version_id: body.packVersionId ?? null,
    });
    if (error) throw error;
    return data;
  }),
);
