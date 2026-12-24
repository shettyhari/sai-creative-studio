/* EBG AI Creative Studio — company server.
   Start with:  node server/index.js      (needs Node.js 22.13 or newer; nothing else to install)
   Settings come from environment variables (see .env.example). */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { openDatabase } from "./db.js";
import * as A from "./auth.js";
import { createAiService } from "./ai/service.js";
import { AiError } from "./ai/providers.js";
import * as pages from "./pages.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
loadEnvFile(path.join(ROOT, ".env"));
const PORT = Number(process.env.PORT || 8080);
const HOST = process.env.HOST || "0.0.0.0";
const DATA = path.resolve(ROOT, process.env.DATA_DIR || "data");
const TRUST_PROXY = process.env.TRUST_PROXY === "1";
const ALLOWED_DOMAINS = (process.env.ALLOWED_EMAIL_DOMAINS || "").split(",").map((s) => s.trim().toLowerCase().replace(/^@/, "")).filter(Boolean);
const APP_FILE = path.join(ROOT, "public", "app.html");

const db = openDatabase(path.join(DATA, "studio.db"));
const master = A.loadMasterKey(DATA);
const ai = createAiService(db, master);
let setupCode = null;
function refreshSetupCode() {
  const n = db.one("SELECT COUNT(*) n FROM users").n;
  if (n > 0) { setupCode = null; try { fs.unlinkSync(path.join(DATA, "setup-code.txt")); } catch (_) {} return; }
  setupCode = crypto.randomBytes(4).toString("hex").toUpperCase();
  fs.writeFileSync(path.join(DATA, "setup-code.txt"), setupCode + "\n", { mode: 0o600 });
  console.log(`\n  First-time setup: open the studio in a browser and enter this setup code: ${setupCode}\n  (also saved in ${path.join(DATA, "setup-code.txt")})\n`);
}
refreshSetupCode();

/* ---------------- helpers ---------------- */
function loadEnvFile(f) {
  try {
    for (const line of fs.readFileSync(f, "utf8").split(/\r?\n/)) {
      const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
      if (m && !line.trim().startsWith("#") && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, "$2");
    }
  } catch (_) {}
}
const SECURITY_HEADERS = {
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "same-origin",
  "permissions-policy": "camera=(), microphone=(), geolocation=()",
};
const CSP = "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' data: blob: https://fonts.gstatic.com; img-src 'self' data: blob:; connect-src 'self' data: blob: https://fonts.googleapis.com https://fonts.gstatic.com; frame-ancestors 'none'; base-uri 'self'; form-action 'self'";
function send(res, status, body, headers = {}) {
  const isBuf = Buffer.isBuffer(body);
  const payload = isBuf || typeof body === "string" ? body : JSON.stringify(body);
  res.writeHead(status, { ...SECURITY_HEADERS, "cache-control": "no-store", "content-type": isBuf || typeof body === "string" ? "text/html; charset=utf-8" : "application/json; charset=utf-8", ...headers });
  res.end(payload);
}
const html = (res, page, status = 200, headers = {}) => send(res, status, page, { "content-security-policy": CSP, ...headers });
const redirect = (res, to, headers = {}) => { res.writeHead(302, { location: to, ...SECURITY_HEADERS, ...headers }); res.end(); };
class HttpError extends Error { constructor(status, code, message) { super(message); this.status = status; this.code = code; } }
async function readJSON(req, limit) {
  const chunks = []; let n = 0;
  for await (const c of req) { n += c.length; if (n > limit) throw new HttpError(413, "too_large", "That upload is too large."); chunks.push(c); }
  if (!n) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch (_) { throw new HttpError(400, "bad_json", "The request wasn't valid JSON."); }
}
const isSecure = (req) => process.env.COOKIE_SECURE === "1" || (TRUST_PROXY && String(req.headers["x-forwarded-proto"] || "").startsWith("https"));
const clientIp = (req) => (TRUST_PROXY && String(req.headers["x-forwarded-for"] || "").split(",")[0].trim()) || req.socket.remoteAddress || "?";
function sameOrigin(req) {
  if (req.headers["x-studio"] !== "1") return false; /* custom header: browsers can't add it cross-site without CORS, which this server never allows */
  const origin = req.headers.origin;
  if (!origin) return true;
  try { return new URL(origin).host === req.headers.host; } catch (_) { return false; }
}
const publicUser = (u) => ({ id: u.id, email: u.email, name: u.name, role: u.role, mustChange: !!u.must_change });
const normEmail = (e) => String(e || "").trim().toLowerCase();
function emailProblem(email) {
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) return "Enter a valid email address.";
  if (ALLOWED_DOMAINS.length && !ALLOWED_DOMAINS.includes(email.split("@")[1])) return `Only ${ALLOWED_DOMAINS.map((d) => "@" + d).join(", ")} addresses can be added.`;
  return null;
}

