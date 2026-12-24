/* Server tests: accounts, security, shared data, and every AI provider adapter (against test-only stand-ins). */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { startFake } from "./fake-providers.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
let srv, fake, base, dataDir;
const PORT = 8200 + Math.floor(Math.random() * 500);

class Client {
  constructor() { this.cookie = ""; }
  async req(method, url, body, headers = {}) {
    const r = await fetch(base + url, { method, redirect: "manual", headers: { "content-type": "application/json", "x-studio": "1", ...(this.cookie ? { cookie: this.cookie } : {}), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    const sc = r.headers.get("set-cookie"); if (sc) this.cookie = sc.split(";")[0];
    let j = null; const t = await r.text(); try { j = JSON.parse(t); } catch (_) { j = t; }
    return { status: r.status, body: j, headers: r.headers };
  }
}
const admin = new Client(), member = new Client();
let await_png;

before(async () => {
  fake = await startFake(0);
  await_png = (w, h) => import("./fake-providers.js").then((m) => m.makePNG(w, h).toString("base64"));
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "ebg-test-"));
  const fb = `http://127.0.0.1:${fake.port}`;
  srv = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "server/index.js"], { cwd: ROOT, env: { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, ALLOWED_EMAIL_DOMAINS: "theebg.com", ANTHROPIC_BASE_URL: fb, OPENAI_BASE_URL: fb, GEMINI_BASE_URL: fb, ANTHROPIC_API_KEY: "", OPENAI_API_KEY: "", GEMINI_API_KEY: "", AI_TEXT_PROVIDER: "", AI_IMAGE_PROVIDER: "" }, stdio: ["ignore", "pipe", "pipe"] });
  base = `http://127.0.0.1:${PORT}`;
  for (let i = 0; i < 50; i++) { try { if ((await fetch(base + "/healthz")).ok) break; } catch (_) {} await new Promise((r) => setTimeout(r, 100)); }
});
after(() => { srv.kill(); fake.server.close(); });

test("first-time setup needs the setup code and creates an admin", async () => {
  const c = new Client();
  assert.equal((await c.req("GET", "/")).status, 302);
  assert.equal((await c.req("GET", "/api/me")).status, 503);
  assert.equal((await c.req("POST", "/api/auth/setup", { code: "WRONG", name: "A", email: "a@theebg.com", password: "long-enough-1" })).status, 400);
  const code = fs.readFileSync(path.join(dataDir, "setup-code.txt"), "utf8").trim();
  assert.equal((await c.req("POST", "/api/auth/setup", { code, name: "Asha", email: "asha@gmail.com", password: "long-enough-1" })).status, 400, "domain restriction applies");
  assert.equal((await c.req("POST", "/api/auth/setup", { code, name: "Asha", email: "asha@theebg.com", password: "short" })).status, 400);
  const ok = await admin.req("POST", "/api/auth/setup", { code, name: "Asha Admin", email: "Asha@theebg.com", password: "long-enough-1" });
  assert.equal(ok.status, 200);
  assert.match(ok.headers.get("set-cookie"), /HttpOnly; SameSite=Lax/);
  assert.equal((await admin.req("GET", "/api/me")).body.user.role, "admin");
  assert.ok(!fs.existsSync(path.join(dataDir, "setup-code.txt")), "setup code removed after use");
  assert.equal((await new Client().req("POST", "/api/auth/setup", { code })).status, 401, "setup closed afterwards");
});

test("sign-in, security headers, request blocking and brute-force protection", async () => {
  const c = new Client();
  const page = await c.req("GET", "/login");
  assert.equal(page.status, 200);
  assert.match(page.headers.get("content-security-policy"), /frame-ancestors 'none'/);
  assert.equal(page.headers.get("x-frame-options"), "DENY");
  assert.equal((await c.req("POST", "/api/auth/login", { email: "asha@theebg.com", password: "long-enough-1" }, { "x-studio": "" })).status, 403, "missing anti-forgery header");
  assert.equal((await c.req("POST", "/api/auth/login", { email: "asha@theebg.com", password: "long-enough-1" }, { origin: "https://evil.example" })).status, 403, "foreign origin");
  assert.equal((await c.req("POST", "/api/auth/login", { email: "asha@theebg.com", password: "nope-nope-nope" })).status, 401);
  assert.equal((await c.req("POST", "/api/auth/login", { email: "asha@theebg.com", password: "long-enough-1" })).status, 200);
  assert.equal((await c.req("GET", "/api/me")).status, 200);
  assert.equal((await c.req("POST", "/api/auth/logout")).status, 200);
  assert.equal((await c.req("GET", "/api/me")).status, 401);
  const t = new Client(); let last;
  for (let i = 0; i < 9; i++) last = await t.req("POST", "/api/auth/login", { email: "ghost@theebg.com", password: "x".repeat(12) });
  assert.equal(last.status, 429);
});

