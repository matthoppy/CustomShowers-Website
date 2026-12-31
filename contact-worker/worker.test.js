/**
 * The quote form handler: checked for spam, kept in D1 and emailed.
 * Run with: node contact-worker/worker.test.js
 */
import { test, afterEach } from "node:test";
import assert from "node:assert";
import worker, { newQuoteId, readEnquiry } from "./worker.js";

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

function request(body, origin = "https://customshowers.uk") {
  return new Request("https://worker.test/", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: origin },
    body: JSON.stringify(body),
  });
}

function fakeD1(runs, { fail = false } = {}) {
  return {
    prepare: (sql) => ({
      bind: (...args) => ({
        run: async () => {
          if (fail) throw new Error("D1 down");
          runs.push({ sql, args });
          return { success: true };
        },
      }),
    }),
  };
}

function mockFetch({ turnstile = true, resend = true } = {}) {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    calls.push({ url: u, init });
    if (u.includes("turnstile")) return new Response(JSON.stringify({ success: turnstile }));
    if (u.includes("resend.com")) return new Response(JSON.stringify({ id: "mail" }), { status: resend ? 200 : 500 });
    return new Response("", { status: 200 });
  };
  return calls;
}

/** Cloudflare's send_email binding: records what it is given, or fails like the real one. */
function fakeEmail({ fail = "" } = {}) {
  const sent = [];
  return {
    sent,
    send: async (message) => {
      if (fail) throw Object.assign(new Error(fail), { code: fail });
      sent.push(message);
      return { messageId: "id" };
    },
  };
}

const ENV = { TURNSTILE_SECRET_KEY: "ts_test" };
const form = {
  name: "Jo Bloggs",
  email: "jo@example.com",
  phone: "07000 000000",
  address: "1 Street, London, SW6 1AA",
  serviceType: "London",
  message: "Walk-in screen please",
  turnstileToken: "tok",
  utm_source: "google",
  gclid: "abc",
};

test("quote ids read as Q-YYYYMMDD-XXXX without confusable letters", () => {
  assert.match(newQuoteId(new Date("2026-11-03T10:00:00Z")), /^Q-20261103-[A-HJ-NP-Z2-9]{4}$/);
});

test("the form's fields are read whichever casing the client used", () => {
  const q = readEnquiry({ name: " A ", email: "a@b.c", service_type: "Outside London", photo: { name: "x.jpg", type: "image/jpeg", data: "aGk=" } });
  assert.strictEqual(q.name, "A");
  assert.strictEqual(q.serviceType, "Outside London");
  assert.strictEqual(q.photo.name, "x.jpg");
  assert.strictEqual(readEnquiry({ photo: { name: "x" } }).photo, null);
});

test("a good enquiry is kept, emailed with the photo attached, and the quote number travels", async () => {
  const calls = mockFetch();
  const runs = [];
  const puts = [];
  const EMAIL = fakeEmail();
  const env = { ...ENV, EMAIL, JOBS: fakeD1(runs), FILES_KV: { put: async (key, bytes, opts) => puts.push({ key, bytes: bytes.length, opts }) } };
  const res = await worker.fetch(request({ ...form, photo: { name: "my sketch.png", type: "image/png", data: btoa("png") } }), env);
  const body = await res.json();
  assert.strictEqual(res.status, 200);
  assert.strictEqual(body.success, true);
  assert.match(body.quoteId, /^Q-/);
  assert.strictEqual(puts[0].key, `quotes/${body.quoteId}/my_sketch.png`);
  assert.ok(runs[0].sql.includes("INSERT INTO quotes"));
  assert.ok(runs[1].sql.includes("UPDATE quotes SET emailed = 1"));
  const [workshop, customer] = EMAIL.sent;
  assert.strictEqual(EMAIL.sent.length, 2);
  assert.ok(workshop.subject.includes(body.quoteId));
  assert.deepStrictEqual(workshop.from, { email: "noreply@customshowers.uk", name: "Custom Showers Website" });
  assert.strictEqual(workshop.to, "sales@customshowers.uk");
  assert.strictEqual(workshop.replyTo, "jo@example.com");
  assert.deepStrictEqual(workshop.attachments, [
    { filename: "my sketch.png", content: btoa("png"), type: "image/png", disposition: "attachment" },
  ]);
  assert.match(workshop.text, /Name Jo Bloggs\n/);
  assert.ok(!/[<>]/.test(workshop.text), "no tags left in the plain text");
  assert.strictEqual(customer.to, "jo@example.com");
  assert.ok(!calls.some((c) => c.url.includes("resend.com")), "Resend is not used");
  assert.ok(calls.some((c) => c.url.includes("googleadservices.com")));
  const check = calls.find((c) => c.url.includes("turnstile"));
  assert.strictEqual(check.init.body, "secret=ts_test&response=tok", "the form's token is checked with Cloudflare");
});

