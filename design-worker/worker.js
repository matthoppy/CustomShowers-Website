/**
 * Shower configurator — enquiry handler.
 *
 * Receives a completed design and emails it to the workshop with the plan and
 * elevation drawings attached, plus a copy to the customer.
 *
 * Built as a Cloudflare Worker to match customshowers-contact, which is what
 * the site's existing quote form already posts to. There is no pricing
 * anywhere in this flow — the glazier quotes from the measurements.
 *
 * Secrets (Workers & Pages → customshowers-design → Settings → Variables):
 *   TURNSTILE_SECRET_KEY  required in production; skipped if unset
 *   GEMINI_API_KEY        optional, for photo recognition features
 *   BUSINESS_EMAIL        optional, defaults to sales@customshowers.uk
 *   FROM_EMAIL            optional, defaults to noreply@customshowers.uk
 *   RESEND_API_KEY        optional, the old email provider: only tried when Cloudflare fails
 *
 * Bindings (Settings → Bindings). EMAIL is required. With the others, every
 * design is also kept for the admin dashboard at customshowers.uk/admin;
 * without them the worker only emails.
 *   EMAIL      Send email   Cloudflare Email Service, sending as customshowers.uk
 *   JOBS       D1 database  "customshowers"       — the job row
 *   FILES      R2 bucket    "customshowers-files" — drawings and photos, or
 *   FILES_KV   KV namespace "customshowers-files" — the same, where R2 is off
 */

/** Bump when the code changes, so a browser visit shows which paste is live. */
const WORKER_VERSION = "v16";

/**
 * CORS configuration: the production domain, plus Cloudflare Pages preview
 * branches.
 *
 * This is an allow-list in front of a mail relay, so it names only the Pages
 * project that exists today. It used to name customshowers-website-bfs, which
 * was retired — and a pages.dev subdomain belonging to no project can be
 * claimed by another Cloudflare account, which is not something to leave
 * standing in front of something that sends email.
 */
const ALLOWED_ORIGINS = [
  "https://customshowers.uk",
  "https://www.customshowers.uk",
  // Cloudflare Pages preview branches of the customshowers-website project.
  /^https:\/\/[a-z0-9-]+\.customshowers-website\.pages\.dev$/,
];

function getCorsHeaders(request) {
  const origin = request.headers.get("Origin");
  const allowedOrigin = isOriginAllowed(origin) ? origin : "https://customshowers.uk";
  
  return {
    "Access-Control-Allow-Origin": allowedOrigin,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Allow-Credentials": "true",
  };
}

function isOriginAllowed(origin) {
  if (!origin) return false;
  
  // Check exact matches
  if (ALLOWED_ORIGINS.some(allowed => typeof allowed === 'string' && allowed === origin)) {
    return true;
  }
  
  // Check regex patterns
  if (ALLOWED_ORIGINS.some(allowed => allowed instanceof RegExp && allowed.test(origin))) {
    return true;
  }
  
  return false;
}

/**
 * Destinations are allow-listed per tenant rather than taken from the request.
 * This endpoint is public and embedded on third-party sites, so a caller must
 * not be able to aim the mail relay at an arbitrary inbox.
 */
const TENANT_INBOXES = {
  "custom-showers": "sales@customshowers.uk",
};

/** Two drawings, up to five measurement photos, up to four of the room. */
const MAX_ATTACHMENTS = 12;
/** Well inside Cloudflare's 25 MiB limit, and inside what an inbox will accept. */
const MAX_ATTACHMENT_BYTES = 8 * 1024 * 1024;

/** Gemini API configuration for photo recognition */
const DEFAULT_GEMINI_MODEL = "gemini-3.8-flash";
const GEMINI_TIMEOUT_MS = 20000;
const MAX_GEMINI_IMAGES = 4;
const MAX_GEMINI_IMAGE_BYTES = 5 * 1024 * 1024;
const ALLOWED_GEMINI_MIMES = ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"];

/**
 * Rate limiting. Per-isolate and in memory: Cloudflare runs many isolates and
 * recycles them, so this is a burst brake rather than a hard quota. A WAF rate
 * limiting rule in front of the worker is the upgrade path if abuse gets real.
 */
const RATE_WINDOW_MS = 10 * 60 * 1000;
const MAX_PER_IP = 5;
const hits = new Map();

/**
 * Fast completions are flagged, never dropped. Silently binning a real enquiry
 * is the worst outcome available: the customer sees "Design sent" and the
 * workshop never hears about it, so a lost job leaves no trace. A junk email
 * costs seconds to delete.
 */
const SUSPICIOUS_ELAPSED_MS = 10000;

/**
 * Exported for tests: build Gemini API URL from model name.
 */
