// @ts-check
import { defineConfig } from 'astro/config';
import cloudflare from '@astrojs/cloudflare';

// https://docs.astro.build/en/reference/configuration-reference/
// Pages are prerendered by default. Forum, account, auth and admin routes
// opt out with `export const prerender = false`.
export default defineConfig({
  output: 'static',
  adapter: cloudflare({
    imageService: 'compile',
  }),
});
