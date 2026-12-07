# Ocean Outrigger forum

The forum is part of the Astro site and runs on Cloudflare as a single Worker with a D1 database. Anyone can read it. Members sign in with a link sent to their email (no passwords) to post, reply and follow.

## How it fits together

The home, about, contact and privacy pages are still static files, built once and served as Cloudflare static assets. Everything under `/forum`, plus sign-in, account, admin and unsubscribe pages, is rendered by the Worker on each request (`export const prerender = false`).

The main pieces are listed below.

- **Worker entry:** `src/worker.ts` hands requests to Astro and runs the daily digest on a schedule
- **Middleware:** `src/middleware.ts` loads the signed-in member, signs out banned members, hides `/admin` from everyone but the admin, and blocks form posts from other sites
- **Database:** Cloudflare D1, binding `DB`, schema in `migrations/`. All queries are plain SQL in `src/lib/` with bound parameters.
- **Email:** Sent through Resend's HTTP API from `src/lib/email.ts`. Without an API key, emails are printed in the terminal instead.
- **Spam checks:** Cloudflare Turnstile on the sign-in, new thread and reply forms

### Pages

The forum's public pages are below. Each server-rendered page has a canonical tag and a meta description.

- **`/forum/`:** Community forums and race forums in separate sections, with a link to past races
- **`/forum/past-races/`:** Archived race forums, still readable
- **`/forum/[slug]/`:** Threads in a forum, pinned first, 30 per page
- **`/forum/[slug]/[id]/`:** A thread and its posts, 50 per page, with the reply form on the last page

Member and admin pages are kept out of search engines, even after launch.

- **Members:** `/login/`, `/auth/verify/`, `/account/setup/`, `/account/`, `/account/delete/`, `/forum/[slug]/new/`, `/forum/edit/[post id]/`
- **Admin:** `/admin/` (approval queue), `/admin/members/`, `/admin/forums/`
- **Email links:** `/unsubscribe/` works without signing in
- **Endpoints:** `/api/follow/`, `/admin/action/` and `/api/cron/digest`

### Accounts and sign-in

Signing in sends a single-use link that lasts 15 minutes. Only a SHA-256 hash of the link's token is stored. Opening the link shows a "Sign in" button, because email security scanners often open links automatically and would otherwise use them up.

Sessions last 30 days in an httpOnly, SameSite=Lax cookie, which is also Secure on the live site. Each address can ask for 3 sign-in links every 15 minutes.

New members choose a display name (3 to 30 characters, unique regardless of capitals) and can add a club, which shows next to their name.

Deleting an account removes the email address, display name, club, sessions, sign-in links, follows and queued emails. Posts stay and show as by "Deleted member". Admin accounts cannot be deleted from the account page.

### Posting and approval

New members start as "pending". Their threads and replies are saved but held, so only they can see them, marked "Waiting for approval". Once you approve a member, everything they have posted is published and their future posts go straight up.

Posts are plain text. Everything is escaped, line breaks are kept and web addresses become links with `rel="nofollow ugc noopener"`. Members can edit their own posts for 30 minutes, and the thread title when editing the first post. Each member can post 10 times an hour.

### Notifications

Members follow forums with a button ("Follow this race" on race forums), and automatically follow threads they start or reply to.

When a post becomes visible, either posted by an approved member or published when you approve someone, a new thread notifies the forum's followers and a reply notifies the thread's followers. Authors are never told about their own posts, and banned or deleted members are never emailed.

Each member chooses how often they hear from the forum on their account page.

- **Straight away:** Emails are sent in the background (`waitUntil`) so posting is not slowed down
- **Daily digest:** Posts are queued in `notification_queue` and sent together at 07:00 UTC (7am GMT, 8am BST)
- **Off:** No notification emails. Sign-in links still arrive.

Every email has an excerpt, a link to the post, a link to manage notifications, a signed unsubscribe link and `List-Unsubscribe` headers, so mail apps can show their own one-click unsubscribe button.

The daily digest runs from the Worker's scheduled trigger in `wrangler.jsonc`. To run it by hand, post to `/api/cron/digest` with the `X-Cron-Secret` header. Running it twice is safe, because only unsent items are included.

## Environment variables

Locally these go in `.dev.vars` (never committed). Copy `.dev.vars.example` to start. On Cloudflare, secrets are set with `npx wrangler secret put NAME` and the other values go in the `vars` section of `wrangler.jsonc`.

