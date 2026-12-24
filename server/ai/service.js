/* AI service: picks the configured providers, holds the company keys on the server only,
   applies usage limits and records every call (for cost tracking in Admin). */
import { TEXT_PROVIDERS, IMAGE_PROVIDERS, AiError, rankGeminiModels, redact } from "./providers.js";
import { encrypt, decrypt } from "../auth.js";
import { FREE_NAME, FREE_TEXT_MODEL, FREE_IMAGE_MODEL, freeText, freeImage, worstText, worstImage, createAllowance } from "./cloudflare.js";
import { priceFor, cleanPrices, costOf, brandInText, buildReport, currentProblem, LIST_PRICES, PRICE_FIELDS, PRICES_CHECKED } from "./usage.js";

const DEFAULTS = { text: { provider: "", model: "", quickModel: "" }, image: { provider: "", model: "", quality: "medium" }, limits: { imagesPerUserPerDay: 60, textPerUserPerDay: 800 }, costs: { image: 0, text: 0, currency: "USD", monthlyBudget: 0 } };
const MAX_IMAGES_IN = 4, MAX_IMAGE_BYTES = 8e6, MAX_PROMPT_CHARS = 400e3;

class Gate { /* simple concurrency gate */
  constructor(n) { this.n = n; this.active = 0; this.q = []; }
  get stats() { return { active: this.active, waiting: this.q.length, capacity: this.n }; }
  async run(fn) {
    if (this.active >= this.n) await new Promise((r) => this.q.push(r));
    this.active++;
    try { return await fn(); } finally { this.active--; const nx = this.q.shift(); if (nx) nx(); }
  }
}

