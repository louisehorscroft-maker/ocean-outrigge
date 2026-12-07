import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { timingSafeEqual } from '../../../lib/crypto';
import { sendDailyDigests } from '../../../lib/notifications';

export const prerender = false;

/**
 * Sends the daily digest emails. Call once a day with the header
 * X-Cron-Secret set to CRON_SECRET. Safe to call again: only unsent items
 * are included. If "more" is true, there was too much for one run, so call
 * it again.
 */
export const POST: APIRoute = async ({ request }) => {
  if (!env.CRON_SECRET) {
    return new Response('CRON_SECRET is not set', { status: 503 });
  }
  const provided = request.headers.get('X-Cron-Secret') ?? '';
  if (!timingSafeEqual(provided, env.CRON_SECRET)) {
    return new Response(null, { status: 404 });
  }
  const result = await sendDailyDigests();
  return Response.json(result);
};