test("admin adds a colleague; temporary password must be changed; members can't open admin", async () => {
  const add = await admin.req("POST", "/api/admin/users", { name: "Ravi Member", email: "ravi@theebg.com", role: "member" });
  assert.equal(add.status, 200); assert.ok(add.body.tempPassword.length >= 10);
  assert.equal((await admin.req("POST", "/api/admin/users", { name: "Out", email: "out@other.com" })).status, 400);
  assert.equal((await admin.req("POST", "/api/admin/users", { name: "Dup", email: "ravi@theebg.com" })).status, 409);
  assert.equal((await member.req("POST", "/api/auth/login", { email: "ravi@theebg.com", password: add.body.tempPassword })).body.mustChange, true);
  assert.equal((await member.req("GET", "/api/store/brands")).status, 403, "must set own password first");
  assert.equal((await member.req("GET", "/")).headers.get("location"), "/account?first=1");
  assert.equal((await member.req("POST", "/api/auth/password", { current: add.body.tempPassword, next: "ravi-own-password" })).status, 200);
  assert.equal((await member.req("GET", "/api/store/brands")).status, 200);
  assert.equal((await member.req("GET", "/api/admin/users")).status, 403);
  assert.equal((await member.req("GET", "/admin")).status, 403);
  const users = (await admin.req("GET", "/api/admin/users")).body.users;
  const asha = users.find((u) => u.email === "asha@theebg.com");
  assert.equal((await admin.req("PATCH", "/api/admin/users/" + asha.id, { role: "member" })).status, 400, "can't remove the last admin");
});

test("brand kits, assets and history are shared; personal canvas is private; conflicting edits are refused", async () => {
  const put = await admin.req("PUT", "/api/store/brands/b_carlton", { data: { id: "b_carlton", name: "Carlton Wellness Spa", primaryColor: "#0f766e" }, rev: null });
  assert.equal(put.body.rev, 1);
  const seen = (await member.req("GET", "/api/store/brands")).body.items;
  assert.equal(seen.length, 1); assert.equal(seen[0].name, "Carlton Wellness Spa"); assert.equal(seen[0]._rev, 1);
  assert.equal((await member.req("PUT", "/api/store/brands/b_carlton", { data: { ...seen[0], tagline: "Breathe" }, rev: 1 })).body.rev, 2);
  const stale = await admin.req("PUT", "/api/store/brands/b_carlton", { data: { id: "b_carlton", name: "Old" }, rev: 1 });
  assert.equal(stale.status, 409); assert.match(stale.body.message, /Someone else changed this brand kit/);
  assert.equal((await admin.req("GET", "/api/store/brands/b_carlton")).body.item.tagline, "Breathe", "colleague's change kept");
  await admin.req("PUT", "/api/store/assets/a1", { data: { id: "a1", brandId: "b_carlton", category: "logo", name: "logo.png", data: "data:image/png;base64,AAAA" } });
  assert.equal((await member.req("GET", "/api/store/assets?index=brandId&value=b_carlton")).body.items.length, 1);
  assert.equal((await member.req("GET", "/api/store/assets?index=category&value=logo")).body.items.length, 1);
  await admin.req("PUT", "/api/me/kv/doc", { value: { width: 1080, elements: [{ id: "x" }] } });
  assert.equal((await member.req("GET", "/api/me/kv/doc")).body.value, null, "canvas is personal");
  assert.equal((await admin.req("GET", "/api/me/kv/doc")).body.value.width, 1080);
  await admin.req("PUT", "/api/store/runs/r1", { data: { id: "r1", prompt: "Spa post", brandId: "b_carlton", results: [] } });
  await new Promise((r) => setTimeout(r, 5));
  await member.req("PUT", "/api/store/runs/r2", { data: { id: "r2", prompt: "Ravi's post", results: [] } });
  assert.deepEqual((await admin.req("GET", "/api/store/runs?limit=50")).body.ids, ["r2", "r1"], "shared history, newest first");
  assert.equal((await member.req("GET", "/api/store/runs/r1")).body.item._by, "Asha Admin");
  assert.equal((await member.req("DELETE", "/api/store/runs/r1")).status, 403, "can't delete someone else's creative");
  assert.equal((await admin.req("DELETE", "/api/store/runs/r2")).status, 200, "admins can");
  await admin.req("DELETE", "/api/store/brands/b_carlton");
  assert.equal((await member.req("GET", "/api/store/assets?index=brandId&value=b_carlton")).body.items.length, 0, "brand assets removed with the brand");
});

