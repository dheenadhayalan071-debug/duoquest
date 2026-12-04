import { handle } from '../_shared/http.ts';

Deno.serve((req) =>
  handle(req, async (body, client) => {
    const { data, error } = await client.rpc('reveal_round', { p_round_id: body.roundId });
    if (error) throw error;
    return data;
  }),
);