| Name | Secret | What it is |
| --- | --- | --- |
| `SITE_URL` | No | The site's address, used for links in emails, such as `https://www.example.co.uk` |
| `EMAIL_FROM` | No | Sender shown in emails, such as `Ocean Outrigger <forum@mail.example.co.uk>` |
| `TURNSTILE_SITE_KEY` | No | Turnstile site key (public, shown in the page) |
| `TURNSTILE_SECRET_KEY` | Yes | Turnstile secret key |
| `RESEND_API_KEY` | Yes | Resend API key. Leave empty locally to print emails in the terminal. |
| `CRON_SECRET` | Yes | Protects `/api/cron/digest`. Any long random string. |
| `SIGNING_SECRET` | Yes | Signs unsubscribe links. Any long random string. Changing it breaks unsubscribe links in emails already sent. |

Locally, Turnstile uses Cloudflare's always-pass test keys, `1x00000000000000000000AA` (site) and `1x0000000000000000000000000000000AA` (secret). In local development with the test secret, the server skips the call to Cloudflare and passes the check.

## Local development

Use Node 24. Stop the dev server before resetting the database, because the reset deletes files the server has open.

```bash
npm install
cp .dev.vars.example .dev.vars   # then fill in the values above
npm run db:reset                 # create the local database and load seed.sql
npm run dev
```

Other useful commands are listed below.

- `npm run db:migrate`: Apply new migrations to the local database
- `npm run check`: Type check
- `npm run build`: Production build

Sign in at `/login/` with any address, then copy the sign-in link from the terminal. `admin@example.com` is the seeded admin.

To run the digest locally, use either of these.

```bash
curl -X POST -H "X-Cron-Secret: local-cron-secret" http://localhost:4321/api/cron/digest
curl "http://localhost:4321/cdn-cgi/handler/scheduled?cron=0+7+*+*+*"
```

### Changing the database

Add a new numbered file to `migrations/` (such as `0002_craft_confirmations.sql`) rather than editing `0001_initial.sql`, then run `npm run db:migrate`. The live database gets the same file with `--remote` when you deploy.

## Adding a race forum

Race forums are managed from the admin pages, with no code changes.

1. Go to **Admin**, then **Forums**.
2. Under "Add a forum", enter the race name. The web address fills itself in, and you can change it.
3. Choose the **Race** type, add a short description and the race date, then select **Add forum**.
4. Use **Move up** and **Move down** to set the order. Race forums appear under "Race forums" on the forum page.
5. After the race, select **Archive**. The forum moves to "Past races", stays readable and closes to new posts.

## Moderating

The admin link in the header shows how many posts are waiting for approval.

### Approval queue

New members' posts wait in **Admin**, then **Approval queue**, with an extract and a link to each post.

- **Approve:** Publishes everything they have posted, emails followers, and lets future posts go straight up
- **Reject and ban:** Hides their waiting posts, bans them and signs them out

### On threads and posts

Signed in as the admin, every thread and post has its own tools, and you return to the same place after each action.

- **Threads:** Lock or unlock, pin or unpin, hide or unhide
- **Posts:** Hide or unhide, approve the member (on waiting posts), ban the author

Hidden posts and threads stay visible to you, marked "Hidden", so you can undo them.

### Members

**Admin**, then **Members** lets you search by name or email, filter by status, and approve, ban or unban. Banning signs the member out everywhere and stops them signing in. Their published posts stay, and you can hide them separately.

### Making your real email the admin

Sign up with your own email first, then run the commands below. Use your email in lowercase, because addresses are stored that way.

```bash
# Locally
npx wrangler d1 execute ocean-outrigger --local --command "UPDATE users SET role = 'admin', status = 'approved' WHERE email = 'you@example.co.uk'"
npx wrangler d1 execute ocean-outrigger --local --command "UPDATE users SET role = 'member' WHERE email = 'admin@example.com'"

# On the live site, after signing up there
npx wrangler d1 execute ocean-outrigger --remote --command "UPDATE users SET role = 'admin', status = 'approved' WHERE email = 'you@example.co.uk'"
```

The placeholder admin only exists locally, because `seed.sql` is never run on the live database.

## Going live

Work through these steps in order. Nothing here has been done yet.

### 1. Get the code onto `main`

The forum was built on the branch `claude/relaxed-ramanujan-7ai0te`. Review it and merge it into `main`, which is the branch Cloudflare will deploy from.

### 2. Sign in to Cloudflare and create the database

These commands run on your own computer.

```bash
npx wrangler login
npx wrangler d1 create ocean-outrigger
```

Copy the `database_id` it prints into `wrangler.jsonc`, replacing `00000000-0000-0000-0000-000000000000`, then commit and push. Then create the tables on the live database.

