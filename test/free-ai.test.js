/* Free AI mode (Cloudflare). OFFLINE: Cloudflare and OpenAI are small local stand-ins. No real API is contacted. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
const ROOT = path.resolve(import.meta.dirname, ".."), ACC = "0123456789abcdef0123456789abcdef", TOK = "cf-SECRET-token-0123456789", PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
let cf, oa, srv, base, dir, admin = "", member = "", who = "admin", next = [], seen = [], openai = 0;
const listen = (h) => new Promise((r) => { const s = http.createServer(h); s.listen(0, "127.0.0.1", () => r(s)); });
const text = (neurons, t = '{"ok":true}') => ({ status: 200, neurons, body: { choices: [{ message: { content: t }, finish_reason: "stop" }], usage: { prompt_tokens: 1000, completion_tokens: 200 } } });
const fail = (status, code, message) => ({ status, body: { success: false, errors: [{ code, message }], result: {} } });
const image = (neurons) => ({ status: 200, neurons, body: { success: true, result: { image: PNG } } });
const req = async (m, u, b, as = who) => { const r = await fetch(base + u, { method: m, headers: { "content-type": "application/json", "x-studio": "1", cookie: as === "admin" ? admin : member }, body: b === undefined ? undefined : JSON.stringify(b) }); return { status: r.status, body: await r.json().catch(() => null) }; };
const sql = (q, ...a) => { const d = new DatabaseSync(path.join(dir, "studio.db")); try { return d.prepare(q).all(...a); } finally { d.close(); } };
const ask = (b = {}) => req("POST", "/api/ai/text", { input: "Plan an ad", ...b }), draw = (b = {}) => req("POST", "/api/ai/image", { prompt: "Photo", aspect: { w: 1080, h: 1350 }, ...b });
const state = async () => (await req("GET", "/api/admin/free", undefined, "admin")).body, last = () => sql("SELECT * FROM ai_log ORDER BY id DESC LIMIT 1")[0];
before(async () => {
  cf = await listen(async (q, r) => { const c = []; for await (const x of q) c.push(x); const raw = Buffer.concat(c); seen.push({ url: q.url, auth: q.headers.authorization, raw: raw.toString("latin1") }); const a = next.shift() || (q.url.includes("/run/") ? image(156.3) : text(20)); if (a.hang) return; if (a.delay) await new Promise((z) => setTimeout(z, a.delay)); r.writeHead(a.status, { "content-type": "application/json", "cf-ray": "ray-1", ...(a.neurons !== undefined ? { "cf-ai-neurons": String(a.neurons) } : {}) }); r.end(JSON.stringify(a.body)); });
  oa = await listen(async (q, r) => { openai++; for await (const _ of q); r.writeHead(200, { "content-type": "application/json" }); r.end(JSON.stringify({ choices: [{ message: { content: '{"ok":true}' } }] })); });
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ebg-free-"));
  const A = await import("../server/auth.js"), { openDatabase } = await import("../server/db.js"), db = openDatabase(path.join(dir, "studio.db"));
  for (const [id, role] of [["u1", "admin"], ["u2", "member"]]) db.run("INSERT INTO users(id,email,name,role,pass_hash,created_at) VALUES(?,?,?,?,'x',?)", id, id + "@x.com", id, role, Date.now());
  admin = A.SESSION_COOKIE + "=" + A.createSession(db, "u1"); member = A.SESSION_COOKIE + "=" + A.createSession(db, "u2"); db.close();
  const port = 9300 + Math.floor(Math.random() * 400), dead = "http://127.0.0.1:9"; base = "http://127.0.0.1:" + port;
  srv = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "server/index.js"], { cwd: ROOT, stdio: "ignore", env: { ...process.env, PORT: String(port), HOST: "127.0.0.1", DATA_DIR: dir, BACKUP_DISABLED: "1", CLOUDFLARE_RETRY_MS: "10", CLOUDFLARE_BASE_URL: `http://127.0.0.1:${cf.address().port}/client/v4`, OPENAI_BASE_URL: `http://127.0.0.1:${oa.address().port}`, ANTHROPIC_BASE_URL: dead, GEMINI_BASE_URL: dead } });
  for (let i = 0; i < 60; i++) { try { if ((await fetch(base + "/healthz")).ok) break; } catch (_) {} await new Promise((r) => setTimeout(r, 100)); }
  await req("PUT", "/api/admin/ai/key/openai", { key: "sk-openai-test-000000000" }); await req("PUT", "/api/admin/ai", { text: { provider: "openai", model: "gpt-6.2-sol", quickModel: "gpt-5.4-mini" }, image: { provider: "openai", model: "gpt-image-2.5-flare", quality: "medium" }, limits: { imagesPerUserPerDay: 1000, textPerUserPerDay: 1000 } });
});
after(() => { srv.kill(); cf.closeAllConnections(); cf.close(); oa.close(); });

test("OpenAI stays the default; only admins can connect or switch; the choice needs a connection", async () => {
  assert.equal((await state()).mode, "standard"); await ask(); assert.equal(openai, 1); assert.equal(seen.length, 0);
  for (const [m, u] of [["GET", "/api/admin/free"], ["PUT", "/api/admin/free"], ["PUT", "/api/admin/free/mode"], ["POST", "/api/admin/free/test"]]) assert.equal((await req(m, u, m === "GET" ? undefined : { mode: "free" }, "member")).status, 403);
  assert.equal((await req("PUT", "/api/admin/free/mode", { mode: "free" })).status, 400);
  assert.equal((await req("PUT", "/api/admin/free", { account: "nope", token: TOK })).status, 400);
});
test("the token is encrypted and never shown; testing works before switching", async () => {
  const v = await req("PUT", "/api/admin/free", { account: ACC, token: TOK }); assert.equal(v.body.connected, true); assert.equal(v.body.mode, "standard");
  assert.ok(!JSON.stringify([v.body, sql("SELECT * FROM settings")]).includes("SECRET"));
  assert.equal((await req("POST", "/api/admin/free/test", { kind: "text" })).body.ok, true); assert.match((await req("POST", "/api/admin/free/test", { kind: "image" })).body.image, /^data:image\/png/);
});
test("Free AI: Gemma for text and references, Klein for images, OpenAI untouched", async () => {
  const cfg = sql("SELECT value FROM settings WHERE key='ai_config'")[0].value; assert.equal((await req("PUT", "/api/admin/free/mode", { mode: "free" })).body.mode, "free"); openai = 0; seen = [];
  for (const tier of ["quick", "default", "complex"]) assert.equal((await ask({ tier })).body.model, "@cf/google/gemma-4-26b-a4b-it");
  await ask({ images: ["data:image/png;base64," + PNG] }); const b = JSON.parse(seen.at(-1).raw);
  assert.equal(b.messages[0].content[1].image_url.url, "data:image/png;base64," + PNG); assert.equal(b.chat_template_kwargs.enable_thinking, false); assert.equal(seen.at(-1).auth, "Bearer " + TOK); assert.ok(seen.at(-1).url.endsWith(`/accounts/${ACC}/ai/v1/chat/completions`));
  const d = await draw(); assert.match(d.body.data, /^data:image\/png;base64,/); assert.match(d.body.providerName, /drafts only/); assert.match(seen.at(-1).raw, /name="width"\r\n\r\n1024\r\n[\s\S]*name="height"\r\n\r\n1536/); assert.ok(seen.at(-1).url.endsWith("/ai/run/@cf/black-forest-labs/flux-2-klein-4b"));
  const l = last(); assert.deepEqual([l.provider, l.neurons, l.cost_usd, l.images], ["cloudflare", 156.3, 0, 1]); assert.equal(openai, 0); assert.equal(sql("SELECT value FROM settings WHERE key='ai_config'")[0].value, cfg, "saved OpenAI settings unchanged");
});
test("every Cloudflare failure stops with a clear reason and never reaches OpenAI", async () => {
  openai = 0; for (const [a, code, reason, tries] of [[fail(401, 10000, "Authentication error"), "provider_auth", "free_token", 1], [fail(403, 5035, "Model requires Workers Paid plan"), "provider_model", "free_paid_only", 1], [fail(400, 5007, "No such model"), "provider_model", "free_model", 1], [fail(429, 3040, "Capacity temporarily exceeded"), "rate_limited", "free_busy", 2], [fail(400, 3030, "Input was flagged"), "refused", "safety", 1], [fail(500, 1, "Internal"), "upstream_error", "free_down", 1]]) {
    next = [a, a]; seen = []; const r = await ask(); next = []; assert.equal(r.body.code, code); assert.equal(r.body.reason, reason); assert.equal(seen.length, tries, reason); assert.equal(last().reason, reason);
  } assert.equal(openai, 0);
});
test("units: refusals count as 0; an unknown result counts as the most it could have used", async () => {
  next = [fail(400, 5004, "bad")]; await ask(); assert.equal(last().neurons, 0); next = [fail(500, 1, "x")]; await ask(); assert.ok(last().neurons > 200);
});
test("large reference pictures are refused before sending", async () => { const big = Buffer.from(PNG, "base64"); big.writeUInt32BE(2000, 16); seen = []; const r = await draw({ references: ["data:image/png;base64," + big.toString("base64")] }); assert.equal(r.body.code, "image_rejected"); assert.equal(seen.length, 0); });
test("the daily limit holds, even with many requests at once, and nothing falls back to OpenAI", async () => {
  sql("DELETE FROM ai_log WHERE provider='cloudflare'"); sql("INSERT INTO ai_log(ts,user_id,kind,provider,model,ok,ms,neurons) VALUES(?,'u2','text','cloudflare','m',1,1,8900)", Date.now()); openai = 0; seen = [];
  next = Array.from({ length: 6 }, () => ({ ...text(225), delay: 80 })); const rs = await Promise.all(Array.from({ length: 6 }, () => ask({}, "admin"))); next = [];
  const ok = rs.filter((r) => r.status === 200).length; assert.ok(ok >= 1 && ok < 6); assert.equal(seen.length, ok, "stopped requests are never sent"); assert.ok(rs.some((r) => r.body.reason === "free_exhausted" && /Nothing was charged/.test(r.body.message)));
  assert.ok((await state()).allowance.used <= 9500); assert.equal(openai, 0);
  sql("UPDATE ai_log SET neurons=9400 WHERE neurons=8900"); const st = (await req("GET", "/api/status")).body.ai; assert.equal(st.text.ready, false); assert.match(st.text.reason, /5:30 am/);
});
test("yesterday's use doesn't count today (resets at 00:00 UTC)", async () => { sql("UPDATE ai_log SET ts=ts-86400000 WHERE provider='cloudflare'"); assert.equal((await state()).allowance.used, 0); assert.equal((await ask()).status, 200); });
test("when Cloudflare says the allowance is used up, the studio stops for the day; a test can re-check", async () => {
  for (const code of [4006, 3036]) { next = [fail(429, code, "you have used up your daily free allocation of 10,000 neurons")]; assert.equal((await ask()).body.reason, "free_exhausted"); seen = []; assert.equal((await ask()).body.reason, "free_exhausted"); assert.equal((await draw()).body.reason, "free_exhausted"); assert.equal(seen.length, 0); assert.equal((await state()).allowance.stoppedByCloudflare, true); assert.equal((await req("POST", "/api/admin/free/test", { kind: "text" })).body.ok, true); assert.equal((await ask()).status, 200); }
  assert.equal(openai, 0);
});
test("switching back uses OpenAI again with the same settings; the report shows both, with free calls at $0", async () => {
  await req("PUT", "/api/admin/free/mode", { mode: "standard" }); openai = 0; seen = []; const r = await ask(); assert.equal(r.body.model, "gpt-6.2-sol"); assert.equal(openai, 1); assert.equal(seen.length, 0);
  const d = (await req("GET", "/api/admin/usage/details?from=0")).body; assert.equal(d.model.find((m) => m.label.startsWith("@cf/google")).cost, 0); assert.ok(!d.prices.models.some((m) => m.model.startsWith("@cf/"))); assert.equal((await req("PUT", "/api/admin/free", { account: "", token: "" })).body.connected, false);
});
test("the scripts on every admin and sign-in page are valid", async () => {
  const P = await import("../server/pages.js"), vm = await import("node:vm");
  for (const html of [P.admin({}), P.account({}), P.login(), P.setup()]) for (const m of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) new vm.Script(m[1]);
});
