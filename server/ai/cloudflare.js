/* Free AI mode: Cloudflare Workers AI. Used only while an admin has chosen "Free AI".
   Nothing here can call a paid provider, and the daily allowance is checked BEFORE every request is sent. */
import { AiError, redact } from "./providers.js";

const root = () => (process.env.CLOUDFLARE_BASE_URL || "https://api.cloudflare.com/client/v4").replace(/\/+$/, "");
export const FREE_TEXT_MODEL = "@cf/google/gemma-4-26b-a4b-it";
export const FREE_IMAGE_MODEL = "@cf/black-forest-labs/flux-2-klein-4b";
export const FREE_NAME = "Cloudflare Free AI (drafts only)";

/* Cloudflare's published rates, checked 22 Dec 2026. Every reply also states its exact use, which is what gets counted. */
export const DAILY_ALLOWANCE = 10000, SAFE_LIMIT = 9500;
const RATE = { in: 9091 / 1e6, out: 27273 / 1e6, imageOut: 26.05, imageIn: 5.37 };
const MAX_OUT = 8192, PER_PICTURE = 1300, TILE = 512 * 512;
export const utcDay = (t = Date.now()) => { const d = new Date(t); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()); };

/* the most one request could use: held back before it is sent */
export const worstText = (messages, images) => (messages.reduce((n, m) => n + String(m.content).length, 0) / 2.5 + images.length * PER_PICTURE + 500) * RATE.in + MAX_OUT * RATE.out;
export const sizeFor = ({ w, h }) => { const r = w / h; return r > 1.2 ? { w: 1536, h: 1024 } : r < 0.83 ? { w: 1024, h: 1536 } : { w: 1024, h: 1024 }; };
export const worstImage = (aspect, refs) => { const s = sizeFor(aspect); return Math.ceil((s.w * s.h) / TILE) * RATE.imageOut + refs.length * RATE.imageIn; };

export const exhausted = (own) => new AiError("quota_exceeded", `Today's free Cloudflare allowance is used up${own ? " (the studio stops a little early to stay inside it)" : ""}. It starts again at 5:30 am India time. Nothing was charged, and the studio has not switched to a paid AI.`, { reason: "free_exhausted" });

