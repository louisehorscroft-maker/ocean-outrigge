/**
 * The Worker entry point. Astro handles every request, and the scheduled
 * handler sends the daily digest emails (see "triggers" in wrangler.jsonc).
 */
import astro from '@astrojs/cloudflare/entrypoints/server';
import { sendDailyDigests } from './lib/notifications';

/** Large backlogs are sent in several passes, up to this many in one run. */
const MAX_DIGEST_PASSES = 5;

async function runDigest(): Promise<void> {
  for (let pass = 1; pass <= MAX_DIGEST_PASSES; pass++) {
    const result = await sendDailyDigests();
    console.log('Daily digest pass', pass, JSON.stringify(result));
    if (!result.more) return;
  }
  console.warn('Daily digest backlog not cleared. It will continue tomorrow, or call /api/cron/digest.');
}

export default {
  fetch: astro.fetch,
  async scheduled(_controller, _env, ctx) {
    ctx.waitUntil(runDigest());
  },
} satisfies ExportedHandler<Env>;
