/* Shared storage for the EBG AI Creative Studio (company server).
   Same interface the studio always used (db.all/get/put/del/byIndex), but data now lives in the
   company database, so every colleague sees the same brand kits, assets and creative history.
     brands  – shared brand kits
     assets  – shared brand assets (logos, product photos, references, fonts)
     kv      – "doc" and "brandId" are personal (your own canvas and selected brand);
               "agentRuns" / "run:<id>" are the shared creative history.
   Each shared record carries a revision number. If a colleague saved the same brand kit after
   you loaded it, your save is refused with a clear message instead of silently overwriting theirs. */
import { api } from "./platform.js";

export const storage = { persistent: true, shared: true };
const revs = new Map();
const queues = new Map();
const note = (store, item) => { if (item && item.id != null && item._rev != null) revs.set(store + "/" + item.id, item._rev); return item; };
const enc = encodeURIComponent;

/* one write at a time per record, so the revision we send is always the latest we know */
function serial(key, fn) {
  const prev = queues.get(key) || Promise.resolve();
  const next = prev.catch(() => {}).then(fn);
  queues.set(key, next);
  next.finally(() => { if (queues.get(key) === next) queues.delete(key); }).catch(() => {});
  return next;
}
const runKey = (k) => (typeof k === "string" && k.startsWith("run:") ? k.slice(4) : null);

async function putShared(store, id, val) {
  const k = store + "/" + id;
  return serial(k, async () => {
    const r = await api("PUT", `/api/store/${store}/${enc(id)}`, { data: val, rev: revs.has(k) ? revs.get(k) : null });
    revs.set(k, r.rev);
  });
}
async function delShared(store, id) {
  const k = store + "/" + id;
  return serial(k, async () => { await api("DELETE", `/api/store/${store}/${enc(id)}`); revs.delete(k); });
}

export const db = {
  ready: async () => true,
  async all(store) {
    if (store === "kv") return [];
    const r = await api("GET", `/api/store/${store}`);
    return r.items.map((x) => note(store, x));
  },
  async byIndex(store, index, value) {
    const r = await api("GET", `/api/store/${store}?index=${enc(index)}&value=${enc(value)}`);
    return r.items.map((x) => note(store, x));
  },
  async get(store, key) {
    if (store === "kv") {
      if (key === "agentRuns") return (await api("GET", "/api/store/runs?limit=50")).ids;
      const rid = runKey(key);
      if (rid) { const r = await api("GET", `/api/store/runs/${enc(rid)}`); if (r.item) revs.set("runs/" + rid, r.item._rev); return r.item; }
      return (await api("GET", `/api/me/kv/${enc(key)}`)).value;
    }
    const r = await api("GET", `/api/store/${store}/${enc(key)}`);
    return note(store, r.item);
  },
  async put(store, val, key) {
    if (store === "kv") {
      if (key === "agentRuns") return; /* the server keeps the shared history list itself */
      const rid = runKey(key);
      if (rid) return putShared("runs", rid, val);
      return serial("kv/" + key, () => api("PUT", `/api/me/kv/${enc(key)}`, { value: val === undefined ? null : val }));
    }
    return putShared(store, val.id, val);
  },
  async del(store, key) {
    if (store === "kv") {
      const rid = runKey(key);
      if (rid) return delShared("runs", rid);
      return api("DELETE", `/api/me/kv/${enc(key)}`);
    }
    return delShared(store, key);
  },
};
