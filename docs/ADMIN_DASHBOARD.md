# Admin dashboard

The dashboard lives at **customshowers.uk/admin**, behind a GitHub sign-in.
It shows the jobs sent from the shower designer (with the drawings, every
measurement the customer took, the cut sizes and a printable fitting sheet),
the quote-form enquiries, lets you change the website photos, and shows
Cloudflare traffic and deployments and the Google Business Profile.

Written 3 November 2026. Everything below is what has to exist for each part
to work; the dashboard says plainly which parts are not connected yet.

## How it fits together

| Piece | Where | Deployed how |
|---|---|---|
| The dashboard pages | `src/admin/` in the website build, route `/admin` | With the site, by Cloudflare Pages on every push to `main` |
| Its server | `admin-worker/worker.js` → worker `customshowers-admin` | Pasted into the Cloudflare dashboard (new worker, same account) |
| Jobs from the designer | `design-worker/worker.js` v16 → worker `customshowers-design` | Paste `design-worker/worker.paste.js` over the live worker, add the bindings |
| Quote-form enquiries | `contact-worker/worker.js` v3 → worker `customshowers-contact` | Paste over the live worker, add the bindings, keep its secrets |
| The database | Cloudflare D1 `customshowers` (id `2e9260d0-63a5-4e3b-9ed6-5adb7c3d6785`), created 3 Nov 2026 with its tables | Already exists |
| Drawings and photos | KV namespace `customshowers-files` (id `59246ea5bf0b4f92814dd018b22c755d`) | Already exists; swap for R2 when R2 is enabled (below) |
| Website photos | `src/content/site-images.json` and `public/images/site/` | Committed to the repo by the dashboard as you; Pages redeploys |

The live `customshowers-contact` worker was not deployed from this repository.
The version in `contact-worker/` keeps everything it did (Turnstile, the
Supabase copy for the CRM portal, the Google Ads conversion, the emails), and
adds the dashboard copy and the customer's photo. It no longer tells the
customer "something went wrong" when only the Supabase copy fails.

## Set-up, in order

### 1. Deploy the admin worker

1. Cloudflare dashboard → Workers & Pages → Create → Worker. Name it exactly
   `customshowers-admin`. Deploy the placeholder.
2. Edit code → select all → paste `admin-worker/worker.js` → Deploy.
3. Settings → Bindings → add:
   - D1 database, variable name `JOBS`, database `customshowers`
   - KV namespace, variable name `FILES_KV`, namespace `customshowers-files`
4. Note the worker's URL. It should be
   `https://customshowers-admin.vcwvk4sm9m.workers.dev`; if it is different,
   set `VITE_ADMIN_API_URL` to it in the Pages project's build variables and
   redeploy the site.

Opening the URL in a browser should show `customshowers-admin v2 — the
dashboard's API`.

### 2. Create the GitHub OAuth app