function cfError(status, body) {
  const e = (body && Array.isArray(body.errors) && body.errors[0]) || (body && body.error) || {}, code = Number(e.code || e.internalCode) || null;
  const raw = redact(e.message || (typeof e === "string" ? e : "")).replace(/\b[a-f0-9]{32}\b/gi, "[account hidden]");
  const said = ` Cloudflare's exact error: ${raw ? `"${raw.slice(0, 300)}" ` : ""}(${[code, "HTTP " + status].filter(Boolean).join(", ")})`;
  const make = (app, reason, plain) => new AiError(app, plain + said, { detail: raw.slice(0, 500), reason, providerCode: code ? String(code) : null, httpStatus: status });
  if (code === 3036 || code === 4006 || /daily free allocation/i.test(raw)) { const x = exhausted(false); return Object.assign(x, { detail: raw.slice(0, 500), providerCode: String(code || ""), httpStatus: status }); }
  if (code === 5035 || /workers paid/i.test(raw)) return make("provider_model", "free_paid_only", "Cloudflare now wants a paid plan for this model, so the studio stopped. Nothing was charged.");
  if (/flagged|nsfw|safety|copyright/i.test(raw)) return make("refused", "safety", "The image provider's safety system declined this request.");
  if (status === 401 || code === 10000 || code === 9109) return make("provider_auth", "free_token", "Cloudflare didn't accept the account ID or API token. An admin should check them in Admin → Free AI.");
  if (status === 403) return make("provider_auth", "free_token", "This Cloudflare token isn't allowed to use Workers AI. It needs the Workers AI Read and Edit permissions.");
  if ([5007, 3042, 5028].includes(code) || status === 410) return make("provider_model", "free_model", "Cloudflare no longer offers this free model.");
  if (status === 404) return make("provider_auth", "free_token", "Cloudflare couldn't find this account. An admin should check the account ID in Admin → Free AI.");
  if (code === 3006 || status === 413) return make("prompt_too_large", "too_long", "The request is too large for the free AI.");
  if (status === 429) return make("rate_limited", "free_busy", "Cloudflare's free AI is busy. Wait a minute and try again.");
  if (status === 408 || status >= 500) return make("upstream_error", "free_down", "Cloudflare had a temporary problem. Try again.");
  return make("upstream_error", "free_other", "Cloudflare returned an error.");
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/* One request. Only "busy" (nothing was run) is tried once more. Timeouts are never repeated, because they may have used free units. */
async function send({ url, token, init, timeoutMs, signal, meter }) {
  for (let attempt = 0; ; attempt++) {
    if (signal && signal.aborted) throw new AiError("cancelled", "Stopped.");
    const ctl = new AbortController(), stop = () => ctl.abort(), timer = setTimeout(() => { ctl.timedOut = true; ctl.abort(); }, timeoutMs);
    if (signal) signal.addEventListener("abort", stop, { once: true });
    meter.attempts = (meter.attempts || 0) + 1;
    let res, buf;
    try { meter.sent = true; res = await fetch(url, { method: "POST", ...init, redirect: "error", headers: { ...(init.headers || {}), authorization: `Bearer ${token}` }, signal: ctl.signal }); buf = Buffer.from(await res.arrayBuffer()); }
    catch (_) { if (signal && signal.aborted) throw new AiError("cancelled", "Stopped."); throw new AiError(ctl.timedOut ? "timeout" : "upstream_unreachable", ctl.timedOut ? "Cloudflare took too long to answer." : "Cloudflare couldn't be reached.", { reason: "free_timeout" }); }
    finally { clearTimeout(timer); if (signal) signal.removeEventListener("abort", stop); }
    const ray = res.headers.get("cf-ray"); if (ray) meter.requestId = ray;
    const used = parseFloat(res.headers.get("cf-ai-neurons"));
    if (Number.isFinite(used) && used >= 0) meter.neurons = (meter.neurons || 0) + used;
    const type = res.headers.get("content-type") || "";
    if (res.ok && /^image\//.test(type)) return { bytes: buf };
    let body; try { body = JSON.parse(buf.toString("utf8")); } catch (_) { body = {}; }
    if (res.ok && body.success !== false) return { body };
    const err = cfError(res.status, body); if (ray) err.requestId = ray;
    if (res.status >= 400 && res.status < 500 && res.status !== 408) meter.refusedBeforeRun = true; /* Cloudflare turned it away: nothing was used */
    if (err.reason === "free_busy" && attempt < 1) { (meter.retryErrors ||= []).push(`free_busy ${res.status} ${err.providerCode || ""}`.trim()); meter.refusedBeforeRun = false; await wait(Number(process.env.CLOUDFLARE_RETRY_MS || 8000)); continue; }
    throw err;
  }
}
const num = (v) => (Number.isFinite(Number(v)) && v !== null && v !== undefined ? Math.round(Number(v)) : null);

export async function freeText({ account, token, messages, images = [], signal, meter }) {
  const msgs = messages.map((m, i) => (i !== messages.length - 1 || !images.length ? { role: m.role, content: m.content } : { role: m.role, content: [{ type: "text", text: m.content }, ...images.map((im) => ({ type: "image_url", image_url: { url: `data:${im.mime};base64,${im.b64}` } }))] }));
  const { body } = await send({ url: `${root()}/accounts/${account}/ai/v1/chat/completions`, token, timeoutMs: 180e3, signal, meter, init: { headers: { "content-type": "application/json" }, body: JSON.stringify({ model: FREE_TEXT_MODEL, messages: msgs, max_completion_tokens: MAX_OUT, chat_template_kwargs: { enable_thinking: false } }) } });
  const b = body && body.choices ? body : (body && body.result) || {}, u = b.usage || {};
  if (num(u.prompt_tokens) !== null) meter.usage = { input: num(u.prompt_tokens), output: num(u.completion_tokens) || 0, cached: num(u.prompt_tokens_details && u.prompt_tokens_details.cached_tokens), reasoning: num(u.completion_tokens_details && u.completion_tokens_details.reasoning_tokens) };
  if (meter.neurons === undefined) meter.neurons = Number.isFinite(u.neurons) ? u.neurons : meter.usage ? meter.usage.input * RATE.in + meter.usage.output * RATE.out : undefined;
  const ch = (b.choices || [])[0] || {};
  return { text: (ch.message && typeof ch.message.content === "string" && ch.message.content) || (typeof b.response === "string" ? b.response : ""), truncated: ch.finish_reason === "length" };
}

/* width and height from a PNG or JPEG header (references must be under 512 px a side) */
export function pictureSize(buf) {
  if (buf.length > 24 && buf.toString("latin1", 1, 4) === "PNG") return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
  if (buf[0] === 0xff && buf[1] === 0xd8) for (let i = 2; i + 9 < buf.length;) { if (buf[i] !== 0xff) { i++; continue; } const m = buf[i + 1]; if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { w: buf.readUInt16BE(i + 7), h: buf.readUInt16BE(i + 5) }; if (m === 0xff || (m >= 0xd0 && m <= 0xd9)) { i += m === 0xff ? 1 : 2; continue; } i += 2 + buf.readUInt16BE(i + 2); }
  return null;
}
const kind = (b) => (b[0] === 0x89 && b[1] === 0x50 ? "image/png" : b[0] === 0xff && b[1] === 0xd8 ? "image/jpeg" : b.toString("latin1", 0, 4) === "RIFF" ? "image/webp" : "");

export async function freeImage({ account, token, prompt, aspect, references = [], signal, meter }) {
  const refs = references.map((r) => ({ mime: r.mime, buf: Buffer.from(r.b64, "base64") }));
  for (const r of refs) { const s = pictureSize(r.buf); if (!s || s.w >= 512 || s.h >= 512) throw new AiError("image_rejected", "The free AI can only take small reference pictures (under 512 pixels a side). This one wasn't sent.", { reason: "image" }); }
  const s = sizeFor(aspect), fd = new FormData();
  fd.append("prompt", prompt); fd.append("width", String(s.w)); fd.append("height", String(s.h));
  refs.forEach((r, i) => fd.append(`input_image_${i}`, new Blob([r.buf], { type: r.mime }), `reference-${i}`));
  Object.assign(meter, { size: `${s.w}x${s.h}` });
  const out = await send({ url: `${root()}/accounts/${account}/ai/run/${FREE_IMAGE_MODEL}`, token, timeoutMs: 180e3, signal, meter, init: { body: fd } });
  const r = out.body && (out.body.result || out.body), buf = out.bytes || Buffer.from(String((r && r.image) || "").replace(/^data:[^,]*,/, ""), "base64");
  if (meter.neurons === undefined) meter.neurons = r && r.usage && Number.isFinite(r.usage.neurons) ? r.usage.neurons : worstImage(aspect, refs);
  const mime = kind(buf); if (!mime) throw new AiError("empty_image", "The image provider returned no image.");
  meter.images = 1;
  return { b64: buf.toString("base64"), mime };
}

/* ---------- the daily allowance ---------- */
export function createAllowance(db) {
  let held = 0; /* units set aside for requests running right now */
  const used = () => db.one("SELECT COALESCE(SUM(neurons),0) n FROM ai_log WHERE provider='cloudflare' AND ts>=?", utcDay()).n;
  const blocked = () => db.getSetting("free_ai_exhausted_day", null) === utcDay();
  const left = () => (blocked() ? 0 : Math.max(0, SAFE_LIMIT - used() - held));
  return {
    state() { const u = used(); return { used: Math.round(u * 10) / 10, left: Math.floor(left()), limit: SAFE_LIMIT, allowance: DAILY_ALLOWANCE, stoppedByCloudflare: blocked(), resetsAt: utcDay() + 864e5 }; },
    left,
    /* record(neurons) must run before the hold is released, so two requests can never both use the same units */
    async run(worst, { ignoreBlock = false } = {}, fn) {
      const room = ignoreBlock ? SAFE_LIMIT - used() - held : left();
      if (worst > room) throw exhausted(true);
      held += worst; try { return await fn(); } finally { held = Math.max(0, held - worst); }
    },
    markExhausted: () => db.setSetting("free_ai_exhausted_day", utcDay()),
    clear: () => db.setSetting("free_ai_exhausted_day", null),
  };
}
