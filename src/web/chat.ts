import { runTurn, type TurnInput } from '@/agent/genie';
import { genieModels, type GenieModel } from '@/agent/model';
import type { GenieEvent } from '@/agent/types';
import type { Db } from '@/db/client';
import { AppError } from '@/domain/errors';
import { guarded, requireUserId } from './api';

const limit = (name: string, fallback: number) => Number(process.env[name]) || fallback;

/** Protects the model credit, so the live link keeps working for everyone. */
async function checkLimits(db: Db, userId: string) {
  const [n] = await db.query<{ mine: number; all: number }>(
    `SELECT count(*) FILTER (WHERE user_id = $1)::int AS mine, count(*)::int AS all FROM messages WHERE role = 'user' AND created_at > now() - interval '1 day'`, [userId]);
  if (n!.mine >= limit('GENIE_USER_DAILY', 100)) throw new AppError('DAILY_LIMIT', 'You have reached today’s message limit. Please come back tomorrow.');
  if (n!.all >= limit('GENIE_TOTAL_DAILY', 1500)) throw new AppError('DAILY_LIMIT', 'Genie has reached today’s message limit. Please come back tomorrow.');
}

/** Replies with one JSON event per line, so the page can show each step as it happens. */
export const handleChat = (request: Request, db: Db, models: GenieModel[] = genieModels()) => guarded(async () => {
  const userId = await requireUserId(request, db);
  const body = (await request.json().catch(() => null)) as TurnInput | null;
  const confirm = typeof body?.confirm === 'string' ? body.confirm : undefined;
  const message = typeof body?.message === 'string' ? body.message.trim() : '';
  if (!confirm && !message) throw new AppError('INVALID_INPUT', 'Write a message first.');
  if (message.length > 1000) throw new AppError('INVALID_INPUT', 'Keep the message under 1,000 characters.');
  if (!confirm) await checkLimits(db, userId);

  const encoder = new TextEncoder();
  let open = true;
  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: GenieEvent) => { if (open) controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`)); };
      try {
        await runTurn(db, userId, confirm ? { confirm } : { message }, models, send);
      } catch (error) {
        if (!(error instanceof AppError)) console.error('Genie turn failed', error);
        send({ type: 'error', message: error instanceof AppError ? error.message : 'Something went wrong on our side. Nothing was ordered. Please try again.' });
      }
      if (open) controller.close();
    },
    cancel() { open = false; }, // the turn still finishes, so the chat history stays complete
  });
  return new Response(stream, { headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store, no-transform' } });
});
