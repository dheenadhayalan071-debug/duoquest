import { handle } from '../_shared/http.ts';

Deno.serve((req) =>
  handle(req, async (body, client) => {
    const { data, error } = await client.rpc('submit_round', {
      p_round_id: body.roundId,
      p_payload: body.payload,
      p_idempotency_key: body.idempotencyKey,
    });
    if (error) throw error;
    return data;
  }),
);