test("AI refuses honestly until a provider and key are configured", async () => {
  const st = (await member.req("GET", "/api/status")).body.ai;
  assert.equal(st.text.ready, false); assert.equal(st.image.ready, false);
  const r = await member.req("POST", "/api/ai/text", { input: "hello" });
  assert.equal(r.status, 503); assert.equal(r.body.code, "not_configured");
  await admin.req("PUT", "/api/admin/ai", { text: { provider: "anthropic" }, image: { provider: "openai" } });
  const r2 = await member.req("POST", "/api/ai/image", { prompt: "x" });
  assert.equal(r2.body.code, "not_configured"); assert.match(r2.body.message, /OpenAI Images API key hasn't been added/);
});

test("API keys are stored encrypted and never returned", async () => {
  assert.equal((await member.req("PUT", "/api/admin/ai/key/anthropic", { key: "sk-ant-test-0000000000001234" })).status, 403);
  assert.equal((await admin.req("PUT", "/api/admin/ai/key/anthropic", { key: "short" })).status, 400);
  const v = await admin.req("PUT", "/api/admin/ai/key/anthropic", { key: "sk-ant-test-0000000000001234" });
  assert.equal(v.body.keys.anthropic.set, true); assert.equal(v.body.keys.anthropic.hint, "…1234");
  assert.ok(!JSON.stringify(v.body).includes("sk-ant-test"));
  await admin.req("PUT", "/api/admin/ai/key/openai", { key: "sk-openai-test-000000000005678" });
  await admin.req("PUT", "/api/admin/ai/key/gemini", { key: "AIza-gemini-test-000000009999" });
  const dbf = new DatabaseSync(path.join(dataDir, "studio.db"), { readOnly: true });
  const rows = dbf.prepare("SELECT value FROM settings WHERE key LIKE 'key:%'").all();
  dbf.close();
  assert.equal(rows.length, 3);
  for (const r of rows) assert.ok(!r.value.includes("test-0000"), "no plain-text key in the database");
  assert.equal((await member.req("GET", "/api/status")).body.ai.text.ready, true);
});

test("Anthropic adapter: correct request shape, images and model tiers", async () => {
  fake.log.length = 0;
  const img = "data:image/png;base64," + (await await_png(20, 20));
  const r = await member.req("POST", "/api/ai/text", { input: "You are a strict senior creative director reviewing", images: [img], tier: "default" });
  assert.equal(r.status, 200); assert.equal(JSON.parse(r.body.text).verdict, "ship");
  const call = fake.log.find((x) => x.path === "/v1/messages");
  assert.equal(call.headers["x-api-key"], "sk-ant-test-0000000000001234");
  assert.equal(call.headers["anthropic-version"], "2023-06-01");
  assert.equal(call.body.model, "claude-sonnet-5-5");
  assert.equal(call.body.messages[0].content[0].type, "image");
  assert.equal(call.body.messages[0].content[0].source.media_type, "image/png");
  await member.req("POST", "/api/ai/text", { input: "hi", tier: "quick" });
  assert.equal(fake.log.at(-1).body.model, "claude-haiku-5-5");
  assert.equal((await member.req("POST", "/api/ai/text", { input: "x", images: ["data:text/html;base64,AAAA"] })).body.code, "image_rejected");
});

test("OpenAI and Gemini text adapters", async () => {
  await admin.req("PUT", "/api/admin/ai", { text: { provider: "openai", model: "gpt-5" }, image: { provider: "openai" } });
  fake.log.length = 0;
  const r = await member.req("POST", "/api/ai/text", { input: "hello", images: ["data:image/png;base64," + (await await_png(8, 8))] });
  assert.equal(r.status, 200); assert.equal(r.body.provider, "openai");
  const c = fake.log.find((x) => x.path === "/v1/chat/completions");
  assert.equal(c.headers.authorization, "Bearer sk-openai-test-000000000005678");
  assert.equal(c.body.messages[0].content[1].type, "image_url");
  assert.ok(c.body.max_completion_tokens > 0);
  await admin.req("PUT", "/api/admin/ai", { text: { provider: "gemini" }, image: { provider: "openai" } });
  const g = await member.req("POST", "/api/ai/text", { input: "hello" });
  assert.equal(g.status, 200); assert.equal(g.body.model, "gemini-flash-latest");
  const gc = fake.log.find((x) => x.path.includes(":generateContent"));
  assert.equal(gc.headers["x-goog-api-key"], "AIza-gemini-test-000000009999");
  await admin.req("PUT", "/api/admin/ai", { text: { provider: "anthropic" }, image: { provider: "openai" } });
});

test("OpenAI image adapter: size from layout shape, reference images use the edits endpoint", async () => {
  fake.log.length = 0;
  const r = await member.req("POST", "/api/ai/image", { prompt: "Spa stones", aspect: { w: 1024, h: 1536 } });
  assert.equal(r.status, 200); assert.match(r.body.data, /^data:image\/png;base64,/);
  const g = fake.log.find((x) => x.path === "/v1/images/generations");
  assert.equal(g.body.size, "1024x1536"); assert.equal(g.body.model, "gpt-image-1"); assert.equal(g.body.quality, "medium");
  const ref = "data:image/png;base64," + (await await_png(30, 30));
  const e = await member.req("POST", "/api/ai/image", { prompt: "Spa stones", aspect: { w: 1536, h: 1024 }, references: [ref] });
  assert.equal(e.status, 200); assert.equal(e.body.usedReferences, 1);
  const ed = fake.log.find((x) => x.path === "/v1/images/edits");
  assert.equal(ed.multipart.images, 1); assert.equal(ed.multipart.size, "1536x1024"); assert.equal(ed.multipart.prompt, "Spa stones");
});

test("Gemini image adapter maps the layout shape to an aspect ratio", async () => {
  await admin.req("PUT", "/api/admin/ai", { text: { provider: "anthropic" }, image: { provider: "gemini" } });
  fake.log.length = 0;
  const r = await member.req("POST", "/api/ai/image", { prompt: "Flour", aspect: { w: 1024, h: 1536 } });
  assert.equal(r.status, 200);
  assert.equal(fake.log[0].body.generationConfig.imageConfig.aspectRatio, "2:3");
  await admin.req("PUT", "/api/admin/ai", { text: { provider: "anthropic" }, image: { provider: "openai" } });
});

test("provider errors become clear messages; failures are logged", async () => {
  fake.setMode("401");
  const a = await member.req("POST", "/api/ai/text", { input: "x" });
  assert.equal(a.body.code, "provider_auth"); assert.match(a.body.message, /rejected the company API key/);
  fake.setMode("quota");
  const q = await member.req("POST", "/api/ai/image", { prompt: "x" });
  assert.equal(q.body.code, "quota_exceeded");
  fake.setMode("ok");
  const usage = (await admin.req("GET", "/api/admin/ai")).body.usage30d;
  assert.ok(usage.some((u) => u.failed > 0) && usage.some((u) => u.ok > 0));
});

test("admin connection test and daily image limit", async () => {
  const t = await admin.req("POST", "/api/admin/ai/test", { kind: "text" });
  assert.equal(t.body.ok, true);
  const ti = await admin.req("POST", "/api/admin/ai/test", { kind: "image" });
  assert.match(ti.body.image, /^data:image\/png/);
  await admin.req("PUT", "/api/admin/ai", { text: { provider: "anthropic" }, image: { provider: "openai" }, limits: { imagesPerUserPerDay: 3 } });
  let r; for (let i = 0; i < 3; i++) r = await member.req("POST", "/api/ai/image", { prompt: "x" });
  assert.equal(r.body.code, "daily_limit");
  await admin.req("PUT", "/api/admin/ai", { text: { provider: "anthropic" }, image: { provider: "openai" }, limits: { imagesPerUserPerDay: 60 } });
});

test("backup download and audit trail", async () => {
  const b = await fetch(base + "/api/admin/backup", { headers: { cookie: admin.cookie } });
  assert.equal(b.status, 200);
  const buf = Buffer.from(await b.arrayBuffer());
  assert.equal(buf.subarray(0, 15).toString(), "SQLite format 3");
  const a = (await admin.req("GET", "/api/admin/audit")).body.items.map((x) => x.action);
  for (const k of ["setup.admin_created", "admin.user_created", "brands.save", "admin.ai_key_set", "admin.backup"]) assert.ok(a.includes(k), k);
});

test("Gemini: quick requests use the admin's chosen model (no hidden old default)", async () => {
  await admin.req("PUT", "/api/admin/ai", { text: { provider: "gemini", model: "gemini-3.5-flash-lite", quickModel: "" }, image: { provider: "openai" } });
  fake.log.length = 0;
  const t = await admin.req("POST", "/api/admin/ai/test", { kind: "text" });
  assert.equal(t.body.ok, true, JSON.stringify(t.body));
  assert.equal(t.body.model, "gemini-3.5-flash-lite");
  assert.ok(fake.log.every((x) => !x.path.includes("gemini-2.5-flash:")), "old model never requested");
});

test("Gemini: retired model gives a clear message; per-minute limit waits and retries", async () => {
  await admin.req("PUT", "/api/admin/ai", { text: { provider: "gemini", model: "gemini-2.5-flash" }, image: { provider: "openai" } });
  const r = await member.req("POST", "/api/ai/text", { input: "hello" });
  assert.equal(r.body.code, "provider_model"); assert.match(r.body.message, /no longer available.*Find available models/s);
  await admin.req("PUT", "/api/admin/ai", { text: { provider: "gemini", model: "gemini-3.5-flash-lite" }, image: { provider: "openai" } });
  fake.setMode("gem429once");
  const t0 = Date.now();
  const ok = await member.req("POST", "/api/ai/text", { input: "hello" });
  assert.equal(ok.status, 200); assert.ok(Date.now() - t0 >= 1000, "waited for Google's retryDelay");
  fake.setMode("ok");
});

test("Gemini image: aspect ratio rejected -> request repeated without it; text model rejected clearly", async () => {
  await admin.req("PUT", "/api/admin/ai", { text: { provider: "gemini", model: "gemini-3.5-flash-lite" }, image: { provider: "gemini", model: "gemini-3.5-flash-lite" } });
  const bad = await member.req("POST", "/api/ai/image", { prompt: "Spa", aspect: { w: 1024, h: 1536 } });
  assert.equal(bad.body.code, "provider_model"); assert.match(bad.body.message, /can't create images/);
  await admin.req("PUT", "/api/admin/ai", { text: { provider: "gemini", model: "gemini-3.5-flash-lite" }, image: { provider: "gemini", model: "gemini-3.1-flash-image" } });
  fake.log.length = 0;
  const r = await member.req("POST", "/api/ai/image", { prompt: "Spa stones", aspect: { w: 1024, h: 1536 } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const calls = fake.log.filter((x) => x.path.includes("gemini-3.1-flash-image"));
  assert.equal(calls.length, 2); assert.ok(calls[0].body.generationConfig.imageConfig); assert.ok(!calls[1].body.generationConfig.imageConfig);
  assert.deepEqual(calls[1].body.generationConfig.responseModalities, ["TEXT", "IMAGE"]);
  assert.match(calls[1].body.contents[0].parts[0].text, /2:3 \(width:height\) frame/);
  fake.log.length = 0;
  await member.req("POST", "/api/ai/image", { prompt: "Again", aspect: { w: 1024, h: 1024 } });
  assert.equal(fake.log.filter((x) => x.path.includes("gemini-3.1-flash-image")).length, 1, "remembers the model doesn't take aspect ratio");
});

test("Find available models: lists the key's models and picks working ones with real calls", async () => {
  assert.equal((await member.req("POST", "/api/admin/ai/auto", {})).status, 403);
  const r = await admin.req("POST", "/api/admin/ai/auto", { provider: "gemini" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.listed, 8);
  assert.ok(!r.body.available.brain.some((m) => /image|embedding|imagen/.test(m)));
  assert.equal(r.body.chosen.brain, "gemini-3.5-flash-lite", "skips the retired and zero-quota models");
  assert.equal(r.body.chosen.image, "gemini-3.1-flash-image");
  assert.ok(r.body.tried.some((t) => t.model === "gemini-3.5-flash" && !t.ok));
  assert.match(r.body.imageSample, /^data:image\/png;base64,/);
  const cfg = (await admin.req("GET", "/api/admin/ai")).body.config;
  assert.equal(cfg.text.model, "gemini-3.5-flash-lite"); assert.equal(cfg.image.provider, "gemini"); assert.equal(cfg.image.model, "gemini-3.1-flash-image");
  assert.equal((await admin.req("POST", "/api/admin/ai/test", { kind: "text" })).body.ok, true);
  assert.match((await admin.req("POST", "/api/admin/ai/test", { kind: "image" })).body.image, /^data:image/);
});
