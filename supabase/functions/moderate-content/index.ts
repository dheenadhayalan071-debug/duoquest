import { handle } from '../_shared/http.ts';

// Server-side content validation gate used before publishing custom packs.
// Returns { ok, message } without throwing so the studio can show inline errors.
Deno.serve((req) =>
  handle(req, async (body, client) => {
    const { data, error } = await client.rpc('validate_pack_content', { p_content: body.content });
    if (error) throw error;
    return data;
  }),
);
