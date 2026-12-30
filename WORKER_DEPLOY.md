# Deploying the `customshowers-design` Worker

This Worker receives a completed shower design from the configurator at
customshowers.uk/design-shower and emails it to the workshop, with the
drawings and the customer's photos attached.

It is deployed by **pasting one file into the Cloudflare dashboard**. There is
no build step and no bundler — `design-worker/worker.js` is the whole thing.

---

## What is being deployed, and why it matters

| | |
| --- | --- |
| Worker name | `customshowers-design` (exact — the configurator posts to it by name) |
| URL | `https://customshowers-design.vcwvk4sm9m.workers.dev` |
| File to paste | `design-worker/worker.js` from this repository |
| Currently live | Check the URL to see the version |
| This file | **v16** |

## New in v14

Version 14 adds **Gemini photo recognition** endpoints for optional AI-powered
measurement analysis and configuration suggestions. The main enquiry flow is
unchanged.

---

## Steps

1. Sign in at **dash.cloudflare.com**.
2. Left sidebar → **Compute (Workers)** → **Workers & Pages**.
3. Open the Worker named **`customshowers-design`**.
4. Top right → **Edit code**. A code editor opens showing the current
   `worker.js`.
5. Click into the editor, **select all** (Ctrl-A / Cmd-A) and **delete**.
6. Paste the entire contents of `design-worker/worker.js` from this
   repository. Paste all 564 lines — the file is self-contained.
7. Top right → **Deploy**. Confirm when prompted.

### Check it took

Open this in a browser:

```
https://customshowers-design.vcwvk4sm9m.workers.dev
```

It should answer:

```
customshowers-design v16 — this endpoint only accepts POST from the configurator.
```

A **405 Method Not Allowed** page showing **v16** is the correct, healthy
response — the Worker only accepts POST from the configurator, and the version
string is there precisely so a browser visit confirms which paste is live.

If it still says an older version, the deploy did not take. Repeat from step 4.

---

## Do not touch the secrets

The Worker already has these set, and they are **not** in the file:

| Variable | Purpose |
| --- | --- |
| `RESEND_API_KEY` | Optional. The old email provider, only tried when Cloudflare fails. |
| `TURNSTILE_SECRET_KEY` | Pairs with the site key in `src/configurator/tenant.ts`. |
| `GEMINI_API_KEY` | Optional. Enables photo recognition features (/analyse and /suggest endpoints). |
| `BUSINESS_EMAIL` | Optional. Defaults to sales@customshowers.uk. |
| `FROM_EMAIL` | Optional. Defaults to noreply@customshowers.uk. |

Pasting the code does not affect them. **Do not delete and recreate the
Worker** — that loses the secrets, and the Turnstile key in particular must be
the exact pair of the site key the page uses, or every submission is rejected
with "Security check failed".

For detailed instructions on the Gemini endpoints and deployment, see
`design-worker/PASTE-DEPLOY.md`.

---

## Alternative: command line

If wrangler is set up and authenticated against the right Cloudflare account:

```bash
cd design-worker
npx wrangler deploy
```

`wrangler.toml` already names the Worker and sets the compatibility date.
Secrets are untouched by a deploy.

---

## Afterwards: send one real enquiry

Worth doing from a phone, because the photo capture opens the rear camera and
that path cannot be tested on a desktop.

1. Go to **customshowers.uk/design-shower**.
2. Pick a shape, work through the **Measure** step, attach a photo at one or
   two of the measurements.
3. Fill in your own name and email, and send it.

Then check **sales@customshowers.uk**. The email should contain:

- A **Configuration** table including *Opening measured*, *Walls and floor*
  and *Checked with* — as labels, not as `openingWidths`.
- A **panel schedule** with cut sizes, hinge counts and cutout positions.
- Attachments named for what they show: `plan-view.png`,
  `elevation-view.png`, then `measured-height.jpg`,
  `measured-width-at-floor-run1.jpg`, `measured-wall-lean.jpg` and so on.

If the labels are right but the photos are missing, the paste did not take —
check the version string again.

---

## If something goes wrong

The Worker names its own faults rather than returning a generic error.

| What the browser shows | What it means |
| --- | --- |
| `Could not send the email. No EMAIL binding is set on this worker.` | Settings → Bindings → add *Send email*, named `EMAIL`. |
| `Cloudflare refused the sender address...` | The domain in `FROM_EMAIL` is not switched on under Compute → Email Service → Email Sending. |
| `The Cloudflare sending limit has been reached.` | The account's daily sending limit. It is under Email Service, and can be raised from Settings → Limits. |
| `Security check failed. The TURNSTILE_SECRET_KEY on this worker does not match the site key...` | The secret and the site key are from different Turnstile widgets. They only work as the pair Turnstile issued. |
| `Too many designs sent from here just now.` | Rate limit: 5 per IP per 10 minutes. Expected while testing — wait it out. |

Live logs: Worker → **Logs** → **Begin log stream**, then submit an enquiry.

---

## v15: the dashboard's copy of every job

Version 15 keeps each design for the admin dashboard (customshowers.uk/admin)
as well as emailing it. Paste `design-worker/worker.paste.js` as above, then
add two bindings under Settings → Bindings:

| Type | Variable name | Resource |
|---|---|---|
| D1 database | `JOBS` | `customshowers` |
| KV namespace | `FILES_KV` | `customshowers-files` |

Without the bindings the worker behaves exactly as v14.1. With them, the
response gains a `jobId` and the job appears in the dashboard. A database
problem never fails an enquiry that has been emailed. Full set-up:
`docs/ADMIN_DASHBOARD.md`.

---

## v16: email through Cloudflare

Version 16 of this worker and version 3 of `customshowers-contact` send
through Cloudflare Email Service instead of Resend. Both need one binding
under Settings → Bindings:

| Type | Variable name |
|---|---|
| Send email | `EMAIL` |

`RESEND_API_KEY` is only tried when Cloudflare fails. Once the Resend account
is closed, delete the key from both workers.