1. GitHub → Settings → Developer settings → OAuth Apps → New OAuth App.
2. Application name `Custom Showers admin`, homepage
   `https://customshowers.uk/admin`, authorization callback URL
   **`https://customshowers-admin.vcwvk4sm9m.workers.dev/auth/github/callback`**
   (your worker's URL plus `/auth/github/callback`).
3. Generate a client secret.
4. On the admin worker, Settings → Variables and Secrets:

| Name | Value |
|---|---|
| `GITHUB_CLIENT_ID` | from the OAuth app |
| `GITHUB_CLIENT_SECRET` | from the OAuth app (secret) |
| `ALLOWED_LOGINS` | GitHub logins allowed in, comma-separated. Defaults to `matthoppy`. |
| `ADMIN_ORIGIN` | optional, defaults to `https://customshowers.uk` |
| `GITHUB_REPO` | optional, defaults to `matthoppy/CustomShowers-Website` |
| `GITHUB_BRANCH` | optional, defaults to `main` |

Signing in asks GitHub for `read:user` and `repo`. The `repo` scope is what
lets the Photos page commit to the repository as you; the token is kept in
the dashboard's own D1 sessions table, never in the browser. Sessions last 30
days; Sign out deletes one.

Sign in works the way the Brennan Glass photos page does: the button opens
GitHub in a small window, the worker finishes the sign-in there and hands the
session back to the dashboard, which never leaves the page. Where pop-ups are
blocked the whole page goes to GitHub and comes back to `/admin/auth`
instead. Either way you only do it once per phone or browser.

Then open customshowers.uk/admin and sign in. An account not on the list is
told so and refused. An account that is on the list but cannot push to the
repository can look at everything and is told, on Photos, that it cannot
publish.

### 3. Deploy the design worker v16 (jobs)

1. Workers & Pages → `customshowers-design` → Edit code → select all → paste
   `design-worker/worker.paste.js` → Deploy. The browser check should now say
   **v16**.
2. Settings → Bindings → add the same two bindings as above: `JOBS` →
   `customshowers`, `FILES_KV` → `customshowers-files`. Add a **Send email**
   binding named `EMAIL` as well.
3. Do not touch the existing secrets.

From then on every design sent from the designer is kept with its drawings
and photos and appears under Jobs within seconds. The email still goes as it
always has; if the database is ever unavailable the email is unaffected.

### 4. Deploy the contact worker v3 (quote forms)

1. Workers & Pages → `customshowers-contact` → Edit code → select all → paste
   `contact-worker/worker.js` → Deploy. A browser visit should say
   `customshowers-contact v3`.
2. Settings → Bindings → add `JOBS` → `customshowers` and `FILES_KV` →
   `customshowers-files`, and a **Send email** binding named `EMAIL`.
3. Leave the existing secrets (`TURNSTILE_SECRET_KEY`,
   `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`, `ALLOWED_ORIGIN`) as they are. The
   Supabase copy keeps feeding the CRM portal when it is set and is optional.

Then send one test enquiry from the home page form. It should appear under
Quote forms with its photo, and in the email.

### 5. Cloudflare data (Site page)

1. Cloudflare dashboard → My Profile → API Tokens → Create Token → Custom.
   Permissions: **Account · Workers Scripts · Read**, **Account · Cloudflare
   Pages · Read**, **Zone · Analytics · Read** (zone customshowers.uk). Account
   Analytics Read is also needed for the workers' request counts.
2. On the admin worker set:

| Name | Value |
|---|---|
| `CF_API_TOKEN` | the token (secret) |
| `CF_ACCOUNT_ID` | Workers & Pages → overview, right-hand side |
| `CF_ZONE_ID` | the customshowers.uk zone overview, right-hand side |
| `CF_PAGES_PROJECT` | optional, defaults to `customshowers-website` |

### 6. Google Business Profile

This one is the slowest, because Google gates the API.

1. Google Cloud console → a project → APIs & Services → enable **My Business
   Account Management API**, **My Business Business Information API**,
   **Business Profile Performance API** and **Google My Business API**.
2. Google requires a one-off access request for the Business Profile APIs
   (the form linked from the API's overview page); until approved, the
   project's quota is zero and the Google page shows the error Google returns.
3. APIs & Services → Credentials → Create OAuth client ID → Web application.
   Authorised redirect URI:
   `https://customshowers-admin.vcwvk4sm9m.workers.dev/auth/google/callback`.
   Configure the consent screen with the Google account that manages the
   listing as a test user if the app stays in testing.
4. On the admin worker set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.
5. In the dashboard, Google profile → Connect Google, and sign in with the
   account that manages the listing. The refresh token is kept in the
   dashboard's settings table; Disconnect removes it.

The page shows listing views, website clicks, calls and direction requests
for the period (Google lags about two days), and the latest ten reviews with
the average. The first account and location on the Google login are used.

### 7. Photos

Nothing to set up beyond the GitHub sign-in. The page is modelled on the
Brennan Glass photos page, so it works the same way from a phone:

- The gallery is a list of **jobs**, each a finished installation with one
  or more photos, filed under a **type of work** (Enclosures, Inline, Walk-in
  screens, Sliding doors, Bath screens, Other glass). The tabs at the top
  filter by type and carry counts.
- **Add a job**: pick photos (camera or library), tap the type, tap a "What
  was it?" chip and a "Where?" chip to write the label (or type one), then
  **Publish to website**. The first photo is the cover the gallery strip
  shows; tap another to make it the cover. New jobs go to the top of their
  type.
- Tap a job to change its photos, type or label (**Publish changes**), or
  **Delete this job**.
- **Page pictures** below the list are the hero and the two About pictures:
  replace the picture and its description one at a time.

Photos are shrunk in the browser to at most 2000px JPEG, uploaded one by one
(the progress sheet counts them), and committed under `public/images/site/`
together with the manifest `src/content/site-images.json` in one commit, as
you. The site rebuilds and the change is live in a minute or two; until then
the dashboard shows the new photo from its own copy. A photo under
`public/images/site/` that nothing uses any more is removed in the same
commit. If someone else published between you opening a job and publishing
it, the publish is refused with "changed somewhere else" rather than
overwriting their change; go back to Photos and open it again.

The public gallery reads the same manifest: filter buttons by type, a "N
photos" badge on jobs with more than one, and a lightbox that walks through
a job's photos.

## Switching the file store to R2

R2 is not enabled on the account yet, so the drawings and photos go into the
KV namespace. KV is fine for this (values up to 25MB, the biggest enquiry is
under 8MB). When R2 is enabled:

1. R2 → Create bucket `customshowers-files`.
2. On the admin, design and contact workers, add a binding R2 bucket
   `FILES` → `customshowers-files`. The workers prefer `FILES` when both are
   bound. Old jobs stay readable from KV until you remove that binding.

## Working on the dashboard without a server

Open `/admin?mock=1` on a local `npm run dev` (or the deployed site). The
dashboard then runs against sample data built with the real configurator
engine: three jobs, three enquiries, traffic, deployments and a connected
Google profile. The badge "Sample data" shows while it is on; `?mock=0` turns
it off. The browser tests use this mode.

## What is kept, and where

- `jobs`: one row per design, with the customer, status, notes, the summary,
  the whole enquiry payload (including the design, so the drawings can be
  redrawn) and the list of files.
- `job_events`: who changed what and when.
- `quotes`: one row per quote-form enquiry, with the message, address,
  attribution (UTM, gclid), status and notes.
- `sessions`: dashboard sign-ins, with the GitHub token for commits.
- `settings`: the Google refresh token and the chosen location.
- Files in the store under `jobs/<id>/<filename>` and `quotes/<id>/<name>`.

## Checking it works

- Admin worker URL in a browser → version string.
- `/admin` → sign in with GitHub → Overview.
- Send a design from the designer → it appears under Jobs with drawings and
  photos; open it; change its status; open the fitting sheet and print it.
- Send a quote-form enquiry → it appears under Quote forms.
- Photos → Add a job → two photos, a type, a label → Publish to website →
  the commit appears on GitHub and, a minute later, the Site page lists the
  deployment as success and the home page gallery shows the job first in
  its type.