export function buildGeminiUrl(model) {
  return `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
}

/**
 * Exported for tests: evaluate enquiry Turnstile challenge decision.
 * Returns { allow: boolean, challengeSkipped: boolean, errorResponse?: object }.
 */
export function evaluateEnquiryChallenge(turnstileToken, secretKey) {
  // No secret configured: always allow, challenge not skipped (no challenge exists)
  if (!secretKey) {
    return { allow: true, challengeSkipped: false };
  }

  // Secret configured but no token: allow with warning, mark as skipped
  if (!turnstileToken) {
    return { allow: true, challengeSkipped: true };
  }

  // Token present: will verify server-side (handled by caller)
  return { allow: true, challengeSkipped: false, needsVerification: true };
}

export default {
  async fetch(request, env) {
    const corsHeaders = getCorsHeaders(request);

    if (request.method === "OPTIONS") {
      return new Response(null, { headers: corsHeaders });
    }

    const url = new URL(request.url);

    // A browser GET lands here. Return the version so opening the URL in a tab
    // confirms which paste is actually live — otherwise "did the deploy take?"
    // is only answerable by triggering a failure and reading the logs.
    if (request.method !== "POST") {
      return new Response(
        `customshowers-design ${WORKER_VERSION} — this endpoint only accepts POST from the configurator.`,
        { status: 405, headers: { "Content-Type": "text/plain", ...corsHeaders } }
      );
    }

    // Route to Gemini endpoints
    if (url.pathname === "/analyse") {
      return handleAnalyse(request, env, corsHeaders);
    }
    if (url.pathname === "/suggest") {
      return handleSuggest(request, env, corsHeaders);
    }

    try {
      const body = await request.json();
      const { tenantId, customer, summary, spec, disclaimer, attachments, turnstileToken, antispam, design } =
        body || {};

      if (!customer?.name || !customer?.email) {
        return json({ error: "Name and email are required." }, 400, corsHeaders);
      }

      // The honeypot is the one signal certain enough to drop on: the field is
      // off-screen, aria-hidden and untabbable, so no person can reach it.
      // Returning success avoids telling a bot which check it tripped.
      if (antispam?.honeypot) {
        console.warn("Dropped: honeypot filled", { ip: clientIp(request), tenantId });
        return json({ success: true }, 200, corsHeaders);
      }

      if (rateLimited(`ip:${clientIp(request)}`, MAX_PER_IP)) {
        console.warn("Rate limited", { ip: clientIp(request), tenantId });
        return json(
          { error: "Too many designs sent from here just now. Please try again shortly." },
          429,
          corsHeaders
        );
      }

      // Evaluate Turnstile challenge for enquiry path (v5 lenient behaviour).
      const challengeDecision = evaluateEnquiryChallenge(turnstileToken, env.TURNSTILE_SECRET_KEY);
      let challengeSkipped = challengeDecision.challengeSkipped;

      if (challengeDecision.needsVerification) {
        // Token present: verify server-side
        const verifyRes = await fetch(
          "https://challenges.cloudflare.com/turnstile/v0/siteverify",
          {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: `secret=${env.TURNSTILE_SECRET_KEY}&response=${turnstileToken}`,
          }
        );
        const verify = await verifyRes.json();
        if (!verify.success) {
          console.error("Turnstile verification failed", verify);
          // Cloudflare names the fault precisely; passing it through turns a
          // generic "security check failed" into an actionable one. The most
          // common by far is invalid-input-secret: the secret on this worker
          // belongs to a different widget than the site key on the page, and
          // the two only work as the pair Turnstile issued them in.
          const codes = verify["error-codes"] || [];
          const hint = codes.includes("invalid-input-secret")
            ? "The TURNSTILE_SECRET_KEY on this worker does not match the site key the page uses. They must be the pair from the same Turnstile widget."
            : codes.includes("invalid-input-response")
              ? "The challenge token was not accepted — usually the secret belongs to a different widget than the site key."
              : codes.includes("timeout-or-duplicate")
                ? "The challenge token had already been used or expired. Reload the page and try again."
                : "";
          return json(
            {
              error: `Security check failed. ${hint}`.trim(),
              detail: codes.join(", ") || null,
            },
            400,
            corsHeaders
          );
        }
      } else if (challengeSkipped) {
        // Secret key set but no token: log warning
        console.warn("Challenge skipped: no token provided", { ip: clientIp(request), tenantId });
      }
      const tooFast =
        typeof antispam?.elapsedMs === "number" && antispam.elapsedMs < SUSPICIOUS_ELAPSED_MS;
      if (tooFast) {
        console.warn("Flagged: submitted quickly", { elapsedMs: antispam.elapsedMs, tenantId });
      }

      // Only speed suppresses the customer copy — a blocked challenge says
      // nothing about whether the address is real.
      const suspicious = tooFast || challengeSkipped;

      const businessEmail = TENANT_INBOXES[tenantId] || env.BUSINESS_EMAIL || "sales@customshowers.uk";
      const fromAddress = env.FROM_EMAIL || "Custom Showers <noreply@customshowers.uk>";

      // Drawings first, then up to four customer photos. The client sends them
      // in that order and this keeps it: if anything has to be dropped for
      // size it should be a photo, never the panel schedule.
      //
      // The cap is a total size rather than a count. Photos are downscaled in
      // the browser to roughly 200-400KB each, but a browser that could not
      // run the canvas step falls back to sending what it has, and an email
      // the provider refuses helps nobody.
      const mailAttachments = [];
      let attachmentBytes = 0;
      for (const a of (attachments || []).slice(0, MAX_ATTACHMENTS)) {
        if (!a || !a.content || !a.filename) continue;
        // base64 carries 3 bytes in every 4 characters.
        const bytes = Math.ceil((a.content.length * 3) / 4);
        if (attachmentBytes + bytes > MAX_ATTACHMENT_BYTES) {
          console.warn("Attachment skipped, over size budget", { filename: a.filename, bytes });
          continue;
        }
        attachmentBytes += bytes;
        mailAttachments.push({ filename: a.filename, content: a.content });
      }

      const specTable = buildSpecTable(spec?.panels || []);

      // Always one address. The request is public, and a list here would let
      // a caller aim the relay at many inboxes at once.
      const customerEmail = String(customer.email);

      // To the workshop.
      await sendEmail(env, {
        from: fromAddress,
        to: businessEmail,
        replyTo: customerEmail,
        subject: `${suspicious ? "[Check] " : ""}Shower design from ${customer.name}${
          customer.postcode ? ` (${customer.postcode})` : ""
        }`,
        html: businessHtml({ customer, summary, spec, disclaimer, specTable, tooFast, challengeSkipped, antispam, mailAttachments }),
        attachments: mailAttachments,
      });

      // Into the dashboard's job list, when the worker has somewhere to keep
      // it. Never fatal: the email above is the record and has already gone,
      // so a database hiccup must not turn a sent design into an error.
      const jobId = await persistJob(env, {
        tenantId,
        customer,
        summary,
        spec,
        disclaimer,
        antispam,
        design,
        attachments: mailAttachments,
        tooFast,
        challengeSkipped,
      });

      // Copy to the customer, suppressed only on a suspiciously fast
      // completion — there the address may belong to someone who never filled
      // anything in, and mailing them would make us the one sending junk. A
      // merely unverified challenge is not that signal: it is almost always a
      // real person behind an ad blocker, and they are expecting this email.
      if (!tooFast) {
        try {
          await sendEmail(env, {
            from: fromAddress,
            to: customerEmail,
            subject: "Your shower design — Custom Showers",
            html: customerHtml({ customer, summary, disclaimer, specTable }),
            // Drawings only, which are the PNGs. Posting the customer's own
            // photos of their bathroom back to them adds megabytes and tells
            // them nothing.
            attachments: mailAttachments.filter((a) => a.filename.endsWith(".png")),
          });
        } catch (err) {
          // Cloudflare refuses a bad address while we wait, where Resend took
          // it and bounced it later. The workshop already has the design, so
          // the customer must not be told that it failed.
          console.error("Could not send the customer their copy", String(err));
        }
      }

      return json({ success: true, jobId }, 200, corsHeaders);
    } catch (err) {
      console.error("design-worker error:", err);

      // Setup faults are the overwhelmingly likely cause of a failure here,
      // and "internal server error" sends whoever is debugging into the logs
      // for something the response could simply have told them.
      if (err instanceof MailError) {
        const hint =
          err.code === "NOT_SET_UP"
            ? "No EMAIL binding is set on this worker."
            : /^E_SENDER_|^E_EMAIL_SENDING_NOT_READY$/.test(err.code)
              ? "Cloudflare refused the sender address — the domain in FROM_EMAIL is probably not switched on in Email Service."
              : /^E_DAILY_LIMIT_EXCEEDED$|^E_RATE_LIMIT_EXCEEDED$/.test(err.code)
                ? "The Cloudflare sending limit has been reached."
                : "The email provider rejected the message.";
        return json({ error: `Could not send the email. ${hint}`, detail: err.detail }, 502, corsHeaders);
      }

      return json({ error: "Internal server error" }, 500, corsHeaders);
    }
  },
};

// ── Jobs: the dashboard's copy ───────────────────────────────────────────────

/** A readable job number, CS-YYYYMMDD-XXXX, as the dashboard shows it. */
export function newJobId(now = new Date()) {
  const day = now.toISOString().slice(0, 10).replace(/-/g, "");
  // No 0/O or 1/I, so a number read out over the phone cannot be misheard.
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = new Uint8Array(4);
  crypto.getRandomValues(bytes);
  let tail = "";
  for (const b of bytes) tail += alphabet[b % alphabet.length];
  return `CS-${day}-${tail}`;
}

/** What an attachment is, so the dashboard can group them. */
export function attachmentKind(filename) {
  if (/\.png$/i.test(filename)) return "drawing";
  if (/^measured-/i.test(filename)) return "measurement";
  return "photo";
}

/** One line for the job list: panels, size, finish. */
export function jobHeadline(summary) {
  const s = summary && typeof summary === "object" ? summary : {};
  const parts = [];
  if (s.panelCount) parts.push(`${s.panelCount} panel${s.panelCount === 1 ? "" : "s"}`);
  if (s.runWidthMm) parts.push(`${s.runWidthMm} wide`);
  if (s.heightMm) parts.push(`${s.heightMm} tall`);
  if (s.finish) parts.push(String(s.finish));
  return parts.join(" · ");
}

/**
 * The file store: an R2 bucket bound as FILES, or a KV namespace bound as
 * FILES_KV where R2 is not enabled on the account. One call either way.
 */
function fileStore(env) {
  if (env.FILES) {
    return {
      kind: "r2",
      put: (key, bytes, contentType) =>
        env.FILES.put(key, bytes, { httpMetadata: { contentType } }),
    };
  }
  if (env.FILES_KV) {
    return {
      kind: "kv",
      put: (key, bytes, contentType) => env.FILES_KV.put(key, bytes, { metadata: { contentType } }),
    };
  }
  return null;
}

function base64ToBytes(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function contentTypeFor(filename) {
  if (/\.png$/i.test(filename)) return "image/png";
  if (/\.jpe?g$/i.test(filename)) return "image/jpeg";
  if (/\.webp$/i.test(filename)) return "image/webp";
  return "application/octet-stream";
}

/**
 * Keep the job for the dashboard: the row in D1, the drawings and photos in
 * the file store. Returns the job id, or null when there is nowhere to keep
 * it or the keeping failed. The email has already gone either way, so this
 * never throws.
 */
export async function persistJob(env, job) {
  if (!env.JOBS) return null;
  const id = newJobId();
  const now = new Date().toISOString();
  try {
    const store = fileStore(env);
    const stored = [];
    if (store) {
      for (const a of job.attachments || []) {
        const key = `jobs/${id}/${a.filename}`;
        const bytes = base64ToBytes(a.content);
        await store.put(key, bytes, contentTypeFor(a.filename));
        stored.push({ filename: a.filename, key, bytes: bytes.length, kind: attachmentKind(a.filename) });
      }
    }
    const customer = job.customer || {};
    await env.JOBS.prepare(
      `INSERT INTO jobs (id, created_at, tenant_id, customer_name, customer_email, customer_phone,
         customer_postcode, status, headline, summary_json, payload_json, attachments_json, flags_json, emailed)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'new', ?8, ?9, ?10, ?11, ?12, 1)`
    )
      .bind(
        id,
        now,
        job.tenantId || null,
        customer.name || null,
        customer.email || null,
        customer.phone || null,
        customer.postcode || null,
        jobHeadline(job.summary),
        JSON.stringify(job.summary ?? {}),
        JSON.stringify({
          customer,
          summary: job.summary,
          spec: job.spec,
          disclaimer: job.disclaimer,
          antispam: job.antispam,
          design: job.design ?? null,
        }),
        JSON.stringify(stored),
        JSON.stringify({
          tooFast: !!job.tooFast,
          challengeSkipped: !!job.challengeSkipped,
          filesStored: !!store,
          fileStore: store ? store.kind : null,
        })
      )
      .run();
    await env.JOBS.prepare(
      `INSERT INTO job_events (job_id, at, actor, kind, detail) VALUES (?1, ?2, 'customer', 'received', ?3)`
    )
      .bind(id, now, `Sent from the designer${job.tooFast ? " (completed unusually fast)" : ""}`)
      .run();
    return id;
  } catch (err) {
    console.error("Could not keep the job for the dashboard", String(err));
    return null;
  }
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function json(data, status = 200, corsHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", ...corsHeaders },
  });
}

function clientIp(request) {
  return request.headers.get("cf-connecting-ip") || "unknown";
}

function rateLimited(key, max) {
  const now = Date.now();
  const recent = (hits.get(key) || []).filter((t) => now - t < RATE_WINDOW_MS);
  if (recent.length >= max) {
    hits.set(key, recent);
    return true;
  }
  recent.push(now);
  hits.set(key, recent);
  if (hits.size > 5000) {
    for (const [k, times] of hits) {
      if (times.every((t) => now - t >= RATE_WINDOW_MS)) hits.delete(k);
    }
  }
  return false;
}

/**
 * Thrown when the message could not be sent, so the handler can report
 * something more useful than "internal server error". The code is
 * Cloudflare's own (E_SENDER_DOMAIN_NOT_AVAILABLE and so on), or NOT_SET_UP.
 */
class MailError extends Error {
  constructor(message, code, detail) {
    super(message);
    this.code = code;
    this.detail = detail;
  }
}

/** "Custom Showers <noreply@customshowers.uk>" as the parts Cloudflare wants. */
function parseAddress(value) {
  const m = /^\s*(.*?)\s*<([^<>]+)>\s*$/.exec(value);
  if (!m) return value.trim();
  const name = m[1].replace(/^"|"$/g, "");
  return name ? { email: m[2].trim(), name } : m[2].trim();
}

/** The plain text half of the email, for inboxes and spam filters that want one. */
function htmlToText(html) {
  return html
    .replace(/<\/(?:p|div|h[1-6]|tr|table)>|<br\s*\/?>/gi, "\n")
    .replace(/<\/t[dh]>/gi, "  ")
    .replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/[ \t]+/g, " ")
    .replace(/ ?\n[ \n]*/g, "\n")
    .trim();
}

async function sendWithCloudflare(env, mail) {
  await env.EMAIL.send({
    from: parseAddress(mail.from),
    to: mail.to,
    ...(mail.replyTo ? { replyTo: mail.replyTo } : {}),
    subject: mail.subject.replace(/\s+/g, " ").trim(),
    html: mail.html,
    text: htmlToText(mail.html),
    attachments: (mail.attachments || []).map((a) => ({
      filename: a.filename,
      content: a.content,
      type: contentTypeFor(a.filename),
      disposition: "attachment",
    })),
  });
}

/** The old provider, kept as a spare until its account is closed. */
async function sendWithResend(env, mail) {
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
    },
    body: JSON.stringify({
      from: mail.from,
      to: [mail.to],
      ...(mail.replyTo ? { reply_to: mail.replyTo } : {}),
      subject: mail.subject,
      html: mail.html,
      attachments: mail.attachments,
    }),
  });
  if (!res.ok) throw new Error(`Resend returned ${res.status}: ${await res.text().catch(() => "")}`);
}

/** Send one email. Throws a MailError when no provider would take it. */
async function sendEmail(env, mail) {
  let failure = new MailError("No EMAIL binding on this worker", "NOT_SET_UP", null);
  if (env.EMAIL) {
    try {
      return await sendWithCloudflare(env, mail);
    } catch (err) {
      console.error("Cloudflare could not send the email", err?.code || "", String(err));
      failure = new MailError("Cloudflare could not send the email", err?.code || "", String(err).slice(0, 300));
    }
  }
  if (env.RESEND_API_KEY) {
    try {
      return await sendWithResend(env, mail);
    } catch (err) {
      console.error("Resend could not send the email", String(err));
    }
  }
  throw failure;
}

/** Escape everything that reaches the email body. All of it is user supplied. */
function esc(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const TD = 'style="padding:8px 10px;border-bottom:1px solid #e2e8f0;"';
const TH =
  'style="padding:8px 10px;border-bottom:2px solid #cbd5e1;text-align:left;font-size:12px;text-transform:uppercase;letter-spacing:0.05em;color:#475569;"';

const SUMMARY_LABELS = {
  runWidthMm: "Overall run",
  heightMm: "Height",
  panelCount: "Panels",
  cornerCount: "Corners",
  mounting: "Fixing",
  finish: "Finish",
  handle: "Handle",
  glass: "Glass",
  glassType: "Glass type",
  glassCoating: "Coating",
  openingWidths: "Opening measured",
  openingCondition: "Walls and floor",
  measuredBy: "Checked with",
};

function summaryRows(summary) {
  return Object.entries(summary || {})
    .map(
      ([k, v]) =>
        `<tr><td ${TD} width="160"><strong>${esc(SUMMARY_LABELS[k] || k)}</strong></td><td ${TD}>${esc(v)}</td></tr>`
    )
    .join("");
}

function buildSpecTable(panels) {
  const rows = panels
    .map((p) => {
      const detail = [];
      if (p.door) {
        const count = p.door.hingeCount ? `${esc(p.door.hingeCount)} × ` : "";
        detail.push(
          `${count}${esc(p.door.hingeBrand)} hinges, ${esc(p.door.hingeSide)} hand`,
          `opens ${p.door.swing === "both" ? "both ways" : "outwards only"}`,
          esc(p.door.sealType)
        );
        if (p.door.hingeHeightsMm?.length) {
          detail.push(
            `hinge centres ${p.door.hingeHeightsMm.map(esc).join(" / ")}mm from the bottom`
          );
        }
      }
      for (const n of p.notches || []) {
        detail.push(`notch ${esc(n.corner)} ${esc(n.widthMm)}×${esc(n.heightMm)}mm`);
      }
      // Cutouts carry their own height, so they are listed rather than folded
      // into the run-on detail line — the workshop reads these one at a time.
      const cutouts = (p.cutouts || [])
        .map((c) => `<div>${esc(c.description)} — ${esc(c.heightMm)}mm, ${esc(c.edge)}</div>`)
        .join("");

      return `
        <tr>
          <td ${TD}><strong>${esc(p.label)}</strong>${
            detail.length
              ? `<div style="color:#64748b;font-size:12px;margin-top:4px;">${detail.join(" · ")}</div>`
              : ""
          }${
            cutouts
              ? `<div style="color:#64748b;font-size:12px;margin-top:4px;">${cutouts}</div>`
              : ""
          }</td>
          <td ${TD} align="right">${esc(p.tightWidthMm)} × ${esc(p.tightHeightMm)}</td>
          <td ${TD} align="right"><strong>${esc(p.cutWidthMm)} × ${esc(p.cutHeightMm)}</strong></td>
          <td ${TD} align="right">${esc(p.weightKg)}kg</td>
        </tr>`;
    })
    .join("");

  return `
    <table style="border-collapse:collapse;width:100%;font-family:Arial,sans-serif;font-size:14px;">
      <thead>
        <tr>
          <th ${TH}>Panel</th>
          <th ${TH} align="right">Measured (mm)</th>
          <th ${TH} align="right">Cut size (mm)</th>
          <th ${TH} align="right">Weight</th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>`;
}

function businessHtml({ customer, summary, spec, disclaimer, specTable, tooFast, challengeSkipped, antispam, mailAttachments }) {
  const warnings = spec?.warnings || [];
  const blockingIssues = spec?.blockingIssues || [];
  const rakeNotes = spec?.rakeNotes || [];

  return `
    <div style="font-family:Arial,sans-serif;max-width:680px;margin:0 auto;color:#0f172a;">
      <h2 style="margin:0 0 4px;">New shower design</h2>
      <p style="margin:0 0 20px;color:#64748b;">Sent from the online configurator.</p>

      ${
        blockingIssues.length
          ? `<div style="margin:0 0 20px;padding:12px 14px;background:#fef2f2;border:1px solid #fca5a5;border-radius:6px;color:#991b1b;font-size:13px;">
               <strong>Cannot be made as drawn.</strong> The customer was told this and sent it anyway,
               so they are expecting an alternative:
               <ul style="margin:8px 0 0;padding-left:18px;">
                 ${blockingIssues.map((w) => `<li>${esc(w)}</li>`).join("")}
               </ul>
             </div>`
          : ""
      }

      ${
        tooFast
          ? `<div style="margin:0 0 20px;padding:12px 14px;background:#fef2f2;border:1px solid #fca5a5;border-radius:6px;color:#991b1b;font-size:13px;">
               <strong>Possibly automated.</strong> The whole design was completed in
               ${esc(Math.round((antispam?.elapsedMs || 0) / 1000))} seconds, faster than a person
               usually manages. Worth a glance before you reply.
             </div>`
          : ""
      }
      ${
        challengeSkipped
          ? `<div style="margin:0 0 20px;padding:12px 14px;background:#fffbeb;border:1px solid #fcd34d;border-radius:6px;color:#92400e;font-size:13px;">
               <strong>Security check did not run.</strong> The Turnstile widget failed to load for
               this visitor, usually an ad blocker. Most likely a real customer, but it was not
               verified.
             </div>`
          : ""
      }

      <h3 style="margin:24px 0 8px;">Customer</h3>
      <table style="border-collapse:collapse;width:100%;font-size:14px;">
        <tr><td ${TD} width="160"><strong>Name</strong></td><td ${TD}>${esc(customer.name)}</td></tr>
        <tr><td ${TD}><strong>Email</strong></td><td ${TD}><a href="mailto:${esc(customer.email)}">${esc(customer.email)}</a></td></tr>
        <tr><td ${TD}><strong>Phone</strong></td><td ${TD}>${esc(customer.phone)}</td></tr>
        <tr><td ${TD}><strong>Postcode</strong></td><td ${TD}>${esc(customer.postcode)}</td></tr>
      </table>

      <h3 style="margin:24px 0 8px;">Configuration</h3>
      <table style="border-collapse:collapse;width:100%;font-size:14px;">
        ${summaryRows(summary)}
        <tr><td ${TD}><strong>Channel required</strong></td><td ${TD}>${esc(spec?.totalChannelLengthMm)}mm</td></tr>
        <tr><td ${TD}><strong>Total weight</strong></td><td ${TD}>${esc(spec?.totalGlassWeightKg)}kg</td></tr>
      </table>

      <h3 style="margin:24px 0 8px;">Panel schedule</h3>
      ${specTable}

      ${
        rakeNotes.length
          ? `<h3 style="margin:24px 0 8px;">Out of square</h3><ul style="font-size:14px;color:#334155;">${rakeNotes
              .map((n) => `<li>${esc(n)}</li>`)
              .join("")}</ul>`
          : ""
      }

      ${
        warnings.length
          ? `<div style="margin:24px 0;padding:14px 16px;background:#fffbeb;border:1px solid #fcd34d;border-radius:6px;">
               <strong style="color:#92400e;">Check before cutting</strong>
               <ul style="margin:8px 0 0;padding-left:18px;color:#92400e;font-size:14px;">
                 ${warnings.map((w) => `<li>${esc(w)}</li>`).join("")}
               </ul>
             </div>`
          : ""
      }

      ${
        customer.notes
          ? `<h3 style="margin:24px 0 8px;">Customer notes</h3><p style="font-size:14px;white-space:pre-wrap;">${esc(customer.notes)}</p>`
          : ""
      }

      <p style="margin-top:24px;padding-top:16px;border-top:1px solid #e2e8f0;color:#64748b;font-size:12px;">
        ${esc(disclaimer)}
      </p>
      ${
        mailAttachments.length
          ? (() => {
              const drawings = mailAttachments.filter((a) => a.filename.endsWith(".png"));
              const shots = mailAttachments.filter((a) => !a.filename.endsWith(".png"));
              return `<p style="color:#64748b;font-size:12px;">Drawings: ${
                drawings.map((a) => esc(a.filename)).join(", ") || "none"
              }.${
                shots.length
                  ? ` Customer photos: ${shots
                      .map((a) => esc(a.filename))
                      .join(
                        ", "
                      )} — the <strong>measured-</strong> ones were taken at the wall and show the tape in place for that measurement, so they can be checked against the figures above.`
                  : ""
              }</p>`;
            })()
          : `<p style="color:#b45309;font-size:12px;">No drawings were attached — work from the panel schedule above.</p>`
      }
    </div>`;
}

function customerHtml({ customer, summary, disclaimer, specTable }) {
  return `
    <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;color:#0f172a;">
      <h2>Thanks, ${esc(String(customer.name).split(" ")[0])}</h2>
      <p style="font-size:14px;">
        We have your design and will be in touch to confirm the sizes. Here is what you sent us:
      </p>
      <table style="border-collapse:collapse;width:100%;font-size:14px;">
        ${summaryRows(summary)}
      </table>
      ${specTable}
      <p style="margin-top:24px;padding-top:16px;border-top:1px solid #e2e8f0;color:#64748b;font-size:12px;">
        ${esc(disclaimer)}
      </p>
      <p style="font-size:14px;">Questions? Just reply to this email.</p>
    </div>`;
}

// ── Gemini Photo Recognition ────────────────────────────────────────────────

/**
 * Exported for testing: validate images array for Gemini API.
 */
export function validateGeminiImages(images) {
  const errors = [];

  if (!Array.isArray(images)) {
    errors.push("images must be an array");
    return { valid: false, errors };
  }

  if (images.length === 0) {
    errors.push("at least one image is required");
  }

  if (images.length > MAX_GEMINI_IMAGES) {
    errors.push(`maximum ${MAX_GEMINI_IMAGES} images allowed, received ${images.length}`);
  }

  for (let i = 0; i < images.length; i++) {
    const img = images[i];
    if (!img || typeof img !== "object") {
      errors.push(`image ${i}: must be an object`);
      continue;
    }

    if (!img.mimeType || typeof img.mimeType !== "string") {
      errors.push(`image ${i}: mimeType is required`);
    } else if (!ALLOWED_GEMINI_MIMES.includes(img.mimeType)) {
      errors.push(`image ${i}: mimeType must be one of ${ALLOWED_GEMINI_MIMES.join(", ")}`);
    }

    if (!img.data || typeof img.data !== "string") {
      errors.push(`image ${i}: data (base64) is required`);
    } else {
      const bytes = Math.ceil((img.data.length * 3) / 4);
      if (bytes > MAX_GEMINI_IMAGE_BYTES) {
        errors.push(`image ${i}: size ${bytes} bytes exceeds ${MAX_GEMINI_IMAGE_BYTES} bytes limit`);
      }
    }
  }

  return { valid: errors.length === 0, errors };
}

/**
 * Exported for testing: parse and validate Gemini API response.
 */
export function parseGeminiResponse(rawResponse, type) {
  try {
    if (!rawResponse || typeof rawResponse !== "object") {
      return { valid: false, error: "Invalid response format" };
    }

    const candidate = rawResponse.candidates?.[0];
    if (!candidate) {
      return { valid: false, error: "No candidates in response" };
    }

    const content = candidate.content?.parts?.[0]?.text;
    if (!content) {
      return { valid: false, error: "No text content in response" };
    }

    let parsed;
    try {
      parsed = JSON.parse(content);
    } catch (e) {
      return { valid: false, error: "Response is not valid JSON" };
    }

    // Validate structure based on type
    if (type === "analyse") {
      if (!Array.isArray(parsed.readings)) {
        return { valid: false, error: "readings must be an array" };
      }

      // Validate and clamp each reading
      const validatedReadings = parsed.readings.map((r) => ({
        value: typeof r.value === "number" ? r.value : null,
        unit: typeof r.unit === "string" ? r.unit : "",
        confidence: clampConfidence(r.confidence),
        source: typeof r.source === "string" ? r.source : "",
      }));

      return {
        valid: true,
        data: {
          readings: validatedReadings,
          notes: typeof parsed.notes === "string" ? parsed.notes : "",
        },
      };
    } else if (type === "suggest") {
      return {
        valid: true,
        data: {
          config: parsed.config || {},
          notes: typeof parsed.notes === "string" ? parsed.notes : "",
        },
      };
    }

    return { valid: false, error: "Unknown response type" };
  } catch (err) {
    return { valid: false, error: `Parse error: ${err.message}` };
  }
}

/**
 * Exported for testing: clamp confidence to 0-1 range.
 */
export function clampConfidence(value) {
  if (typeof value !== "number" || isNaN(value)) {
    return 0;
  }
  return Math.max(0, Math.min(1, value));
}

/**
 * Call Gemini API with timeout and error handling.
 */
async function callGeminiAPI(apiKey, model, prompt, images, schema) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), GEMINI_TIMEOUT_MS);

  try {
    const parts = [{ text: prompt }];

    // Add images as inline data
    for (const img of images) {
      parts.push({
        inline_data: {
          mime_type: img.mimeType,
          data: img.data,
        },
      });
    }

    const response = await fetch(buildGeminiUrl(model), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify({
        contents: [{ parts }],
        generationConfig: {
          responseMimeType: "application/json",
          responseSchema: schema,
        },
      }),
      signal: controller.signal,
    });

    clearTimeout(timeoutId);

    if (!response.ok) {
      const errorText = await response.text().catch(() => "");
      return {
        success: false,
        error: `Gemini API returned ${response.status}`,
        detail: errorText.slice(0, 200),
      };
    }

    const data = await response.json();
    return { success: true, data };
  } catch (err) {
    clearTimeout(timeoutId);

    if (err.name === "AbortError") {
      return { success: false, error: "Request timed out" };
    }

    return { success: false, error: err.message };
  }
}

/**
 * Verify Turnstile token (shared by both Gemini endpoints).
 * Strict mode: missing token returns success: false.
 */
async function verifyTurnstile(token, secretKey) {
  if (!token) {
    return { success: false, error: "Security check required", status: 403 };
  }

  const verifyRes = await fetch(
    "https://challenges.cloudflare.com/turnstile/v0/siteverify",
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: `secret=${secretKey}&response=${token}`,
    }
  );

  const verify = await verifyRes.json();

  if (!verify.success) {
    const codes = verify["error-codes"] || [];
    return {
      success: false,
      error: "Security check failed",
      codes,
    };
  }

  return { success: true };
}

/**
 * Handler for /analyse endpoint: analyse measurement photos.
 */
async function handleAnalyse(request, env, corsHeaders) {
  try {
    const body = await request.json();
    const { images, turnstileToken } = body || {};

    // Verify Turnstile if configured (strict: missing/invalid token -> 403)
    if (env.TURNSTILE_SECRET_KEY) {
      const verification = await verifyTurnstile(turnstileToken, env.TURNSTILE_SECRET_KEY);
      if (!verification.success) {
        return json(
          { available: false, reason: verification.error },
          verification.status || 403,
          corsHeaders
        );
      }
    }

    // Check if Gemini API key is configured
    if (!env.GEMINI_API_KEY) {
      return json(
        { available: false, reason: "Feature not configured" },
        200,
        corsHeaders
      );
    }

    // Validate images
    const validation = validateGeminiImages(images);
    if (!validation.valid) {
      return json(
        { available: false, reason: validation.errors.join("; ") },
        200,
        corsHeaders
      );
    }

    // Call Gemini API
    const prompt = `Analyse these shower measurement photos. Extract visible measurements including:
- Opening height (height of the shower opening)
- Floor width (width at floor level)
- Wall lean or out-of-plumb (any deviation from vertical)
- Tape measure or laser readings visible in the photos

For each measurement found, provide:
- value: the numeric measurement
- unit: the unit (mm, cm, m, inches, etc.)
- confidence: your confidence level (0.0 to 1.0)
- source: brief description of what you observed (e.g., "tape measure showing 1850mm on left wall")

Include a notes field with any observations about measurement quality, visibility, or conditions.`;

    const schema = {
      type: "object",
      properties: {
        readings: {
          type: "array",
          items: {
            type: "object",
            properties: {
              value: { type: "number" },
              unit: { type: "string" },
              confidence: { type: "number" },
              source: { type: "string" },
            },
            required: ["value", "unit", "confidence", "source"],
          },
        },
        notes: { type: "string" },
      },
      required: ["readings", "notes"],
    };

    const model = env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL;
    const result = await callGeminiAPI(env.GEMINI_API_KEY, model, prompt, images, schema);

    if (!result.success) {
      return json(
        { available: false, reason: result.error },
        200,
        corsHeaders
      );
    }

    // Parse and validate response
    const parsed = parseGeminiResponse(result.data, "analyse");
    if (!parsed.valid) {
      return json(
        { available: false, reason: parsed.error },
        200,
        corsHeaders
      );
    }

    return json(
      { available: true, ...parsed.data },
      200,
      corsHeaders
    );
  } catch (err) {
    console.error("Gemini /analyse error:", err);
    return json(
      { available: false, reason: "Internal error" },
      200,
      corsHeaders
    );
  }
}

/**
 * Handler for /suggest endpoint: suggest shower configuration from room photo.
 */
async function handleSuggest(request, env, corsHeaders) {
  try {
    const body = await request.json();
    const { images, turnstileToken } = body || {};

    // Verify Turnstile if configured (strict: missing/invalid token -> 403)
    if (env.TURNSTILE_SECRET_KEY) {
      const verification = await verifyTurnstile(turnstileToken, env.TURNSTILE_SECRET_KEY);
      if (!verification.success) {
        return json(
          { available: false, reason: verification.error },
          verification.status || 403,
          corsHeaders
        );
      }
    }

    // Check if Gemini API key is configured
    if (!env.GEMINI_API_KEY) {
      return json(
        { available: false, reason: "Feature not configured" },
        200,
        corsHeaders
      );
    }

    // Validate images
    const validation = validateGeminiImages(images);
    if (!validation.valid) {
      return json(
        { available: false, reason: validation.errors.join("; ") },
        200,
        corsHeaders
      );
    }

    // Call Gemini API
    const prompt = `Analyse this bathroom/shower area photo and suggest a shower configuration. Consider:
- Available space and opening dimensions
- Wall conditions and mounting options
- Suitable panel count and arrangement
- Appropriate glass type and finish
- Handle placement recommendations

Provide a suggested configuration with relevant fields (panelCount, mounting, finish, handle, glass, etc.) and notes explaining your recommendations.`;

    const schema = {
      type: "object",
      properties: {
        config: {
          type: "object",
          properties: {
            panelCount: { type: "number" },
            mounting: { type: "string" },
            finish: { type: "string" },
            handle: { type: "string" },
            glass: { type: "string" },
            openingWidthMm: { type: "number" },
            heightMm: { type: "number" },
          },
        },
        notes: { type: "string" },
      },
      required: ["config", "notes"],
    };

    const model = env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL;
    const result = await callGeminiAPI(env.GEMINI_API_KEY, model, prompt, images, schema);

    if (!result.success) {
      return json(
        { available: false, reason: result.error },
        200,
        corsHeaders
      );
    }

    // Parse and validate response
    const parsed = parseGeminiResponse(result.data, "suggest");
    if (!parsed.valid) {
      return json(
        { available: false, reason: parsed.error },
        200,
        corsHeaders
      );
    }

    return json(
      { available: true, ...parsed.data },
      200,
      corsHeaders
    );
  } catch (err) {
    console.error("Gemini /suggest error:", err);
    return json(
      { available: false, reason: "Internal error" },
      200,
      corsHeaders
    );
  }
}