/* ---------------- shared records ---------------- */
const STORES = { brands: "brands", assets: "assets", runs: "runs" };
function recordOut(row) {
  const d = JSON.parse(row.data);
  d._rev = row.rev;
  if (row.store === "runs") { d._by = row.created_by_name || null; d._byId = row.created_by; }
  return d;
}
function putRecord(user, store, id, data, rev) {
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new HttpError(400, "bad_request", "Nothing to save.");
  const { _rev, _by, _byId, ...clean } = data;
  if (store !== "runs") clean.id = id;
  const json = JSON.stringify(clean);
  const brandId = store === "assets" ? String(clean.brandId || "") : store === "runs" ? String(clean.brandId || "") : null;
  const category = store === "assets" ? String(clean.category || "") : null;
  const now = Date.now();
  return db.tx(() => {
    const cur = db.one("SELECT rev, created_by FROM records WHERE store=? AND id=?", store, id);
    if (cur) {
      if (rev != null && Number(rev) !== cur.rev) throw new HttpError(409, "conflict", store === "brands" ? "Someone else changed this brand kit after you opened it. Reload the page to see their changes, then make yours again." : "Someone else changed this item after you opened it. Reload the page and try again.");
      db.run("UPDATE records SET data=?, brand_id=?, category=?, rev=rev+1, updated_by=?, updated_at=? WHERE store=? AND id=?", json, brandId, category, user.id, now, store, id);
      return cur.rev + 1;
    }
    db.run("INSERT INTO records(store,id,brand_id,category,data,rev,created_by,created_at,updated_by,updated_at) VALUES(?,?,?,?,?,1,?,?,?,?)", store, id, brandId, category, json, user.id, now, user.id, now);
    return 1;
  });
}

