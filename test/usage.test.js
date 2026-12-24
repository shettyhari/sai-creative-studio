/* Exact API errors, token and cost records, and the usage report. OFFLINE: OpenAI is replaced by a small local stand-in
   that answers in OpenAI's documented formats. No real API is contacted. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { costOf, priceFor, brandInText, matchCalls, cleanPrices } from "../server/ai/usage.js";

const ROOT = path.resolve(import.meta.dirname, ".."), KEY = "sk-proj-SECRETsecretSECRET1234";
let next = [], hits = 0, fake, srv, base, dir, cookie = "";
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const okText = (usage) => ({ status: 200, body: { choices: [{ message: { content: '{"ok":true}' }, finish_reason: "stop" }], ...(usage ? { usage } : {}) } });
const err = (status, code, message, type = "invalid_request_error") => ({ status, body: { error: { message, type, code } } });
const req = async (method, url, body, headers = {}) => { const r = await fetch(base + url, { method, headers: { "content-type": "application/json", "x-studio": "1", cookie, ...headers }, body: body === undefined ? undefined : JSON.stringify(body) }); const sc = r.headers.get("set-cookie"); if (sc) cookie = sc.split(";")[0]; return { status: r.status, body: await r.json().catch(() => null) }; };
const rows = (sql, ...a) => { const d = new DatabaseSync(path.join(dir, "studio.db"), { readOnly: true }); try { return d.prepare(sql).all(...a); } finally { d.close(); } };
const last = () => rows("SELECT * FROM ai_log ORDER BY id DESC LIMIT 1")[0];

function makeOldDatabase(file) { /* exactly the tables the studio had before this update */
  const d = new DatabaseSync(file);
  d.exec(`CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'member', pass_hash TEXT NOT NULL, must_change INTEGER NOT NULL DEFAULT 0, disabled INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, last_login INTEGER);
  CREATE TABLE records (store TEXT NOT NULL, id TEXT NOT NULL, brand_id TEXT, category TEXT, data TEXT NOT NULL, rev INTEGER NOT NULL DEFAULT 1, created_by TEXT, created_at INTEGER NOT NULL, updated_by TEXT, updated_at INTEGER NOT NULL, PRIMARY KEY (store, id));
  CREATE TABLE ai_log (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, user_id TEXT, kind TEXT NOT NULL, provider TEXT, model TEXT, ok INTEGER NOT NULL, ms INTEGER, error TEXT);`);
  const t = Date.now() - 5 * 864e5;
  d.prepare("INSERT INTO users(id,email,name,role,pass_hash,created_at) VALUES('u_old','old@x.com','Old Person','member','x',?)").run(t);
  d.prepare("INSERT INTO records(store,id,data,created_by,created_at,updated_at) VALUES('brands','bA',?,'u_old',?,?)").run(JSON.stringify({ name: "Alpha Foods" }), t, t);
  d.prepare("INSERT INTO records(store,id,brand_id,data,created_by,created_at,updated_at) VALUES('runs','runOld','bA',?,'u_old',?,?)").run(JSON.stringify({ at: t, brandId: "bA", brandName: "Alpha Foods", prompt: "Old creative" }), t + 1000, t + 90e3);
  d.prepare("INSERT INTO ai_log(ts,user_id,kind,provider,model,ok,ms,error) VALUES(?,'u_old','text','openai','gpt-6.2-sol',1,30000,NULL)").run(t + 40e3);
  d.prepare("INSERT INTO ai_log(ts,user_id,kind,provider,model,ok,ms,error) VALUES(?,'u_old','text','openai','gpt-6.2-sol',0,2000,'quota_exceeded')").run(t + 60e3);
  d.close();
}
before(async () => {
  fake = http.createServer(async (q, r) => { for await (const _ of q); hits++; const a = next.shift() || okText(); r.writeHead(a.status, { "content-type": "application/json", "x-request-id": "req_test_" + hits }); r.end(JSON.stringify(a.body)); });
  await new Promise((r) => fake.listen(0, "127.0.0.1", r));
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ebg-usage-")); makeOldDatabase(path.join(dir, "studio.db"));
  /* the studio's own set-up creates the first admin only on an empty database, so a session is added directly */
  const port = 8800 + Math.floor(Math.random() * 500); base = "http://127.0.0.1:" + port;
  const A = await import("../server/auth.js"), { openDatabase } = await import("../server/db.js"); const db = openDatabase(path.join(dir, "studio.db"));
  db.run("INSERT INTO users(id,email,name,role,pass_hash,created_at) VALUES('u_admin','a@x.com','Test Admin','admin','x',?)", Date.now()); cookie = A.SESSION_COOKIE + "=" + A.createSession(db, "u_admin"); db.close();
  const dead = "http://127.0.0.1:9";
  srv = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "server/index.js"], { cwd: ROOT, stdio: "ignore", env: { ...process.env, PORT: String(port), HOST: "127.0.0.1", DATA_DIR: dir, BACKUP_DISABLED: "1", OPENAI_BASE_URL: "http://127.0.0.1:" + fake.address().port, ANTHROPIC_BASE_URL: dead, GEMINI_BASE_URL: dead, OPENAI_API_KEY: "" } });
  for (let i = 0; i < 60; i++) { try { if ((await fetch(base + "/healthz")).ok) break; } catch (_) {} await new Promise((r) => setTimeout(r, 100)); }
  await req("PUT", "/api/admin/ai/key/openai", { key: KEY });
  await req("PUT", "/api/admin/ai", { text: { provider: "openai", model: "gpt-6.2-sol", quickModel: "gpt-5.4-mini" }, image: { provider: "openai", model: "gpt-image-2.5-flare", quality: "medium" } });
  await req("PUT", "/api/store/brands/bB", { data: { name: "Beta Spa" } });
});
after(() => { srv.kill(); fake.close(); });

