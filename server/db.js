/* Database for the EBG AI Creative Studio.
   Uses SQLite through Node's built-in node:sqlite module, so nothing extra has to be installed.
   The whole database is one file (data/studio.db by default). Back it up by copying that file
   while the server is stopped, or with the "Download backup" button in Admin. */
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";

/* columns added to ai_log on 22 Dec 2026. Older rows keep every value they had; the new columns stay empty for them. */
const AI_LOG_NEW = {
  started_at: "INTEGER", app: "TEXT", brand_id: "TEXT", attempts: "INTEGER", retry_errors: "TEXT", reason: "TEXT", provider_code: "TEXT",
  http_status: "INTEGER", request_id: "TEXT", input_tokens: "INTEGER", output_tokens: "INTEGER", cached_tokens: "INTEGER", cache_write_tokens: "INTEGER",
  reasoning_tokens: "INTEGER", image_input_tokens: "INTEGER", images: "INTEGER", image_size: "TEXT", image_quality: "TEXT", cost_usd: "REAL",
  neurons: "REAL", /* Cloudflare free units (Free AI mode only) */
};
function upgradeAiLog(db, file) {
  const have = () => new Set(db.prepare("PRAGMA table_info(ai_log)").all().map((c) => c.name));
  const before = have(); const missing = Object.keys(AI_LOG_NEW).filter((c) => !before.has(c));
  if (!missing.length) return;
  if (db.prepare("SELECT (SELECT COUNT(*) FROM ai_log)+(SELECT COUNT(*) FROM users) n").get().n > 0) { /* a complete copy of the database first; nothing is changed if it can't be written */
    const dir = path.resolve(process.env.BACKUP_DIR || path.join(path.dirname(file), "backups")); fs.mkdirSync(dir, { recursive: true });
    const copy = path.join(dir, `studio-${new Date().toISOString().replace(/[:.T]/g, "-").slice(0, 19)}-before-update.db`);
    db.exec(`VACUUM INTO '${copy.replace(/'/g, "''")}'`);
    console.log("Database backed up before this update:", copy);
  }
  db.exec("BEGIN IMMEDIATE");
  try { for (const c of missing) db.exec(`ALTER TABLE ai_log ADD COLUMN ${c} ${AI_LOG_NEW[c]}`); db.exec("COMMIT"); } catch (e) { db.exec("ROLLBACK"); throw e; }
}

export function openDatabase(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'member', pass_hash TEXT NOT NULL,
      must_change INTEGER NOT NULL DEFAULT 0, disabled INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL, last_login INTEGER
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL
    );
    /* shared records: brand kits, brand assets, agent runs (creative history) */
    CREATE TABLE IF NOT EXISTS records (
      store TEXT NOT NULL, id TEXT NOT NULL, brand_id TEXT, category TEXT,
      data TEXT NOT NULL, rev INTEGER NOT NULL DEFAULT 1,
      created_by TEXT, created_at INTEGER NOT NULL, updated_by TEXT, updated_at INTEGER NOT NULL,
      PRIMARY KEY (store, id)
    );
    CREATE INDEX IF NOT EXISTS rec_brand ON records(store, brand_id);
    CREATE INDEX IF NOT EXISTS rec_cat ON records(store, category);
    CREATE INDEX IF NOT EXISTS rec_time ON records(store, created_at);
    /* small per-person values: the canvas they are editing, their selected brand */
    CREATE TABLE IF NOT EXISTS user_kv (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, key TEXT NOT NULL,
      value TEXT NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY (user_id, key)
    );
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS ai_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, user_id TEXT, kind TEXT NOT NULL,
      provider TEXT, model TEXT, ok INTEGER NOT NULL, ms INTEGER, error TEXT
    );
    CREATE INDEX IF NOT EXISTS ai_log_user ON ai_log(user_id, kind, ts);
    CREATE TABLE IF NOT EXISTS audit (
      id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, user_id TEXT, action TEXT NOT NULL, target TEXT
    );
    /* a short index of creatives (who, when, which brand), so usage can be shown per creative without reading the large records */
    CREATE TABLE IF NOT EXISTS ai_runs (
      run_id TEXT PRIMARY KEY, user_id TEXT, at INTEGER NOT NULL, saved_at INTEGER NOT NULL,
      brand_id TEXT, brand_name TEXT, title TEXT, deleted INTEGER NOT NULL DEFAULT 0
    );
  `);
  upgradeAiLog(db, file);
  const q = (sql) => db.prepare(sql);
  return {
    raw: db,
    q,
    one: (sql, ...a) => q(sql).get(...a),
    all: (sql, ...a) => q(sql).all(...a),
    run: (sql, ...a) => q(sql).run(...a),
    tx(fn) { db.exec("BEGIN IMMEDIATE"); try { const r = fn(); db.exec("COMMIT"); return r; } catch (e) { db.exec("ROLLBACK"); throw e; } },
    getSetting(key, dflt = null) { const r = q("SELECT value FROM settings WHERE key=?").get(key); return r ? JSON.parse(r.value) : dflt; },
    setSetting(key, value) { q("INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(key, JSON.stringify(value)); },
    audit(userId, action, target) { q("INSERT INTO audit(ts,user_id,action,target) VALUES(?,?,?,?)").run(Date.now(), userId || null, action, target == null ? null : String(target).slice(0, 300)); },
    close() { db.close(); },
  };
}