```bash
npx wrangler d1 migrations apply ocean-outrigger --remote
```

Do not run `seed.sql` on the live database. You will create the real forums from the admin pages in step 8.

### 3. Set up Resend with your domain

Resend needs DNS records on your domain so emails are trusted and not marked as spam.

1. Create a Resend account and add your domain. Resend suggests a subdomain for sending, such as `mail.yourdomain.co.uk`.
2. Resend lists the DNS records to add, usually an MX record and an SPF TXT record on the sending subdomain, and a DKIM TXT record (`resend._domainkey`). Resend can add them to Cloudflare for you, or add them by hand in Cloudflare under **DNS**, then **Records**, as "DNS only".
3. If your domain has no DMARC record, add a TXT record named `_dmarc` with the value `v=DMARC1; p=none;`.
4. Wait for Resend to show the domain as verified.
5. Create an API key with "Sending access" only, limited to that domain.

### 4. Create live Turnstile keys

In the Cloudflare dashboard, open **Turnstile**, add a widget in "Managed" mode and list your domain as the hostname. Add your `workers.dev` address too if you want to test there first. Keep the site key and secret key for the next steps.

### 5. Connect the Worker to GitHub

In the Cloudflare dashboard, go to **Workers & Pages**, then **Create**, then **Import a repository**, and connect this GitHub repository.

- **Project name:** `ocean-outrigge`, matching `name` in `wrangler.jsonc`. This Worker is already connected. The D1 database keeps its own name, `ocean-outrigger`.
- **Production branch:** `main`
- **Build command:** `npm run build`
- **Deploy command:** `npx wrangler deploy`

The build uses `.nvmrc` for Node 24. If the build log shows an older version, add a build variable `NODE_VERSION` set to `24`. From then on, every push to `main` deploys automatically. The daily digest schedule is deployed from `wrangler.jsonc` with it.

### 6. Add settings and secrets

Add the public values to `wrangler.jsonc`, then commit and push. Your local `.dev.vars` still takes priority when you run the site on your computer.

```jsonc
"vars": {
  "SITE_URL": "https://www.yourdomain.co.uk",
  "EMAIL_FROM": "Ocean Outrigger <forum@mail.yourdomain.co.uk>",
  "TURNSTILE_SITE_KEY": "your live site key"
}
```

Then set each secret. Wrangler asks for the value, so it never appears in your terminal history.

```bash
npx wrangler secret put RESEND_API_KEY
npx wrangler secret put TURNSTILE_SECRET_KEY
npx wrangler secret put CRON_SECRET
npx wrangler secret put SIGNING_SECRET
```

For `CRON_SECRET` and `SIGNING_SECRET`, use long random strings, such as the output of `openssl rand -base64 32`.

### 7. Add your domain

In the Worker's **Settings**, under **Domains & Routes**, add your domain as a custom domain. The domain must already use Cloudflare for DNS.

### 8. Make yourself admin and set up the forums

Sign up on the live site with your real email, then run the `--remote` command from "Making your real email the admin". Sign out and in again, then create the forums from **Admin**, then **Forums**. The local ones were General discussion, Boat hire and seats, and Hayling Island Ocean Race.

### 9. Check everything works

Run through each of these on the live site.

- **Sign-in:** The email arrives (check spam) and the Turnstile check shows on the form
- **Posting:** Sign up as a second member, post, approve from the queue, and check a follower gets an email
- **Digest:** Run it once by hand with your real secret, as below, and check the schedule shows under the Worker's **Settings**, then **Triggers**
- **Unsubscribe:** The link in an email works without signing in

```bash
curl -X POST -H "X-Cron-Secret: YOUR_CRON_SECRET" https://www.yourdomain.co.uk/api/cron/digest
```

### 10. Launch

When you are ready for search engines, make these two changes and push.

1. In `src/layouts/BaseLayout.astro`, set `PRE_LAUNCH` to `false`. Sign-in, account and admin pages stay noindex.
2. In `public/robots.txt`, replace `Disallow: /` with `Allow: /`.

Also review and finish the draft privacy notice at `/privacy/`, and remove its "Draft" banner.

### Cloudflare plan limits

The free Workers plan allows 10 ms of CPU time per request, which forum pages normally stay within because waiting for the database does not count. If the Worker's logs show "exceeded CPU" errors, the Workers Paid plan raises the limit. D1's free allowance is far more than a club forum needs.

## Planned next

Craft confirmations for races will be added later as a separate feature. Nothing in the current design blocks it. It can have its own tables in a new migration, linked to `users` and to race forums by `forum_id`, using the existing sign-in, admin checks and email sending.