/* ---------------- request handling ---------------- */
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  const p = url.pathname;
  try {
    if (p === "/healthz") return send(res, 200, { ok: true });
    if (p === "/favicon.ico") { res.writeHead(204); return res.end(); }
    if (/^\/vendor\/[\w.-]+\.js$/.test(p)) {
      const f = path.join(ROOT, "public", p);
      if (fs.existsSync(f)) { res.writeHead(200, { ...SECURITY_HEADERS, "content-type": "text/javascript; charset=utf-8", "cache-control": "public, max-age=86400" }); return res.end(fs.readFileSync(f)); }
    }

    /* ---- first-time setup ---- */
    if (setupCode) {
      if (p === "/setup" && req.method === "GET") return html(res, pages.setup());
      if (p === "/api/auth/setup" && req.method === "POST") {
        if (!sameOrigin(req)) throw new HttpError(403, "forbidden", "Request blocked.");
        const b = await readJSON(req, 1e5);
        if (A.tooManyAttempts("setup:" + clientIp(req))) throw new HttpError(429, "rate_limited", "Too many attempts. Wait 15 minutes.");
        if (String(b.code || "").trim().toUpperCase() !== setupCode) { A.noteFailure("setup:" + clientIp(req)); throw new HttpError(400, "bad_code", "That setup code is wrong. It is shown in the server window and in data/setup-code.txt."); }
        const email = normEmail(b.email), name = String(b.name || "").trim().slice(0, 80);
        const problem = emailProblem(email) || (!name && "Enter your name.") || A.passwordProblem(b.password);
        if (problem) throw new HttpError(400, "invalid", problem);
        const id = A.newId("u_");
        db.run("INSERT INTO users(id,email,name,role,pass_hash,created_at) VALUES(?,?,?,?,?,?)", id, email, name, "admin", A.hashPassword(b.password), Date.now());
        db.audit(id, "setup.admin_created", email);
        refreshSetupCode();
        const token = A.createSession(db, id);
        return send(res, 200, { ok: true }, { "set-cookie": A.sessionCookie(token, isSecure(req)) });
      }
      if (!p.startsWith("/api/")) return redirect(res, "/setup");
      throw new HttpError(503, "setup_required", "The studio hasn't been set up yet.");
    }
    if (p === "/setup") return redirect(res, "/");

    /* ---- sign in / out ---- */
    if (p === "/login" && req.method === "GET") return html(res, pages.login());
    if (p === "/api/auth/login" && req.method === "POST") {
      if (!sameOrigin(req)) throw new HttpError(403, "forbidden", "Request blocked.");
      const b = await readJSON(req, 1e5);
      const email = normEmail(b.email), ip = clientIp(req);
      if (A.tooManyAttempts("ip:" + ip, 40) || A.tooManyAttempts("em:" + email, 8)) throw new HttpError(429, "rate_limited", "Too many sign-in attempts. Wait 15 minutes and try again.");
      const u = db.one("SELECT * FROM users WHERE email=?", email);
      if (!u || u.disabled || !A.verifyPassword(String(b.password || ""), u.pass_hash)) {
        A.noteFailure("ip:" + ip); A.noteFailure("em:" + email);
        throw new HttpError(401, "bad_login", "That email and password don't match an active account.");
      }
      A.clearFailures("em:" + email);
      db.run("UPDATE users SET last_login=? WHERE id=?", Date.now(), u.id);
      db.audit(u.id, "auth.login", ip);
      const token = A.createSession(db, u.id);
      return send(res, 200, { ok: true, mustChange: !!u.must_change }, { "set-cookie": A.sessionCookie(token, isSecure(req)) });
    }

    const token = A.readCookie(req, A.SESSION_COOKIE);
    const user = A.sessionUser(db, token);
    if (!user) {
      if (p.startsWith("/api/")) throw new HttpError(401, "session_expired", "Your sign-in has expired. Sign in again.");
      return redirect(res, "/login" + (p !== "/" ? "?next=" + encodeURIComponent(p) : ""));
    }
    const mutating = req.method !== "GET" && req.method !== "HEAD";
    if (mutating && p.startsWith("/api/") && !sameOrigin(req)) throw new HttpError(403, "forbidden", "Request blocked.");

    if (p === "/api/auth/logout" && req.method === "POST") { A.endSession(db, token); return send(res, 200, { ok: true }, { "set-cookie": A.sessionCookie("", isSecure(req), 0) }); }
    if (p === "/account" && req.method === "GET") return html(res, pages.account(publicUser(user)));
    if (p === "/api/auth/password" && req.method === "POST") {
      const b = await readJSON(req, 1e5);
      if (!A.verifyPassword(String(b.current || ""), user.pass_hash)) throw new HttpError(400, "bad_password", "Your current password is wrong.");
      const problem = A.passwordProblem(b.next); if (problem) throw new HttpError(400, "invalid", problem);
      if (b.next === b.current) throw new HttpError(400, "invalid", "Choose a new password that's different from the current one.");
      db.run("UPDATE users SET pass_hash=?, must_change=0 WHERE id=?", A.hashPassword(b.next), user.id);
      A.endAllSessions(db, user.id);
      const t2 = A.createSession(db, user.id);
      db.audit(user.id, "auth.password_changed");
      return send(res, 200, { ok: true }, { "set-cookie": A.sessionCookie(t2, isSecure(req)) });
    }
    if (user.must_change) {
      if (!p.startsWith("/api/")) return redirect(res, "/account?first=1");
      if (p !== "/api/me") throw new HttpError(403, "password_change_required", "Set your own password first (you're using a temporary one).");
    }

    /* ---- the app ---- */
    if (p === "/" && req.method === "GET") {
      if (!fs.existsSync(APP_FILE)) return html(res, pages.message("The app hasn't been built yet", "Run <code>npm run build</code> on the server, then reload."), 503);
      return html(res, fs.readFileSync(APP_FILE));
    }
    /* development lab: a separately built version of the app for validation (the working app at "/" is untouched) */
    if (p === "/lab" && req.method === "GET") {
      const lab = path.join(ROOT, "public", "app-lab.html");
      if (!fs.existsSync(lab)) return html(res, pages.message("No lab build is installed", "The validation build isn't on this computer."), 404);
      return html(res, fs.readFileSync(lab));
    }
    if (p === "/api/me" && req.method === "GET") return send(res, 200, { user: publicUser(user) });
    if (p === "/api/status" && req.method === "GET") return send(res, 200, { ai: ai.status(), storage: "server" });

    /* ---- per-person values ---- */
    let m = /^\/api\/me\/kv\/([\w:.-]{1,80})$/.exec(p);
    if (m) {
      const key = m[1];
      if (req.method === "GET") { const r = db.one("SELECT value FROM user_kv WHERE user_id=? AND key=?", user.id, key); return send(res, 200, { value: r ? JSON.parse(r.value) : null }); }
      if (req.method === "PUT") { const b = await readJSON(req, 40e6); db.run("INSERT INTO user_kv(user_id,key,value,updated_at) VALUES(?,?,?,?) ON CONFLICT(user_id,key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at", user.id, key, JSON.stringify(b.value === undefined ? null : b.value), Date.now()); return send(res, 200, { ok: true }); }
      if (req.method === "DELETE") { db.run("DELETE FROM user_kv WHERE user_id=? AND key=?", user.id, key); return send(res, 200, { ok: true }); }
    }

    /* ---- shared records: brand kits, assets, creative history ---- */
    m = /^\/api\/store\/(brands|assets|runs)(?:\/([\w.:-]{1,120}))?$/.exec(p);
    if (m) {
      const store = STORES[m[1]], id = m[2];
      if (!id && req.method === "GET") {
        if (store === "runs") {
          const limit = Math.min(200, Math.max(1, Number(url.searchParams.get("limit")) || 50));
          const rows = db.all("SELECT id FROM records WHERE store='runs' ORDER BY created_at DESC LIMIT ?", limit);
          return send(res, 200, { ids: rows.map((r) => r.id) });
        }
        const index = url.searchParams.get("index"), value = url.searchParams.get("value");
        const sel = "SELECT r.*, u.name AS created_by_name FROM records r LEFT JOIN users u ON u.id=r.created_by WHERE r.store=?";
        const rows = index === "brandId" ? db.all(sel + " AND r.brand_id=? ORDER BY r.created_at", store, value)
          : index === "category" ? db.all(sel + " AND r.category=? ORDER BY r.created_at", store, value)
          : db.all(sel + " ORDER BY r.created_at", store);
        return send(res, 200, { items: rows.map(recordOut) });
      }
      if (id && req.method === "GET") {
        const row = db.one("SELECT r.*, u.name AS created_by_name FROM records r LEFT JOIN users u ON u.id=r.created_by WHERE r.store=? AND r.id=?", store, id);
        return send(res, 200, { item: row ? recordOut(row) : null });
      }
      if (id && req.method === "PUT") {
        const b = await readJSON(req, store === "assets" ? 40e6 : 30e6);
        const rev = putRecord(user, store, id, b.data, b.rev);
        if (store === "runs") { try { ai.noteRun(user.id, id, b.data); } catch (e) { console.error("Usage index:", e.message); } } /* never blocks saving a creative */
        if (store !== "runs") db.audit(user.id, `${store}.save`, id);
        return send(res, 200, { ok: true, rev });
      }
      if (id && req.method === "DELETE") {
        const row = db.one("SELECT created_by FROM records WHERE store=? AND id=?", store, id);
        if (row && store === "runs" && row.created_by !== user.id && user.role !== "admin") throw new HttpError(403, "forbidden", "Only the person who created this creative (or an admin) can delete it from the shared history.");
        db.run("DELETE FROM records WHERE store=? AND id=?", store, id);
        if (store === "brands") db.run("DELETE FROM records WHERE store='assets' AND brand_id=?", id);
        if (store === "runs") ai.forgetRun(id);
        db.audit(user.id, `${store}.delete`, id);
        return send(res, 200, { ok: true });
      }
    }

    /* ---- AI ---- */
    if ((p === "/api/ai/text" || p === "/api/ai/image") && req.method === "POST") {
      const b = await readJSON(req, 45e6);
      const ctl = new AbortController();
      res.on("close", () => { if (!res.writableEnded) ctl.abort(); });
      let from = null; try { const ref = new URL(req.headers.referer || ""); from = ref.pathname.startsWith("/lab") ? "lab" : ref.pathname === "/" ? "main" : null; } catch (_) {}
      const out = p.endsWith("text") ? await ai.text(user, b, ctl.signal, from) : await ai.image(user, b, ctl.signal, from);
      return send(res, 200, out);
    }

    /* ---- admin ---- */
    if (p === "/admin" || p.startsWith("/api/admin/")) {
      if (user.role !== "admin") { if (p === "/admin") return html(res, pages.message("Admins only", "Ask a studio admin if you need access to these settings."), 403); throw new HttpError(403, "forbidden", "Admins only."); }
      if (p === "/admin" && req.method === "GET") return html(res, pages.admin(publicUser(user)));
      if (p === "/api/admin/users" && req.method === "GET") return send(res, 200, { users: db.all("SELECT id,email,name,role,disabled,must_change,created_at,last_login FROM users ORDER BY created_at"), allowedDomains: ALLOWED_DOMAINS });
      if (p === "/api/admin/users" && req.method === "POST") {
        const b = await readJSON(req, 1e5);
        const email = normEmail(b.email), name = String(b.name || "").trim().slice(0, 80), role = b.role === "admin" ? "admin" : "member";
        const problem = emailProblem(email) || (!name && "Enter the person's name."); if (problem) throw new HttpError(400, "invalid", problem);
        if (db.one("SELECT id FROM users WHERE email=?", email)) throw new HttpError(409, "exists", "Someone with that email already has an account.");
        const temp = A.randomPassword(), id = A.newId("u_");
        db.run("INSERT INTO users(id,email,name,role,pass_hash,must_change,created_at) VALUES(?,?,?,?,?,1,?)", id, email, name, role, A.hashPassword(temp), Date.now());
        db.audit(user.id, "admin.user_created", email);
        return send(res, 200, { ok: true, tempPassword: temp });
      }
      m = /^\/api\/admin\/users\/([\w-]+)$/.exec(p);
      if (m && req.method === "PATCH") {
        const target = db.one("SELECT * FROM users WHERE id=?", m[1]); if (!target) throw new HttpError(404, "not_found", "No such user.");
        const b = await readJSON(req, 1e5); const out = { ok: true };
        const admins = db.one("SELECT COUNT(*) n FROM users WHERE role='admin' AND disabled=0").n;
        const removingAdmin = target.role === "admin" && !target.disabled && ((b.role && b.role !== "admin") || b.disabled === true);
        if (removingAdmin && admins <= 1) throw new HttpError(400, "last_admin", "You can't remove the last active admin.");
        if (b.role === "admin" || b.role === "member") db.run("UPDATE users SET role=? WHERE id=?", b.role, target.id);
        if (typeof b.disabled === "boolean") { db.run("UPDATE users SET disabled=? WHERE id=?", b.disabled ? 1 : 0, target.id); if (b.disabled) A.endAllSessions(db, target.id); }
        if (b.resetPassword) { out.tempPassword = A.randomPassword(); db.run("UPDATE users SET pass_hash=?, must_change=1 WHERE id=?", A.hashPassword(out.tempPassword), target.id); A.endAllSessions(db, target.id); }
        db.audit(user.id, "admin.user_changed", target.email);
        return send(res, 200, out);
      }
      if (p === "/api/admin/ai" && req.method === "GET") return send(res, 200, ai.adminView());
      if (p === "/api/admin/ai" && req.method === "PUT") { const b = await readJSON(req, 1e5); ai.saveConfig(b); db.audit(user.id, "admin.ai_config"); return send(res, 200, ai.adminView()); }
      m = /^\/api\/admin\/ai\/key\/(\w+)$/.exec(p);
      if (m && req.method === "PUT") { const b = await readJSON(req, 1e5); ai.saveKey(m[1], b.key); db.audit(user.id, b.key ? "admin.ai_key_set" : "admin.ai_key_removed", m[1]); return send(res, 200, ai.adminView()); }
      if (p === "/api/admin/ai/models" && req.method === "GET") return send(res, 200, { models: await ai.listModels(url.searchParams.get("provider") || "gemini") });
      if (p === "/api/admin/ai/auto" && req.method === "POST") { const b = await readJSON(req, 1e4); const out = await ai.autoChoose(user, b.provider || "gemini"); db.audit(user.id, "admin.ai_auto_models", JSON.stringify(out.chosen)); return send(res, 200, out); }
      if (p === "/api/admin/ai/test" && req.method === "POST") { const b = await readJSON(req, 1e4); return send(res, 200, await ai.testConnection(user, b.kind === "image" ? "image" : "text")); }
      if (p === "/api/admin/audit" && req.method === "GET") return send(res, 200, { items: db.all("SELECT a.ts, a.action, a.target, u.email FROM audit a LEFT JOIN users u ON u.id=a.user_id ORDER BY a.id DESC LIMIT 200") });
      if (p === "/api/admin/usage" && req.method === "GET") return send(res, 200, ai.usageReport());
      if (p === "/api/admin/free" && req.method === "GET") return send(res, 200, ai.freeView());
      if (p === "/api/admin/free" && req.method === "PUT") { const b = await readJSON(req, 1e4); ai.saveFree(b.account, b.token); db.audit(user.id, b.token ? "admin.free_ai_connected" : "admin.free_ai_removed"); return send(res, 200, ai.freeView()); }
      if (p === "/api/admin/free/mode" && req.method === "PUT") { const b = await readJSON(req, 1e4); ai.setMode(b.mode); db.audit(user.id, "admin.ai_mode", b.mode); return send(res, 200, ai.freeView()); }
      if (p === "/api/admin/free/test" && req.method === "POST") { const b = await readJSON(req, 1e4); return send(res, 200, await ai.testFree(user, b.kind === "image" ? "image" : "text")); }
      if (p === "/api/admin/usage/details" && req.method === "GET") return send(res, 200, ai.usageDetails(Math.max(0, Number(url.searchParams.get("from")) || 0), Number(url.searchParams.get("to")) || Date.now()));
      if (p === "/api/admin/prices" && req.method === "PUT") { const b = await readJSON(req, 1e5); ai.savePrices(b.prices); db.audit(user.id, "admin.ai_prices"); return send(res, 200, { ok: true }); }
      if (p === "/api/admin/backups" && req.method === "GET") return send(res, 200, { dir: BACKUP_DIR, keep: BACKUP_KEEP, items: listBackups() });
      if (p === "/api/admin/backups" && req.method === "POST") { const f = runBackup("manual"); db.audit(user.id, "admin.backup_now"); return send(res, 200, { ok: true, file: path.basename(f) }); }
      if (p === "/api/admin/backup" && req.method === "GET") {
        const tmp = path.join(DATA, `backup-${Date.now()}.db`);
        db.raw.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
        const buf = fs.readFileSync(tmp); fs.unlinkSync(tmp);
        db.audit(user.id, "admin.backup");
        res.writeHead(200, { ...SECURITY_HEADERS, "content-type": "application/octet-stream", "content-disposition": `attachment; filename="ebg-studio-backup-${new Date().toISOString().slice(0, 10)}.db"`, "cache-control": "no-store" });
        return res.end(buf);
      }
    }
    throw new HttpError(404, "not_found", "Not found.");
  } catch (e) {
    if (res.headersSent) { try { res.end(); } catch (_) {} return; }
    if (e instanceof HttpError) return send(res, e.status, { code: e.code, message: e.message });
    if (e instanceof AiError) {
      const status = { unsupported_param: 400, not_configured: 503, daily_limit: 429, rate_limited: 429, cancelled: 499, bad_request: 400, image_rejected: 400, prompt_too_large: 413, refused: 422, provider_auth: 502, provider_model: 502, quota_exceeded: 502 }[e.code] || 502;
      return send(res, status, { code: e.code, message: e.message, ...(e.reason ? { reason: e.reason } : {}), ...(e.providerCode ? { providerCode: e.providerCode } : {}), ...(e.requestId ? { requestId: e.requestId } : {}), ...(e.detail ? { detail: String(e.detail).slice(0, 500) } : {}), ...(e.categories ? { categories: e.categories } : {}), ...(e.retryAfterMs ? { retryAfterMs: e.retryAfterMs } : {}) });
    }
    console.error(new Date().toISOString(), req.method, p, e);
    return send(res, 500, { code: "server_error", message: "Something went wrong on the server. Try again." });
  }
});
server.requestTimeout = 0; /* image generation can take a few minutes */
server.headersTimeout = 60e3;
/* ---- automatic backups: a consistent copy of the database every day, the last BACKUP_KEEP kept ---- */
const BACKUP_DIR = path.resolve(process.env.BACKUP_DIR || path.join(DATA, "backups"));
const BACKUP_KEEP = Math.max(1, Number(process.env.BACKUP_KEEP || 14));
function listBackups() {
  try { return fs.readdirSync(BACKUP_DIR).filter((f) => /^studio-.*\.db$/.test(f)).map((f) => { const st = fs.statSync(path.join(BACKUP_DIR, f)); return { file: f, bytes: st.size, at: st.mtimeMs }; }).sort((a, b) => b.at - a.at); } catch (_) { return []; }
}
function runBackup(tag = "daily") {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:T]/g, "-").slice(0, 16);
  const file = path.join(BACKUP_DIR, `studio-${stamp}-${tag}.db`);
  db.raw.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
  const old = listBackups().filter((b) => /-daily\.db$/.test(b.file)).slice(BACKUP_KEEP);
  for (const b of old) { try { fs.unlinkSync(path.join(BACKUP_DIR, b.file)); } catch (_) {} }
  return file;
}
if (process.env.BACKUP_DISABLED !== "1") {
  const tick = () => { try { const today = new Date().toISOString().slice(0, 10); if (!listBackups().some((b) => b.file.startsWith("studio-" + today) && /-daily\.db$/.test(b.file))) { const f = runBackup("daily"); console.log("Backup written:", f); } } catch (e) { console.error("Automatic backup failed:", e.message); } };
  setTimeout(tick, 30e3).unref(); setInterval(tick, 60 * 60e3).unref();
}

server.listen(PORT, HOST, () => {
  console.log(`EBG AI Creative Studio running on http://localhost:${PORT}`);
  ai.startupCheck((text) => { try { fs.writeFileSync(path.join(DATA, "ai-check.txt"), text); } catch (_) {} console.log("\n" + text); }).catch((e) => console.error("AI startup check failed:", e.message));
});
const stop = () => { server.close(); db.close(); process.exit(0); };
process.on("SIGINT", stop); process.on("SIGTERM", stop);