test("an existing database is copied first, upgraded, and keeps every old value", () => {
  const copies = fs.readdirSync(path.join(dir, "backups")); assert.equal(copies.length, 1); assert.match(copies[0], /before-update\.db$/);
  const c = new DatabaseSync(path.join(dir, "backups", copies[0]), { readOnly: true });
  const cols = "id,ts,user_id,kind,provider,model,ok,ms,error", was = c.prepare(`SELECT ${cols} FROM ai_log ORDER BY id`).all(); c.close();
  assert.deepEqual(rows(`SELECT ${cols} FROM ai_log WHERE id<=2 ORDER BY id`), was);
  assert.equal(rows("SELECT input_tokens,cost_usd FROM ai_log WHERE id=1")[0].cost_usd, null, "nothing is invented for old calls");
});

for (const [name, a, app, reason, words, tries] of [
  ["no credit", err(429, "credit_balance_exhausted", "Your credit balance is exhausted.", "insufficient_quota"), "quota_exceeded", "no_credit", /no API credit left/, 1],
  ["organisation spending limit", err(429, "organization_spend_limit_exceeded", "Spend limit reached.", "insufficient_quota"), "quota_exceeded", "org_spend_limit", /organisation has reached its spending limit/, 1],
  ["project spending limit", err(429, "project_spend_limit_exceeded", "Spend limit reached."), "quota_exceeded", "project_spend_limit", /project has reached its spending limit/, 1],
  ["key spending limit", err(429, "api_key_spend_limit_exceeded", "Spend limit reached."), "quota_exceeded", "key_spend_limit", /its own monthly spending limit/, 1],
  ["approved usage limit", err(429, "organization_usage_limit_exceeded", "Usage limit."), "quota_exceeded", "usage_limit", /usage limit OpenAI approved/, 1],
  ["older general quota error", err(429, "insufficient_quota", "You exceeded your current quota, please check your plan and billing details.", "insufficient_quota"), "quota_exceeded", "billing_unspecified", /didn't say which one/, 1],
  ["wrong key", err(401, "invalid_api_key", `Incorrect API key provided: ${KEY}.`), "provider_auth", "invalid_key", /rejected the company API key/, 1],
  ["organisation mismatch", err(401, "mismatched_organization", "OpenAI-Organization header should match organization for API key"), "provider_auth", "org_mismatch", /doesn't match the organisation/, 1],
  ["model not available", err(404, "model_not_found", "The model does not exist or you do not have access to it."), "provider_model", "model", /isn't available/, 1],
  ["rate limit that mentions billing", err(429, "rate_limit_exceeded", "Rate limit reached for gpt-6.2-sol. Visit platform.openai.com/account/billing to add a payment method."), "rate_limited", "rate_limit", /not a credit problem/, 2],
]) test("exact error: " + name, async () => {
  next = [a, a]; const h = hits; const r = await req("POST", "/api/ai/text", { input: "hello" }); next = [];
  assert.equal(r.body.code, app); assert.equal(r.body.reason, reason); assert.match(r.body.message, words); assert.match(r.body.message, /OpenAI's exact error: .*HTTP \d+/);
  assert.equal(hits - h, tries, "billing and key errors are never retried"); const l = last();
  assert.equal(l.ok, 0); assert.equal(l.reason, reason); assert.equal(l.provider_code, a.body.error.code); assert.equal(l.http_status, a.status); assert.equal(l.attempts, tries); assert.equal(l.request_id, "req_test_" + hits); assert.equal(l.cost_usd, null);
  assert.ok(!JSON.stringify([r.body, l]).includes("SECRET"), "the key never appears");
});

test("text call: tokens, cached tokens, duration, page and cost are recorded", async () => {
  next = [okText({ prompt_tokens: 10000, completion_tokens: 2000, prompt_tokens_details: { cached_tokens: 4000, cache_write_tokens: 1000 }, completion_tokens_details: { reasoning_tokens: 1500 } })];
  const r = await req("POST", "/api/ai/text", { input: 'Creative for "Beta Spa"' }, { referer: base + "/lab?pipeline=planned" }); assert.equal(r.status, 200); const l = last();
  assert.deepEqual([l.input_tokens, l.output_tokens, l.cached_tokens, l.cache_write_tokens, l.reasoning_tokens, l.app, l.brand_id, l.attempts], [10000, 2000, 4000, 1000, 1500, "lab", "bB", 1]);
  assert.ok(Math.abs(l.cost_usd - (5000 * 2 + 4000 * 0.1 + 1000 * 2.5 + 2000 * 10) / 1e6) < 1e-12);
});
test("a retry that then works is counted with its cause", async () => {
  next = [err(500, null, "server hiccup", "server_error"), okText({ prompt_tokens: 100, completion_tokens: 10 })]; await req("POST", "/api/ai/text", { input: "x" }); const l = last();
  assert.equal(l.ok, 1); assert.equal(l.attempts, 2); assert.match(l.retry_errors, /provider_down 500/); assert.equal(l.cached_tokens, null);
});
test("no usage in the reply: left empty, never guessed", async () => { next = [okText()]; await req("POST", "/api/ai/text", { input: "x" }); const l = last(); assert.equal(l.ok, 1); assert.equal(l.input_tokens, null); assert.equal(l.cost_usd, null); });
test("image call: image, size, quality, tokens and cost are recorded", async () => {
  next = [{ status: 200, body: { data: [{ b64_json: PNG }], usage: { input_tokens: 700, input_tokens_details: { text_tokens: 500, image_tokens: 200 }, output_tokens: 1400 } } }];
  const r = await req("POST", "/api/ai/image", { prompt: "Photo for the brand Beta Spa", aspect: { w: 1080, h: 1350 } }); assert.equal(r.status, 200); const l = last();
  assert.deepEqual([l.images, l.image_size, l.image_quality, l.input_tokens, l.image_input_tokens, l.output_tokens], [1, "1024x1536", "medium", 700, 200, 1400]);
  assert.ok(Math.abs(l.cost_usd - (500 * 5 + 200 * 8 + 1400 * 30) / 1e6) < 1e-12);
});
test("report: per creative, brand, employee and model; totals agree; only admins can see it", async () => {
  const at = Date.now(); await new Promise((r) => setTimeout(r, 1600));
  next = [okText({ prompt_tokens: 1000, completion_tokens: 100 })]; await req("POST", "/api/ai/text", { input: "plan" });
  await req("PUT", "/api/store/runs/runNew", { data: { at, brandId: "bB", brandName: "Beta Spa", prompt: "p", content: { blocks: [{ kind: "headline", text: "Relax Today" }] }, results: [] } });
  const d = (await req("GET", "/api/admin/usage/details?from=0")).body, c = d.creative.find((x) => x.label === "Relax Today"), o = d.creative.find((x) => x.label === "Old creative");
  assert.equal(c.brand, "Beta Spa"); assert.ok(c.textCalls >= 1 && c.input >= 1000); assert.equal(o.textCalls, 1); assert.equal(o.failed, 1); assert.equal(o.withTokens, 0);
  for (const g of ["creative", "brand", "employee", "model"]) { const s = (k) => d[g].reduce((a, x) => a + x[k], 0); for (const k of ["textCalls", "images", "failed", "input", "output", "retries"]) assert.equal(s(k), d.total[k], g + " " + k); assert.ok(Math.abs(s("cost") - d.total.cost) < 1e-9); }
  assert.ok(d.brand.some((b) => b.label === "Alpha Foods") && d.employee.some((b) => b.label === "Old Person") && d.model.some((b) => b.label === "gpt-image-2.5-flare"));
  await req("DELETE", "/api/store/runs/runNew"); const e = (await req("GET", "/api/admin/usage/details?from=0")).body; assert.equal(e.total.cost, d.total.cost, "deleting a creative doesn't lose its cost");
  const keep = cookie; cookie = ""; assert.equal((await req("GET", "/api/admin/usage/details")).status, 401); cookie = keep;
});
test("warning shows while failing and clears after a success", async () => {
  next = [err(429, "project_spend_limit_exceeded", "x")]; await req("POST", "/api/ai/text", { input: "x" }); assert.match((await req("GET", "/api/admin/usage/details")).body.problem.title, /Project spending limit/);
  await req("POST", "/api/ai/text", { input: "x" }); assert.equal((await req("GET", "/api/admin/usage/details")).body.problem, null);
});
test("prices, brands and matching rules are general", () => {
  assert.equal(priceFor("gpt-6.2-sol-2026-11-17").output, 10); assert.equal(priceFor("some-new-model"), null); assert.equal(costOf("text", { input: 1, output: 1 }, null), null);
  assert.equal(costOf("text", { input: 300000, output: 1 }, priceFor("gpt-6.2-sol")), null); assert.deepEqual(cleanPrices({ m: { input: "1", output: 2 }, bad: { input: -1 } }), { m: { input: 1, output: 2 } });
  const B = [{ id: 1, name: "Sun" }, { id: 2, name: "Sun Café & Co" }, { id: 3, name: "Moon" }];
  assert.equal(brandInText("ad for Sun Café & Co now", B), 2); assert.equal(brandInText("Sunday sale", B), null); assert.equal(brandInText("Sun and Moon", B), null);
  const R = [{ run_id: "a", user_id: "u", at: 1e6, saved_at: 1e6, brand_id: 1 }, { run_id: "b", user_id: "u", at: 2e6, saved_at: 2e6, brand_id: 3 }], C = (t, x = {}) => ({ user_id: "u", ts: t, ms: 0, started_at: t, ...x });
  assert.deepEqual(matchCalls([C(15e5), C(25e5), C(25e5, { brand_id: 1 }), C(25e5, { brand_id: 2 }), C(25e5, { user_id: "v" }), C(9e8), C(25e5, { app: "test" })], R).map((r) => r && r.run_id), ["a", "b", "a", null, null, null, null]);
});
