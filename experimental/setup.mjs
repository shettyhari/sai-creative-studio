/* Prepares the experimental studio once: 1) a complete backup of the existing studio, checked; 2) a separate copy of its
   data. The existing studio is only read. In the copy only the free Cloudflare connection is kept, so a paid AI can't be used. */
import fs from "node:fs"; import path from "node:path"; import { createHash } from "node:crypto"; import { fileURLToPath } from "node:url"; import { DatabaseSync } from "node:sqlite";
const HERE = path.dirname(fileURLToPath(import.meta.url)), OLD = path.resolve(HERE, ".."), DATA = path.join(HERE, "data"), DONE = path.join(DATA, "ready.txt"), BACK = path.join(OLD, "backup-complete-before-6.2.0");
const lines = [], say = (t) => { lines.push(t); console.log("  " + t); }, sha = (f) => createHash("sha256").update(fs.readFileSync(f)).digest("hex");
const report = () => { try { fs.writeFileSync(path.join(HERE, "setup-report.txt"), lines.join("\r\n") + "\r\n"); } catch (_) {} };
const SKIP = /^(backup-|experimental-|node_modules$|data$)/i;
function walk(dir, rel = "") { const out = []; for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) { const r = path.join(rel, e.name); if (!rel && SKIP.test(e.name)) continue; if (e.isDirectory()) out.push(...walk(dir, r)); else if (e.isFile()) out.push(r); } return out; }
const quote = (f) => `'${f.replace(/'/g, "''")}'`;
function copyDb(to) { fs.rmSync(to, { force: true }); const d = new DatabaseSync(path.join(OLD, "data", "studio.db")); try { d.exec("PRAGMA busy_timeout=15000"); d.exec(`VACUUM INTO ${quote(to)}`); } finally { d.close(); } }
const counts = (f) => { const d = new DatabaseSync(f, { readOnly: true }); try { const q = (s) => d.prepare(s).get().n; return { ok: d.prepare("PRAGMA integrity_check").get().integrity_check, users: q("SELECT COUNT(*) n FROM users"), brands: q("SELECT COUNT(*) n FROM records WHERE store='brands'"), assets: q("SELECT COUNT(*) n FROM records WHERE store='assets'"), creatives: q("SELECT COUNT(*) n FROM records WHERE store='runs'") }; } finally { d.close(); } };
const show = (c) => `${c.users} accounts, ${c.brands} brands, ${c.assets} assets, ${c.creatives} creatives`;
try {
  if (fs.existsSync(DONE)) { console.log("  The experimental studio is already prepared."); process.exit(0); }
  if (!fs.existsSync(path.join(OLD, "data", "studio.db"))) throw new Error("The existing studio's data folder was not found next to this folder.");
  say("Experimental studio 6.2.0 - setup " + new Date().toLocaleString("en-IN")); const files = walk(OLD), before = new Map(files.map((f) => [f, sha(path.join(OLD, f))]));
  if (fs.existsSync(path.join(BACK, "BACKUP-COMPLETE.txt"))) say("Complete backup: already there."); else {
    for (const f of files) { fs.mkdirSync(path.dirname(path.join(BACK, f)), { recursive: true }); fs.copyFileSync(path.join(OLD, f), path.join(BACK, f)); }
    fs.mkdirSync(path.join(BACK, "data"), { recursive: true }); for (const e of fs.readdirSync(path.join(OLD, "data"), { withFileTypes: true })) if (e.isFile() && !/^studio\.db/.test(e.name)) fs.copyFileSync(path.join(OLD, "data", e.name), path.join(BACK, "data", e.name));
    copyDb(path.join(BACK, "data", "studio.db"));
    const wrong = files.filter((f) => sha(path.join(BACK, f)) !== before.get(f)); if (wrong.length) throw new Error("The backup differs from the original: " + wrong.slice(0, 3).join(", "));
    const c = counts(path.join(BACK, "data", "studio.db")); if (c.ok !== "ok") throw new Error("The backup database did not pass its check.");
    fs.writeFileSync(path.join(BACK, "BACKUP-COMPLETE.txt"), "Complete backup of the studio, taken before the experimental version 6.2.0.\r\nTo restore: close the studio, then copy everything in this folder over the main studio folder.\r\nThis folder contains your accounts and saved AI keys. Do not share it.\r\n"); say(`Complete backup: ${files.length} files and the database, checked (${show(c)}).`);
  }
  fs.mkdirSync(DATA, { recursive: true }); const mine = path.join(DATA, "studio.db"); copyDb(mine); fs.copyFileSync(path.join(OLD, "data", "secret.key"), path.join(DATA, "secret.key"));
  const d = new DatabaseSync(mine); let free; try { d.exec("DELETE FROM settings WHERE key LIKE 'key:%' AND key<>'key:cloudflare'"); free = !!d.prepare("SELECT 1 FROM settings WHERE key='key:cloudflare'").get(); d.prepare("INSERT INTO settings(key,value) VALUES('ai_mode',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run('"free"'); } finally { d.close(); }
  fs.writeFileSync(path.join(HERE, ".env"), ["PORT=8081", "HOST=127.0.0.1", "DATA_DIR=data", "ALLOWED_EMAIL_DOMAINS=theebg.com", "COOKIE_SECURE=0", "TRUST_PROXY=0", ""].join("\r\n"));
  say(`Separate data copy: ${show(counts(mine))}.`); say(free ? "AI: Free Cloudflare mode only. No paid AI key is in this copy." : "PROBLEM: the free Cloudflare connection was not found.");
  const changed = files.filter((f) => !fs.existsSync(path.join(OLD, f)) || sha(path.join(OLD, f)) !== before.get(f)); say(changed.length ? "PROBLEM: files of the existing studio changed during setup: " + changed.slice(0, 5).join(", ") : `Existing studio: all ${files.length} program files unchanged.`);
  fs.writeFileSync(DONE, "ready\r\n"); report();
} catch (e) { say("PROBLEM: " + e.message); say("The existing studio was not changed. Nothing was started."); report(); process.exit(1); }
