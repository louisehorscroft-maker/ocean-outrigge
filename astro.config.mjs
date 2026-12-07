// @ts-check
import { defineConfig } from 'astro/config';
import cloudflare from '@astrojs/cloudflare';

// https://docs.astro.build/en/reference/configuration-reference/
// Pages are prerendered by default. Forum, account, auth and admin routes
// opt out with `export const prerender = false`.
export default defineConfig({
  output: 'static',
  // Rejects cross-site form posts to server-rendered routes (CSRF protection)
  security: {
    checkOrigin: true,
  },
  // The forum has its own sessions in D1, so Astro sessions (and the KV
  // namespace the adapter would create for them) are not needed
  session: false,
  adapter: cloudflare({
    imageService: 'compile',
  }),
});
