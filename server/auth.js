/* Sign-in, sessions and stored-secret encryption. Built only on node:crypto. */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const SESSION_DAYS = 14;
export const SESSION_COOKIE = "ebg_sid";

/* ---------- passwords (scrypt, per-password salt) ---------- */
export function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(pw, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString("base64")}$${key.toString("base64")}`;
}
export function verifyPassword(pw, stored) {
  try {
    const [alg, s, k] = String(stored).split("$");
    if (alg !== "scrypt") return false;
    const key = crypto.scryptSync(pw, Buffer.from(s, "base64"), 64, { N: 16384, r: 8, p: 1 });
    const want = Buffer.from(k, "base64");
    return want.length === key.length && crypto.timingSafeEqual(want, key);
  } catch (_) { return false; }
}
export function passwordProblem(pw) {
  if (typeof pw !== "string" || pw.length < 10) return "Use at least 10 characters.";
  if (pw.length > 200) return "That password is too long.";
  if (/^(.)\1+$/.test(pw)) return "That password is too easy to guess.";
  return null;
}
export const randomPassword = () => crypto.randomBytes(9).toString("base64url");
export const newId = (p = "") => p + crypto.randomBytes(9).toString("base64url");
const sha = (t) => crypto.createHash("sha256").update(t).digest("hex");

/* ---------- sessions: only a hash of the token is stored ---------- */
export function createSession(db, userId) {
  const token = crypto.randomBytes(32).toString("base64url");
  const now = Date.now();
  db.run("INSERT INTO sessions(token_hash,user_id,created_at,expires_at) VALUES(?,?,?,?)", sha(token), userId, now, now + SESSION_DAYS * 864e5);
  db.run("DELETE FROM sessions WHERE expires_at < ?", now);
  return token;
}
export function sessionUser(db, token) {
  if (!token) return null;
  const row = db.one(`SELECT u.*, s.expires_at, s.token_hash FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=?`, sha(token));
  if (!row || row.expires_at < Date.now() || row.disabled) return null;
  /* sliding expiry, refreshed at most once a day */
  if (row.expires_at - Date.now() < (SESSION_DAYS - 1) * 864e5) db.run("UPDATE sessions SET expires_at=? WHERE token_hash=?", Date.now() + SESSION_DAYS * 864e5, row.token_hash);
  return row;
}
export const endSession = (db, token) => token && db.run("DELETE FROM sessions WHERE token_hash=?", sha(token));
export const endAllSessions = (db, userId) => db.run("DELETE FROM sessions WHERE user_id=?", userId);

export function sessionCookie(token, secure, maxAgeDays = SESSION_DAYS) {
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.round(maxAgeDays * 86400)}${secure ? "; Secure" : ""}`;
}
export function readCookie(req, name) {
  const h = req.headers.cookie || "";
  for (const part of h.split(";")) { const i = part.indexOf("="); if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim()); }
  return null;
}

/* ---------- brute-force protection for sign-in ---------- */
const fails = new Map();
export function tooManyAttempts(key, max = 8) {
  const f = fails.get(key); if (!f) return false;
  if (Date.now() - f.t > 15 * 60e3) { fails.delete(key); return false; }
  return f.n >= max;
}
export function noteFailure(key) { const f = fails.get(key); if (!f || Date.now() - f.t > 15 * 60e3) fails.set(key, { n: 1, t: Date.now() }); else f.n++; }
export const clearFailures = (key) => fails.delete(key);

/* ---------- encryption for AI keys saved through the Admin page ---------- */
export function loadMasterKey(dataDir) {
  if (process.env.APP_SECRET) return crypto.createHash("sha256").update(process.env.APP_SECRET).digest();
  const f = path.join(dataDir, "secret.key");
  if (!fs.existsSync(f)) fs.writeFileSync(f, crypto.randomBytes(32).toString("base64"), { mode: 0o600 });
  return Buffer.from(fs.readFileSync(f, "utf8").trim(), "base64");
}
export function encrypt(master, text) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", master, iv);
  const enc = Buffer.concat([c.update(String(text), "utf8"), c.final()]);
  return `v1:${iv.toString("base64")}:${c.getAuthTag().toString("base64")}:${enc.toString("base64")}`;
}
export function decrypt(master, blob) {
  try {
    const [v, iv, tag, enc] = String(blob).split(":");
    if (v !== "v1") return null;
    const d = crypto.createDecipheriv("aes-256-gcm", master, Buffer.from(iv, "base64"));
    d.setAuthTag(Buffer.from(tag, "base64"));
    return Buffer.concat([d.update(Buffer.from(enc, "base64")), d.final()]).toString("utf8");
  } catch (_) { return null; }
}