test("nothing is copied to Supabase, even with its old settings still there", async () => {
  const calls = mockFetch();
  const runs = [];
  const env = { ...ENV, EMAIL: fakeEmail(), SUPABASE_URL: "https://x.supabase.co", SUPABASE_SERVICE_KEY: "k", JOBS: fakeD1(runs) };
  const res = await worker.fetch(request(form), env);
  assert.strictEqual(res.status, 200);
  assert.ok(!calls.some((c) => c.url.includes("supabase")));
  assert.strictEqual(runs[0].args.length, (runs[0].sql.match(/\?\d+/g) || []).length, "one value for every placeholder");
});

test("without a database the email alone counts as received; with neither it fails", async () => {
  mockFetch();
  const res = await worker.fetch(request(form), { ...ENV, EMAIL: fakeEmail() });
  assert.strictEqual((await res.json()).success, true);
  const dead = await worker.fetch(request(form), {
    ...ENV,
    EMAIL: fakeEmail({ fail: "E_DELIVERY_FAILED" }),
    JOBS: fakeD1([], { fail: true }),
  });
  assert.strictEqual(dead.status, 500);
});

test("a failed email never loses an enquiry the database has kept", async () => {
  mockFetch();
  const runs = [];
  const res = await worker.fetch(request(form), {
    ...ENV,
    EMAIL: fakeEmail({ fail: "E_SENDER_DOMAIN_NOT_AVAILABLE" }),
    JOBS: fakeD1(runs),
  });
  assert.strictEqual(res.status, 200);
  assert.ok(!runs.some((r) => r.sql.includes("SET emailed = 1")), "not marked as emailed");
});

test("Resend is the spare while its key is still there", async () => {
  const calls = mockFetch();
  const EMAIL = fakeEmail({ fail: "E_DAILY_LIMIT_EXCEEDED" });
  const res = await worker.fetch(request(form), { ...ENV, EMAIL, RESEND_API_KEY: "re_test" });
  assert.strictEqual((await res.json()).success, true);
  const mails = calls.filter((c) => c.url.includes("resend.com")).map((c) => JSON.parse(c.init.body));
  assert.deepStrictEqual(mails.map((m) => m.to), [["sales@customshowers.uk"], ["jo@example.com"]]);
  assert.strictEqual(mails[0].reply_to, "jo@example.com");
});

test("a photo with a malformed type is still attached", async () => {
  mockFetch();
  const EMAIL = fakeEmail();
  await worker.fetch(request({ ...form, photo: { name: "x", type: "not a type", data: "aGk=" } }), { ...ENV, EMAIL });
  assert.strictEqual(EMAIL.sent[0].attachments[0].type, "application/octet-stream");
});

test("a bad or missing security token is refused before anything is kept", async () => {
  mockFetch({ turnstile: false });
  const runs = [];
  const env = { ...ENV, JOBS: fakeD1(runs) };
  assert.strictEqual((await worker.fetch(request(form), env)).status, 403);
  assert.strictEqual((await worker.fetch(request({ ...form, turnstileToken: "" }), env)).status, 403);
  assert.strictEqual(runs.length, 0);
});

test("name and email are required", async () => {
  mockFetch();
  assert.strictEqual((await worker.fetch(request({ email: "a@b.c" }), ENV)).status, 400);
});
