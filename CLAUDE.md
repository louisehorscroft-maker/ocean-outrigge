# Ocean Outrigger

Astro site with a community forum, deployed as a Cloudflare Worker with a D1 database. Existing pages are prerendered. See FORUM.md for how the forum works, moderation and the go-live checklist.

## Commands

Run these from the repo root.

- `npm run dev`: Start the local dev server
- `npm run build`: Build the static site to `dist/`
- `npm run check`: Run Astro and TypeScript checks
- `npm run deploy`: Build and deploy to Cloudflare Workers with Wrangler
- `npm run db:migrate`: Apply migrations to the local D1 database
- `npm run db:seed`: Load `seed.sql` into the local D1 database
- `npm run db:reset`: Wipe the local database, then migrate and seed it. Stop the dev server first.

Only use the local database (`--local`). Never run anything with `--remote`, and never deploy, unless the site owner explicitly asks.

## Structure

The main files and folders are listed below.

- `src/layouts/BaseLayout.astro`: Shared page shell with header, footer and meta tags
- `src/components/`: Header and footer components
- `src/pages/`: One file per page (Home, About, Contact, 404). These stay prerendered.
- `src/pages/forum/`: Forum routes, server rendered with `export const prerender = false`
- `src/components/forum/`: Forum layout, breadcrumbs, pagination and author components
- `src/middleware.ts`: Loads the signed-in member into `Astro.locals.user` and blocks cross-site form posts
- `src/pages/login.astro`, `src/pages/auth/`, `src/pages/account/`: Magic-link sign-in and account management
- `src/pages/forum/[slug]/new.astro`, `src/pages/forum/edit/`: Posting and editing. Replies post to the thread page itself.
- `src/pages/admin/`, `src/components/admin/`: Moderation, admin only (the middleware returns 404 to everyone else). All moderation buttons post to `src/pages/admin/action.ts`.
- `src/lib/notifications.ts`, `src/lib/email-templates.ts`: Follows, notification emails (sent in the background with `waitUntil`), signed unsubscribe links and the daily digest
- `src/pages/api/`: Follow endpoint and `/api/cron/digest` (needs the `X-Cron-Secret` header)
- `src/lib/`: Database queries (plain SQL with D1 prepare/bind, always bound parameters) and formatting helpers
- `migrations/`: D1 migrations. `seed.sql` holds local test data and is not a migration.
- `src/styles/global.css`: Global styles, light mode only
- `public/robots.txt`: Blocks crawlers while the site is being built
- `wrangler.jsonc`: Cloudflare Workers config, including the `DB` binding
- `.dev.vars`: Local secrets (not committed). See `.dev.vars.example`.

## Pre-launch

The site is not yet launched. At launch, set `PRE_LAUNCH` to `false` in `src/layouts/BaseLayout.astro` (private pages pass `noindex` and stay out of search results) and update `public/robots.txt` to allow crawling.

## House rules for content and copy

These rules apply to all content and copy on the site.

### Language and punctuation

Write in a clear, consistent style.

- British English throughout
- No em dashes
- No emojis
- Use the % symbol, not the word "percent"
- In running sentences, use a comma rather than a colon
- In bullets with a label and colon, start the text after the colon with a capital letter
- Don't remove hyphens from words when editing

### Headings

Keep headings brief and consistent.

- Sentence case headings, only the first word capitalised
- Headings short and punchy, explanation goes in the body text
- Where an H2 has H3s beneath it, include a short intro paragraph after the H2
- Never put bullets directly after a heading, always include lead-in text first

### Layout and structure

Keep page layouts balanced and easy to scan.

- Avoid groups of four content boxes, use three or six instead
- One paragraph per content box, with box headings and text kept to similar lengths
- No signposting such as "in this section" or "the next section explains"

### Meta and images

These apply to page metadata and visuals.

- Meta titles use title case and a pipe, and never include the brand name
- No stock or AI-generated images