export function createAiService(db, master) {
  const gates = { text: new Gate(Number(process.env.AI_TEXT_CONCURRENCY || 12)), image: new Gate(Number(process.env.AI_IMAGE_CONCURRENCY || 4)) };
  const perUser = new Map(); /* userId -> {text, image} in flight */
  const providerGates = { gemini: new Gate(Number(process.env.GEMINI_CONCURRENCY || 2)) };
  const paced = (provider, fn) => (providerGates[provider] ? providerGates[provider].run(fn) : fn());

  const config = () => {
    const c = db.getSetting("ai_config", null) || {};
    const env = { text: { provider: process.env.AI_TEXT_PROVIDER || "" }, image: { provider: process.env.AI_IMAGE_PROVIDER || "" } };
    return {
      text: { ...DEFAULTS.text, ...env.text, ...(c.text || {}) },
      image: { ...DEFAULTS.image, ...env.image, ...(c.image || {}) },
      limits: { ...DEFAULTS.limits, ...(c.limits || {}) },
      costs: { ...DEFAULTS.costs, ...(c.costs || {}) },
    };
  };
  const keyFor = (provider) => {
    const stored = db.getSetting("key:" + provider, null);
    if (stored) { const k = decrypt(master, stored); if (k) return k; }
    const def = TEXT_PROVIDERS[provider] || IMAGE_PROVIDERS[provider];
    return (def && process.env[def.keyEnv]) || "";
  };
  const keySource = (provider) => (db.getSetting("key:" + provider, null) ? "admin" : (TEXT_PROVIDERS[provider] || IMAGE_PROVIDERS[provider]) && process.env[(TEXT_PROVIDERS[provider] || IMAGE_PROVIDERS[provider]).keyEnv] ? "environment" : null);

  /* ---------- Free AI mode (Cloudflare) ----------
     The admin's choice is kept apart from the OpenAI settings, which are never changed by it. Whichever mode is chosen is the
     only one used: when it can't answer, the request stops with a message. There is no switching to the other one. */
  const allowance = createAllowance(db);
  const mode = () => (db.getSetting("ai_mode", "standard") === "free" ? "free" : "standard");
  const freeKeys = () => { const s = db.getSetting("key:cloudflare", null); if (!s) return null; try { const k = JSON.parse(decrypt(master, s)); return k && k.account && k.token ? k : null; } catch (_) { return null; } };
  function resolvedFree(kind) {
    const k = freeKeys(), base = { free: true, provider: "cloudflare", providerName: FREE_NAME };
    if (!k) return { ...base, ready: false, reason: "Free AI is chosen, but the Cloudflare account isn't connected yet. An admin adds it in Admin → Free AI." };
    const model = kind === "text" ? FREE_TEXT_MODEL : FREE_IMAGE_MODEL;
    return { ...base, ready: true, keys: k, model, quickModel: model, quality: null };
  }
  const LOW = 250; /* less than one request may need */
  function resolved(kind) {
    if (mode() === "free") return resolvedFree(kind);
    const c = config()[kind];
    const table = kind === "text" ? TEXT_PROVIDERS : IMAGE_PROVIDERS;
    const def = table[c.provider];
    if (!def) return { ready: false, reason: kind === "text" ? "No AI text provider is selected yet. An admin chooses one in Admin → AI settings." : "No image provider is selected yet. An admin chooses one in Admin → AI settings." };
    const key = keyFor(c.provider);
    if (!key) return { ready: false, provider: c.provider, providerName: def.name, reason: `The company ${def.name} API key hasn't been added yet. An admin adds it in Admin → AI settings.` };
    return { ready: true, provider: c.provider, providerName: def.name, def, key, model: c.model || def.defaultModel, quickModel: c.quickModel || c.model || def.defaultQuickModel || def.defaultModel, quality: c.quality };
  }

  function status() {
    const t = resolved("text"), i = resolved("image");
    if (t.free && t.ready && allowance.left() < LOW) for (const r of [t, i]) Object.assign(r, { ready: false, reason: "Today's free Cloudflare allowance is used up. It starts again at 5:30 am India time." });
    const pub = (r) => ({ ready: r.ready, provider: r.provider || null, providerName: r.providerName || null, model: r.ready ? r.model : null, reason: r.ready ? null : r.reason });
    return { text: pub(t), image: pub(i), maxImagesIn: MAX_IMAGES_IN, queue: { text: gates.text.stats, image: gates.image.stats } };
  }

  function usedToday(userId, kind) {
    const since = new Date(); since.setHours(0, 0, 0, 0);
    return db.one("SELECT COUNT(*) n FROM ai_log WHERE user_id=? AND kind=? AND ts>=?", userId, kind, since.getTime()).n;
  }
  /* x (optional): { meter, err, app, brandId } — what the provider reported for this call */
  function log(userId, kind, r, ok, ms, error, x = {}) {
    const m = x.meter || {}, e = x.err || {}, u = m.usage || null, now = Date.now(), v = (k) => (u && u[k] !== undefined ? u[k] : null);
    const cost = r.provider === "cloudflare" ? 0 : costOf(kind, u, priceFor(r.model, db.getSetting("ai_prices", null)));
    db.run(`INSERT INTO ai_log(ts,user_id,kind,provider,model,ok,ms,error,started_at,app,brand_id,attempts,retry_errors,reason,provider_code,http_status,request_id,
      input_tokens,output_tokens,cached_tokens,cache_write_tokens,reasoning_tokens,image_input_tokens,images,image_size,image_quality,cost_usd,neurons) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    now, userId || null, kind, r.provider || null, r.model || null, ok ? 1 : 0, ms, error ? redact(error) : null, now - (ms || 0), x.app || null, x.brandId || null, m.attempts ?? null,
    m.retryErrors ? m.retryErrors.join("; ").slice(0, 300) : null, e.reason || null, e.providerCode || null, e.httpStatus || null, m.requestId || e.requestId || null,
    v("input"), v("output"), v("cached"), v("cacheWrite"), v("reasoning"), v("imageInput"), ok && kind === "image" ? (m.images || 1) : null, m.size || null, m.quality || null, cost, r.provider === "cloudflare" ? m.neurons ?? 0 : null);
  }
  const brandOf = (t) => { try { return brandInText(t, db.all("SELECT id, json_extract(data,'$.name') name FROM records WHERE store='brands'")); } catch (_) { return null; } };
  /* one Free AI request: hold back the most it could use, send it, write down what it really used, then release the hold */
  async function runFree(user, kind, r, x, worst, max, send, opts = {}) {
    const t0 = Date.now(), m = x.meter;
    return allowance.run(worst, opts, async () => {
      try { const out = await guarded(user, kind, max, send); if (m.neurons === undefined) m.neurons = worst; if (opts.ignoreBlock) allowance.clear(); if (kind === "text" && !String(out.text || "").trim()) throw new AiError("empty_completion", "The AI returned nothing. Try again with a shorter brief."); log(user.id, kind, r, true, Date.now() - t0, null, x); return out; }
      catch (e) {
        if (m.neurons === undefined) m.neurons = m.sent && !m.refusedBeforeRun ? worst : 0; /* unknown (timeout, dropped line): count the most it could have used */
        if (e.reason === "free_exhausted") allowance.markExhausted();
        if (e.code !== "daily_limit") log(user.id, kind, r, false, Date.now() - t0, failText(e), { ...x, err: e });
        throw e;
      }
    });
  }
  const failText = (e) => `${e.code || "error"}${e.categories && e.categories.length ? "[" + e.categories.join(",") + "]" : ""}${e.detail ? ": " + String(e.detail).slice(0, 400) : ""}`;
  async function guarded(user, kind, maxPerUser, fn) {
    const lim = config().limits;
    const cap = kind === "image" ? lim.imagesPerUserPerDay : lim.textPerUserPerDay;
    if (cap && usedToday(user.id, kind) >= cap) throw new AiError("daily_limit", `You've reached today's limit of ${cap} AI ${kind === "image" ? "images" : "requests"}. An admin can raise it in Admin → AI settings.`);
    const u = perUser.get(user.id) || { text: 0, image: 0 }; perUser.set(user.id, u);
    if (u[kind] >= maxPerUser) throw new AiError("rate_limited", "Too many AI requests at once from your account. Wait for the current ones to finish.");
    u[kind]++;
    try { return await gates[kind].run(fn); } finally { u[kind]--; }
  }

  /* checks each image: real type from its bytes, clean base64, size. Messages name the image and the reason. */
  const sniff = (buf) => {
    if (buf.length > 3 && buf[0] === 0x89 && buf.toString("latin1", 1, 4) === "PNG") return "image/png";
    if (buf.length > 2 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
    if (buf.length > 11 && buf.toString("latin1", 0, 4) === "RIFF" && buf.toString("latin1", 8, 12) === "WEBP") return "image/webp";
    if (buf.length > 3 && buf.toString("latin1", 0, 4) === "GIF8") return "image/gif";
    return "";
  };
  const parseImg = (d, i, labels) => {
    const name = (Array.isArray(labels) && typeof labels[i] === "string" && labels[i].slice(0, 120)) || `image ${i + 1}`;
    const bad = (why) => new AiError("image_rejected", `The ${name} couldn't be sent to the AI: ${why}`, { detail: `${name}: ${why}` });
    const m = /^data:([^;,]*)((?:;[^;,]*)*),([\s\S]*)$/.exec(String(d || ""));
    if (!m || !/;base64/i.test(m[2])) throw bad("it isn't encoded as an image.");
    const b64 = m[3].replace(/\s+/g, "");
    if (!b64 || /[^A-Za-z0-9+/=]/.test(b64)) throw bad("its data is damaged (invalid base64).");
    if (b64.length * 0.75 > MAX_IMAGE_BYTES) throw bad(`it is ${(b64.length * 0.75 / 1e6).toFixed(1)} MB; the limit is ${MAX_IMAGE_BYTES / 1e6} MB. Reload the studio so it can compress images automatically.`);
    const real = sniff(Buffer.from(b64.slice(0, 32), "base64"));
    if (!real) throw bad(`it is a ${(m[1] || "unknown").replace("image/", "").toUpperCase() || "unknown"} file. Only PNG, JPG, WEBP and GIF can be sent.`);
    return { mime: real, b64 };
  };
  const parseAll = (user, kind, list, labels, max) => {
    try { return (list || []).slice(0, max).map((d, i) => parseImg(d, i, labels)); }
    catch (e) { const r = resolved(kind); log(user.id, kind, r, false, 0, "image_rejected: " + String(e.detail || e.message).slice(0, 300)); throw e; }
  };

  async function text(user, body, signal, app, opts = {}) {
    const r = opts.free ? resolvedFree("text") : resolved("text");
    if (!r.ready) throw new AiError("not_configured", r.reason);
    let messages = typeof body.input === "string" ? [{ role: "user", content: body.input }] : Array.isArray(body.input) ? body.input.map((m) => ({ role: m.role === "assistant" ? "assistant" : "user", content: String(m.content || "") })) : null;
    if (!messages || !messages.length || messages[messages.length - 1].role !== "user") throw new AiError("bad_request", "The AI request was malformed.");
    if (messages.reduce((n, m) => n + m.content.length, 0) > MAX_PROMPT_CHARS) throw new AiError("prompt_too_large", "The brief and brand kit are too long to send. Shorten the guidelines or brief.");
    const images = parseAll(user, "text", body.images, body.imageLabels, MAX_IMAGES_IN);
    const model = body.tier === "quick" ? r.quickModel : r.model;
    const meter = {}, x = { meter, app, brandId: brandOf(messages.map((m) => m.content).join("\n")) };
    if (r.free) {
      const out = await runFree(user, "text", r, x, worstText(messages, images), 6, () => freeText({ ...r.keys, messages, images, signal, meter }), opts);
      return { text: out.text, truncated: !!out.truncated, provider: r.provider, model: r.model };
    }
    const t0 = Date.now();
    try {
      const out = await guarded(user, "text", 6, () => paced(r.provider, () => r.def.complete({ key: r.key, model, messages, images, signal, meter })));
      if (!out.text || !out.text.trim()) throw new AiError("empty_completion", "The AI returned nothing. Try again with a shorter brief.");
      log(user.id, "text", { ...r, model }, true, Date.now() - t0, null, x);
      return { text: out.text, truncated: !!out.truncated, provider: r.provider, model };
    } catch (e) { if (e.code !== "daily_limit") log(user.id, "text", { ...r, model }, false, Date.now() - t0, failText(e), { ...x, err: e }); throw e; }
  }

  async function image(user, body, signal, app, opts = {}) {
    const r = opts.free ? resolvedFree("image") : resolved("image");
    if (!r.ready) throw new AiError("not_configured", r.reason);
    const prompt = String(body.prompt || "").trim();
    if (!prompt) throw new AiError("bad_request", "The image prompt is empty.");
    if (prompt.length > 30000) throw new AiError("prompt_too_large", "The image prompt is too long.");
    const aspect = { w: Math.max(1, Number(body.aspect && body.aspect.w) || 1024), h: Math.max(1, Number(body.aspect && body.aspect.h) || 1024) };
    const references = parseAll(user, "image", body.references, body.referenceLabels, 4);
    const meter = {}, x = { meter, app, brandId: brandOf(prompt) };
    if (r.free) {
      const out = await runFree(user, "image", r, x, worstImage(aspect, references), 3, () => freeImage({ ...r.keys, prompt, aspect, references, signal, meter }), opts);
      return { data: `data:${out.mime};base64,${out.b64}`, provider: r.provider, providerName: r.providerName, model: r.model, usedReferences: references.length };
    }
    const t0 = Date.now();
    try {
      const out = await guarded(user, "image", 3, () => paced(r.provider, () => r.def.generate({ key: r.key, model: r.model, prompt, aspect, references, quality: r.quality, signal, meter })));
      log(user.id, "image", r, true, Date.now() - t0, null, x);
      return { data: `data:${out.mime};base64,${out.b64}`, provider: r.provider, providerName: r.providerName, model: r.model, usedReferences: references.length };
    } catch (e) {
      /* record what the provider said (categories and message), not just the code — needed to explain declines later */
      if (e.code !== "daily_limit") log(user.id, "image", r, false, Date.now() - t0, `${failText(e)}${references.length ? ` (with ${references.length} reference image${references.length > 1 ? "s" : ""})` : ""}`, { ...x, err: e });
      throw e;
    }
  }

  /* ---------- admin ---------- */
  function adminView() {
    const c = config();
    const keys = {};
    for (const p of new Set([...Object.keys(TEXT_PROVIDERS), ...Object.keys(IMAGE_PROVIDERS)])) { const k = keyFor(p); keys[p] = { set: !!k, source: keySource(p), hint: k ? "…" + k.slice(-4) : null }; }
    const usage = db.all(`SELECT kind, provider, model, SUM(ok) ok, COUNT(*)-SUM(ok) failed FROM ai_log WHERE ts>=? GROUP BY kind, provider, model ORDER BY kind`, Date.now() - 30 * 864e5);
    return {
      config: c, keys, status: status(), usage30d: usage,
      providers: {
        text: Object.entries(TEXT_PROVIDERS).map(([id, p]) => ({ id, name: p.name, defaultModel: p.defaultModel, defaultQuickModel: p.defaultQuickModel })),
        image: Object.entries(IMAGE_PROVIDERS).map(([id, p]) => ({ id, name: p.name, defaultModel: p.defaultModel, qualities: p.qualities })),
      },
    };
  }
  function saveConfig(input) {
    const c = config();
    const pick = (v, list) => (list.includes(v) ? v : "");
    const clean = (s) => String(s || "").trim().slice(0, 100).replace(/[^\w.\-:/@]/g, "");
    const next = {
      text: { provider: pick(input.text && input.text.provider, ["", ...Object.keys(TEXT_PROVIDERS)]), model: clean(input.text && input.text.model), quickModel: clean(input.text && input.text.quickModel) },
      image: { provider: pick(input.image && input.image.provider, ["", ...Object.keys(IMAGE_PROVIDERS)]), model: clean(input.image && input.image.model), quality: pick(input.image && input.image.quality, ["low", "medium", "high"]) || "medium" },
      limits: {
        imagesPerUserPerDay: Math.max(0, Math.min(10000, Math.round(Number(input.limits && input.limits.imagesPerUserPerDay) || c.limits.imagesPerUserPerDay))),
        textPerUserPerDay: Math.max(0, Math.min(100000, Math.round(Number(input.limits && input.limits.textPerUserPerDay) || c.limits.textPerUserPerDay))),
      },
      costs: input.costs ? {
        image: Math.max(0, Math.min(100, Number(input.costs.image) || 0)), text: Math.max(0, Math.min(10, Number(input.costs.text) || 0)),
        currency: /^[A-Z]{3}$/.test(String(input.costs.currency || "")) ? input.costs.currency : c.costs.currency, monthlyBudget: Math.max(0, Math.min(1e7, Number(input.costs.monthlyBudget) || 0)),
      } : c.costs,
    };
    db.setSetting("ai_config", next);
    return next;
  }
  function saveKey(provider, key) {
    if (!TEXT_PROVIDERS[provider] && !IMAGE_PROVIDERS[provider]) throw new AiError("bad_request", "Unknown provider.");
    const k = String(key || "").trim();
    if (!k) { db.run("DELETE FROM settings WHERE key=?", "key:" + provider); return; }
    if (k.length < 10 || k.length > 400 || /\s/.test(k)) throw new AiError("bad_request", "That doesn't look like an API key.");
    db.setSetting("key:" + provider, encrypt(master, k));
  }
  /* admin tests of the free connection: they work before switching to it, and also re-check after Cloudflare reported "used up" */
  async function testFree(user, kind) {
    const o = { free: true, ignoreBlock: true };
    if (kind === "image") { const out = await image(user, { prompt: "A plain studio photograph of a single white ceramic cup on a light grey table, soft daylight.", aspect: { w: 1024, h: 1024 } }, undefined, "test", o); return { ok: true, model: out.model, image: out.data }; }
    const out = await text(user, { input: 'Reply with exactly this JSON and nothing else: {"ok":true}' }, undefined, "test", o); return { ok: /"ok"\s*:\s*true/.test(out.text), model: out.model };
  }
  function freeView() { const k = freeKeys(); return { mode: mode(), connected: !!k, accountHint: k ? "…" + k.account.slice(-4) : null, tokenHint: k ? "…" + k.token.slice(-4) : null, textModel: FREE_TEXT_MODEL, imageModel: FREE_IMAGE_MODEL, allowance: allowance.state() }; }
  function saveFree(account, token) {
    const a = String(account || "").trim().toLowerCase(), t = String(token || "").trim();
    if (!a && !t) { if (mode() === "free") throw new AiError("bad_request", "Switch back to OpenAI before removing the Cloudflare connection."); db.run("DELETE FROM settings WHERE key='key:cloudflare'"); return; }
    if (!/^[a-f0-9]{32}$/.test(a)) throw new AiError("bad_request", "That doesn't look like a Cloudflare account ID. It has 32 letters and numbers.");
    if (t.length < 20 || t.length > 400 || /\s/.test(t)) throw new AiError("bad_request", "That doesn't look like a Cloudflare API token.");
    db.setSetting("key:cloudflare", encrypt(master, JSON.stringify({ account: a, token: t }))); allowance.clear();
  }
  function setMode(m) {
    if (!["free", "standard"].includes(m)) throw new AiError("bad_request", "Choose OpenAI or Free AI.");
    if (m === "free" && !freeKeys()) throw new AiError("bad_request", "Connect the Cloudflare account first.");
    db.setSetting("ai_mode", m);
  }
  async function testConnection(user, kind) {
    if (kind === "image") {
      const out = await image(user, { prompt: "A plain studio photograph of a single white ceramic cup on a light grey table, soft daylight.", aspect: { w: 1024, h: 1024 } }, undefined, "test");
      return { ok: true, provider: out.providerName, model: out.model, image: out.data };
    }
    const out = await text(user, { input: 'Reply with exactly this JSON and nothing else: {"ok":true}', tier: "quick" }, undefined, "test");
    return { ok: /"ok"\s*:\s*true/.test(out.text), provider: out.provider, model: out.model, reply: out.text.slice(0, 200) };
  }

  /* Lists the models this API key can use, then picks working ones with small real test calls. */
  async function listModels(provider) {
    const def = TEXT_PROVIDERS[provider] || IMAGE_PROVIDERS[provider];
    if (!def || !def.listModels) throw new AiError("bad_request", "Model discovery is available for Google Gemini.");
    const key = keyFor(provider);
    if (!key) throw new AiError("not_configured", "Add the API key first.");
    return def.listModels({ key });
  }
  async function autoChoose(user, provider = "gemini", opts = {}) {
    const models = await listModels(provider);
    const ranked = rankGeminiModels(models);
    const key = keyFor(provider);
    const tried = [];
    const probeText = async (list) => {
      for (const id of list.slice(0, 6)) {
        const t0 = Date.now();
        try {
          await TEXT_PROVIDERS.gemini.complete({ key, model: id, messages: [{ role: "user", content: "Reply with the single word OK." }], maxTokens: 256 });
          tried.push({ kind: "text", model: id, ok: true }); log(user.id, "text", { provider, model: id }, true, Date.now() - t0);
          return id;
        } catch (e) {
          tried.push({ kind: "text", model: id, ok: false, error: e.message }); log(user.id, "text", { provider, model: id }, false, Date.now() - t0, e.code);
          if (!["provider_model", "quota_exceeded", "unsupported_param"].includes(e.code)) throw Object.assign(e, { tried });
        }
      }
      return null;
    };
    const cur = config();
    const brain = opts.keepText ? cur.text.model : await probeText(ranked.brain);
    const quick = opts.keepText ? (cur.text.quickModel || cur.text.model) : ranked.quick[0] === brain ? brain : (await probeText(ranked.quick.filter((m) => m !== brain).slice(0, 3))) || brain;
    let image = null, imageSample = null;
    for (const id of ranked.image.slice(0, 5)) {
      const t0 = Date.now();
      try {
        const out = await IMAGE_PROVIDERS.gemini.generate({ key, model: id, prompt: "A plain studio photograph of a single white ceramic cup on a light grey table, soft daylight.", aspect: { w: 1024, h: 1024 } });
        tried.push({ kind: "image", model: id, ok: true }); log(user.id, "image", { provider, model: id }, true, Date.now() - t0);
        image = id; imageSample = `data:${out.mime};base64,${out.b64}`; break;
      } catch (e) {
        tried.push({ kind: "image", model: id, ok: false, error: e.message }); log(user.id, "image", { provider, model: id }, false, Date.now() - t0, e.code);
        if (!["provider_model", "quota_exceeded", "unsupported_param", "empty_image", "refused"].includes(e.code)) break;
      }
    }
    const c = config();
    const next = {
      text: opts.keepText ? c.text : brain ? { provider, model: brain, quickModel: quick && quick !== brain ? quick : "" } : c.text,
      image: image ? { provider, model: image, quality: c.image.quality } : c.image,
      limits: c.limits,
    };
    saveConfig(next);
    return {
      listed: models.length,
      available: { brain: ranked.brain, image: ranked.image },
      chosen: { brain, quick, image }, tried, imageSample,
    };
  }

  /* On server start: verify the saved Gemini models with real API calls and repair incompatible ones. */
  async function startupCheck(report) {
    const c = config();
    const lines = [`AI startup check — ${new Date().toString()}`, `Saved settings: brain=${c.text.provider}/${c.text.model || "(default)"} quick=${c.text.quickModel || "(same as brain)"} image=${c.image.provider}/${c.image.model || "(default)"}`];
    const done = (extra) => { report([...lines, ...extra].join("\n") + "\n"); };
    if (mode() === "free") return done(["Free AI mode (Cloudflare) is on. No test calls were made to any other provider."]);
    if (c.text.provider !== "gemini" && c.image.provider !== "gemini") return done(["Gemini not selected — nothing to check."]);
    const key = keyFor("gemini");
    if (!key) return done(["No Gemini API key saved — nothing to check."]);
    const system = { id: null };
    let listed;
    try { listed = await listModels("gemini"); }
    catch (e) { return done([`Could not list models from Google: ${e.message}`]); }
    const ids = new Set(listed.map((m) => m.id));
    const ranked = rankGeminiModels(listed);
    lines.push(`Google lists ${listed.length} models for this key.`, `Text candidates: ${ranked.brain.join(", ")}`, `Image candidates: ${ranked.image.join(", ") || "none"}`);
    const r = resolved("text");
    let textOk = false;
    if (c.text.provider === "gemini") {
      for (const m of [...new Set([r.model, r.quickModel])]) {
        const t0 = Date.now();
        try { await TEXT_PROVIDERS.gemini.complete({ key, model: m, messages: [{ role: "user", content: "Reply with the single word OK." }], maxTokens: 256 }); log(null, "text", { provider: "gemini", model: m }, true, Date.now() - t0); lines.push(`Real text test with ${m}: worked`); textOk = true; }
        catch (e) { log(null, "text", { provider: "gemini", model: m }, false, Date.now() - t0, e.code); lines.push(`Real text test with ${m}: FAILED — ${e.message}`); textOk = false; break; }
      }
    } else textOk = true;
    const imgModel = c.image.provider === "gemini" ? (c.image.model || IMAGE_PROVIDERS.gemini.defaultModel) : null;
    const imgBad = !!imgModel && (!/image|imagen/i.test(imgModel) || !ids.has(imgModel));
    if (imgBad) lines.push(`Saved image model "${imgModel}" ${/image|imagen/i.test(imgModel) ? "isn't offered to this key" : "is a text model and can't create images"}.`);
    if (textOk && !imgBad) return done(["Saved models are compatible. No changes made."]);
    lines.push("Choosing working models with real test calls…");
    try {
      const out = await autoChoose(system, "gemini", { keepText: textOk && c.text.provider === "gemini" && !!c.text.model });
      out.tried.forEach((t) => lines.push(`  ${t.kind} ${t.model}: ${t.ok ? "worked" : "failed — " + t.error}`));
      lines.push(`Now using: brain=${out.chosen.brain || "(unchanged — none worked)"} quick=${out.chosen.quick || "-"} image=${out.chosen.image || "(unchanged — none worked)"}`);
      if (out.imageSample) lines.push(`Real image generated successfully (${Math.round(out.imageSample.length * 0.75 / 1024)} KB).`);
    } catch (e) { lines.push(`Model check stopped: ${e.message}`); }
    done([]);
  }

  /* usage per person and estimated spend (unit costs are set by an admin; providers don't expose balances to API keys) */
  function usageReport() {
    const c = config(); const day = new Date(); day.setHours(0, 0, 0, 0); const month = new Date(day); month.setDate(1);
    const rows = db.all(`SELECT u.id, u.name, u.email,
        SUM(CASE WHEN l.kind='image' AND l.ok=1 AND l.ts>=? THEN 1 ELSE 0 END) imgToday, SUM(CASE WHEN l.kind='text' AND l.ok=1 AND l.ts>=? THEN 1 ELSE 0 END) txtToday,
        SUM(CASE WHEN l.kind='image' AND l.ok=1 AND l.ts>=? THEN 1 ELSE 0 END) imgMonth, SUM(CASE WHEN l.kind='text' AND l.ok=1 AND l.ts>=? THEN 1 ELSE 0 END) txtMonth,
        SUM(CASE WHEN l.ok=0 AND l.ts>=? THEN 1 ELSE 0 END) failedMonth
      FROM users u LEFT JOIN ai_log l ON l.user_id=u.id GROUP BY u.id ORDER BY imgMonth DESC, txtMonth DESC`, day.getTime(), day.getTime(), month.getTime(), month.getTime(), month.getTime());
    const total = rows.reduce((a, r) => ({ imgMonth: a.imgMonth + (r.imgMonth || 0), txtMonth: a.txtMonth + (r.txtMonth || 0), imgToday: a.imgToday + (r.imgToday || 0), txtToday: a.txtToday + (r.txtToday || 0) }), { imgMonth: 0, txtMonth: 0, imgToday: 0, txtToday: 0 });
    const est = (i, t) => Math.round((i * c.costs.image + t * c.costs.text) * 100) / 100;
    return { costs: c.costs, limits: c.limits, people: rows.map((r) => ({ ...r, estMonth: est(r.imgMonth || 0, r.txtMonth || 0) })), total: { ...total, estMonth: est(total.imgMonth, total.txtMonth), estToday: est(total.imgToday, total.txtToday) }, queue: { text: gates.text.stats, image: gates.image.stats } };
  }

  /* ---------- usage and cost per creative, brand, person and model ---------- */
  /* a short index of each creative, kept up to date when the studio saves it (the creative itself isn't changed) */
  function noteRun(userId, id, d) {
    const now = Date.now(), at = Number(d.at) > 0 && Number(d.at) <= now + 1000 && Number(d.at) > now - 366 * 864e5 ? Math.round(Number(d.at)) : now;
    db.run(`INSERT INTO ai_runs(run_id,user_id,at,saved_at,brand_id,brand_name,title) VALUES(?,?,?,?,?,?,?)
      ON CONFLICT(run_id) DO UPDATE SET saved_at=excluded.saved_at, brand_id=COALESCE(excluded.brand_id,brand_id), brand_name=COALESCE(excluded.brand_name,brand_name), title=excluded.title, deleted=0`,
    id, userId || null, at, now, d.brandId || null, d.brandName || null, runTitle(d));
  }
  const runTitle = (d) => { const h = d.content && Array.isArray(d.content.blocks) && d.content.blocks.find((b) => b && b.kind === "headline"); return String((h && h.text) || (d.form && d.form.headline) || d.prompt || "Untitled creative").replace(/\s+/g, " ").trim().slice(0, 90); };
  const forgetRun = (id) => db.run("UPDATE ai_runs SET deleted=1, title='Deleted creative' WHERE run_id=?", id);
  function indexOldRuns() { /* creatives made before this update; read one at a time because each can be several MB */
    for (const { id } of db.all("SELECT id FROM records WHERE store='runs' AND id NOT IN (SELECT run_id FROM ai_runs)")) {
      try {
        const r = db.one("SELECT data,created_by,created_at,updated_at FROM records WHERE store='runs' AND id=?", id), d = JSON.parse(r.data), at = Number(d.at) > 0 && Number(d.at) <= r.created_at + 1000 ? Math.round(Number(d.at)) : r.created_at;
        db.run("INSERT OR IGNORE INTO ai_runs(run_id,user_id,at,saved_at,brand_id,brand_name,title) VALUES(?,?,?,?,?,?,?)", id, r.created_by, at, r.updated_at, d.brandId || null, d.brandName || null, runTitle(d));
      } catch (_) { /* an unreadable old record is left alone; its calls show as "not matched" */ }
    }
  }
  function usageDetails(from, to) {
    const custom = db.getSetting("ai_prices", null) || {}, models = new Set([...db.all("SELECT DISTINCT model FROM ai_log WHERE model IS NOT NULL").map((r) => r.model), resolved("text").model, resolved("text").quickModel, resolved("image").model].filter((m) => m && !m.startsWith("@cf/")));
    return { from, to, currency: "USD", problem: currentProblem(db, { text: resolved("text").provider, image: resolved("image").provider }), ...buildReport(db, { from, to }), prices: { checked: PRICES_CHECKED, fields: PRICE_FIELDS, custom, models: [...models].map((m) => ({ model: m, price: priceFor(m, custom), listed: Object.hasOwn(LIST_PRICES, m) })) } };
  }
  const savePrices = (p) => db.setSetting("ai_prices", cleanPrices(p));
  indexOldRuns();

  return { freeView, saveFree, setMode, testFree, noteRun, forgetRun, usageDetails, savePrices, status, text, image, adminView, saveConfig, saveKey, testConnection, listModels, autoChoose, startupCheck, usageReport };
}
