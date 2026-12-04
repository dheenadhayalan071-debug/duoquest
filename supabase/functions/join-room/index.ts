import { handle } from '../_shared/http.ts';

Deno.serve((req) =>
  handle(req, async (body, client) => {
    const { data, error } = await client.rpc('join_room', {
      p_code_or_token: body.codeOrToken,
      p_nickname: body.nickname,
      p_avatar_key: body.avatarKey ?? 'spark',
    });
    if (error) throw error;
    return data;
  }),
);
