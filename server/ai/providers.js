/* Replaceable AI providers. Every adapter talks to the provider's official public API with the
   company's own API key. Nothing here simulates a result: if a call fails, the error is passed on.

   TEXT adapters:  complete({ key, model, messages, images, maxTokens, signal }) -> { text, truncated }
   IMAGE adapters: generate({ key, model, prompt, aspect:{w,h}, references, quality, signal }) -> { b64, mime }

   messages: [{ role: "user"|"assistant", content: string }] ending with a user message.
   images / references: [{ mime, b64 }] */

import { readUsage } from "./usage.js";

export class AiError extends Error {
  constructor(code, message, extra = {}) { super(message); this.code = code; Object.assign(this, extra); }
}

const base = (envName, dflt) => (process.env[envName] || dflt).replace(/\/+$/, "");

/* never let any part of a key reach a log or a screen, even when the provider repeats it in its message */
export const redact = (t) => String(t || "").replace(/\b(?:sk|rk|pk)-[\w*.\-]+/g, "[key hidden]").replace(/\bAIza[\w*\-]+/g, "[key hidden]").replace(/Bearer\s+\S+/gi, "Bearer [key hidden]");

/* meter (optional) collects what really happened: attempts, the errors behind each retry, and the provider's request number */
async function call(url, init, { timeoutMs, signal, retries = 1, map, meter }) {
  const note = (e) => { if (meter) (meter.retryErrors ||= []).push([e.reason || e.code, e.httpStatus, e.providerCode].filter(Boolean).join(" ")); };
  for (let attempt = 0; ; attempt++) {
    const ctl = new AbortController();
    const onAbort = () => ctl.abort(signal.reason);
    if (signal) { if (signal.aborted) throw new AiError("cancelled", "Stopped."); signal.addEventListener("abort", onAbort, { once: true }); }
    const timer = setTimeout(() => ctl.abort(new Error("timeout")), timeoutMs);
    let res, body, text;
    if (meter) meter.attempts = (meter.attempts || 0) + 1;
    try {
      res = await fetch(url, { ...init, signal: ctl.signal });
      text = await res.text();
    } catch (e) {
      if (signal && signal.aborted) throw new AiError("cancelled", "Stopped.");
      const timedOut = ctl.signal.reason && ctl.signal.reason.message === "timeout";
      const err = new AiError(timedOut ? "timeout" : "upstream_unreachable", timedOut ? "The AI provider took too long to answer." : "The AI provider couldn't be reached.", { reason: "timeout" });
      if (attempt < retries) { note(err); await new Promise((r) => setTimeout(r, 1500)); continue; }
      throw err;
    } finally { clearTimeout(timer); if (signal) signal.removeEventListener("abort", onAbort); }
    try { body = text ? JSON.parse(text) : {}; } catch (_) { body = { raw: text.slice(0, 300) }; }
    const requestId = res.headers.get("x-request-id") || res.headers.get("request-id") || null;
    if (meter && requestId) meter.requestId = requestId;
    if (res.ok) return body;
    const retryable = res.status === 429 || res.status === 529 || res.status >= 500;
    const err = map(res.status, body);
    err.httpStatus = res.status; if (requestId) err.requestId = requestId;
    if (retryable && attempt < retries && err.code !== "quota_exceeded") { note(err); await new Promise((r) => setTimeout(r, Math.min(65e3, err.retryAfterMs || 2000 * (attempt + 1)))); continue; }
    throw err;
  }
}

function commonError(status, msg, provider) {
  const m = String(msg || "").slice(0, 400);
  if (status === 401 || status === 403) return new AiError("provider_auth", `${provider} rejected the company API key. An admin should check it in Admin → AI settings.`, { detail: m });
  if (status === 429) return new AiError("rate_limited", `${provider} is busy or the company account hit its rate limit. Wait a minute and try again.`, { detail: m });
  if (status === 413) return new AiError("prompt_too_large", "The request is too large for the AI provider.", { detail: m });
  if (status === 529 || status >= 500) return new AiError("upstream_error", `${provider} had a temporary problem. Try again.`, { detail: m });
  return new AiError("upstream_error", `${provider} returned an error: ${m || "status " + status}`, { detail: m });
}

/* ================= TEXT ================= */
export const TEXT_PROVIDERS = {
  anthropic: {
    name: "Anthropic Claude",
    keyEnv: "ANTHROPIC_API_KEY",
    defaultModel: "claude-sonnet-5-5",
    defaultQuickModel: "claude-haiku-5-5",
    async complete({ key, model, messages, images = [], maxTokens = 16000, signal, meter }) {
      const msgs = messages.map((m, i) => {
        if (i !== messages.length - 1 || !images.length) return { role: m.role, content: m.content };
        return { role: m.role, content: [...images.map((im) => ({ type: "image", source: { type: "base64", media_type: im.mime, data: im.b64 } })), { type: "text", text: m.content }] };
      });
      const body = await call(`${base("ANTHROPIC_BASE_URL", "https://api.anthropic.com")}/v1/messages`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" },
        body: JSON.stringify({ model, max_tokens: maxTokens, messages: msgs }),
      }, { timeoutMs: 180e3, signal, meter, map: (s, b) => {
        const msg = b && b.error && b.error.message;
        if (s === 400 && /too long|too many tokens|exceed/i.test(msg || "")) return new AiError("prompt_too_large", "The brief and brand kit are too long for the AI model.");
        if (s === 400 && /credit balance/i.test(msg || "")) return new AiError("quota_exceeded", "The company Anthropic account has no credit left. An admin needs to add credit.");
        return commonError(s, msg, "Anthropic");
      } });
      if (meter) meter.usage = readUsage("anthropic", "text", body);
      const text = (body.content || []).filter((c) => c.type === "text").map((c) => c.text).join("");
      if (body.stop_reason === "refusal") throw new AiError("refused", "The AI declined this request. Try rewording the brief.");
      return { text, truncated: body.stop_reason === "max_tokens" };
    },
  },
  openai: {
    name: "OpenAI",
    keyEnv: "OPENAI_API_KEY",
    defaultModel: "gpt-5",
    defaultQuickModel: "gpt-5-mini",
    async complete({ key, model, messages, images = [], maxTokens = 16000, signal, meter }) {
      const msgs = messages.map((m, i) => {
        if (i !== messages.length - 1 || !images.length) return { role: m.role, content: m.content };
        return { role: m.role, content: [{ type: "text", text: m.content }, ...images.map((im) => ({ type: "image_url", image_url: { url: `data:${im.mime};base64,${im.b64}` } }))] };
      });
      const body = await call(`${base("OPENAI_BASE_URL", "https://api.openai.com")}/v1/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
        body: JSON.stringify({ model, messages: msgs, max_completion_tokens: maxTokens }),
      }, { timeoutMs: 180e3, signal, meter, map: (s, b) => openaiError(s, b) });
      if (meter) meter.usage = readUsage("openai", "text", body);
      const ch = (body.choices || [])[0] || {};
      if (ch.message && ch.message.refusal) throw new AiError("refused", "The AI declined this request. Try rewording the brief.");
      return { text: (ch.message && ch.message.content) || "", truncated: ch.finish_reason === "length" };
    },
  },
  gemini: {
    name: "Google Gemini",
    keyEnv: "GEMINI_API_KEY",
    defaultModel: "gemini-flash-latest",
    defaultQuickModel: "gemini-flash-lite-latest",
    listModels: listGeminiModels,
    async complete({ key, model, messages, images = [], maxTokens = 32768, signal, meter }) {
      const contents = messages.map((m, i) => ({
        role: m.role === "assistant" ? "model" : "user",
        parts: [{ text: m.content }, ...(i === messages.length - 1 ? images.map((im) => ({ inline_data: { mime_type: im.mime, data: im.b64 } })) : [])],
      }));
      const url = `${base("GEMINI_BASE_URL", "https://generativelanguage.googleapis.com")}/v1beta/models/${encodeURIComponent(model)}:generateContent`;
      const send = (max) => call(url, {
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify({ contents, generationConfig: { maxOutputTokens: max } }),
      }, { timeoutMs: 240e3, signal, meter, retries: 3, map: (s, b) => geminiError(s, b) });
      let body;
      try { body = await send(maxTokens); }
      catch (e) { if (e.code === "unsupported_param" && /output.?tokens/i.test(e.detail || e.message)) body = await send(8192); else throw e; }
      if (meter) meter.usage = readUsage("gemini", "text", body);
      if (body.promptFeedback && body.promptFeedback.blockReason) throw new AiError("refused", "The AI declined this request. Try rewording the brief.");
      const c = (body.candidates || [])[0] || {};
      if (c.finishReason === "SAFETY" || c.finishReason === "PROHIBITED_CONTENT") throw new AiError("refused", "The AI declined this request. Try rewording the brief.");
      const text = ((c.content && c.content.parts) || []).filter((p) => typeof p.text === "string" && !p.thought).map((p) => p.text).join("");
      return { text, truncated: c.finishReason === "MAX_TOKENS" };
    },
  },
};

/* OpenAI's own billing codes. App codes ("quota_exceeded" ...) stay as they were, because the studio's pages rely on them;
   "reason" is the exact cause and the message now carries OpenAI's own words. */
const OPENAI_BILLING = {
  credit_balance_exhausted: ["no_credit", "The OpenAI account has no API credit left. Add or claim credit in OpenAI → Billing."],
  organization_spend_limit_exceeded: ["org_spend_limit", "The OpenAI organisation has reached its spending limit. This is a limit in the settings, not an empty balance. Change it in OpenAI → Limits."],
  project_spend_limit_exceeded: ["project_spend_limit", "The OpenAI project has reached its spending limit. This is a limit in the settings, not an empty balance. Change it in the project's Limits page."],
  api_key_spend_limit_exceeded: ["key_spend_limit", "This API key has reached its own monthly spending limit. This is a limit in the settings, not an empty balance. Change it in OpenAI → API keys."],
  organization_usage_limit_exceeded: ["usage_limit", "The OpenAI organisation has reached the usage limit OpenAI approved for it. Ask for a higher limit in OpenAI → Limits."],
  billing_hard_limit_reached: ["org_spend_limit", "The OpenAI account has reached its billing hard limit. Change it in OpenAI → Limits."],
  billing_not_active: ["billing_inactive", "Billing isn't active on the OpenAI account. Finish the set-up in OpenAI → Billing."],
};
function openaiError(s, b) {
  const e = (b && b.error && typeof b.error === "object" && b.error) || {};
  const raw = redact(e.message), code = String(e.code || ""), type = String(e.type || "");
  const said = ` OpenAI's exact error: ${raw ? `"${raw.slice(0, 300)}" ` : ""}(${[code || type, "HTTP " + s].filter(Boolean).join(", ")})`;
  const make = (appCode, reason, plain, extra = {}) => new AiError(appCode, plain + said, { detail: raw.slice(0, 500), reason, providerCode: code || type || null, ...extra });
  /* keep what the provider actually said: safety categories, codes and the request id are needed to explain a decline */
  const cats = ((/safety_violations=\[([^\]]*)\]/i.exec(raw) || [])[1] || "").split(/\s*,\s*/).filter(Boolean);
  if (code === "content_policy_violation" || code === "moderation_blocked" || /safety system|content policy|safety_violations/i.test(raw)) return new AiError("refused", `The image provider's safety system declined this request${cats.length ? ` (flagged: ${cats.join(", ")})` : ""}.`, { detail: raw.slice(0, 500), categories: cats, providerCode: code, reason: "safety" });
  if (Object.hasOwn(OPENAI_BILLING, code)) return make("quota_exceeded", ...OPENAI_BILLING[code]);
  /* speed limits first: their wording can mention billing pages, but they are not a credit problem */
  if (s === 429 && (["rate_limit_exceeded", "slow_down"].includes(code) || /^(rate limit|request too large)/i.test(raw))) return make("rate_limited", "rate_limit", "OpenAI is receiving requests too quickly from this account. Wait a minute and try again. This is not a credit problem.");
  if (code === "insufficient_quota" || type === "insufficient_quota" || /quota|billing|credit balance/i.test(raw)) return make("quota_exceeded", "billing_unspecified", "OpenAI stopped this request for a billing reason: no credit left, or a spending limit was reached. OpenAI didn't say which one. Check Billing, then Limits.");
  if (code === "model_not_found" || s === 404 || (s === 400 && /model/i.test(e.param || "")) || (s === 403 && /access to (the )?model/i.test(raw))) return make("provider_model", "model", "The chosen AI model isn't available to the company's OpenAI account. Check the model name in Admin → AI settings.");
  if (code === "context_length_exceeded") return make("prompt_too_large", "too_long", "The brief and brand kit are too long for the AI model.");
  if (code === "unsupported_country_region_territory") return make("provider_auth", "region", "OpenAI doesn't accept requests from this country or region.");
  if (s === 403 && /verif/i.test(raw)) return make("provider_auth", "unverified", "OpenAI requires the company organization to be verified before using this model. An admin can do this in the OpenAI dashboard.");
  if (s === 401 && code !== "invalid_api_key" && /organi[sz]ation|project/i.test(code + " " + raw)) return make("provider_auth", "org_mismatch", "OpenAI rejected the company API key because it doesn't match the organisation or project.");
  if (s === 401) return make("provider_auth", "invalid_key", "OpenAI rejected the company API key. An admin should check it in Admin → AI settings.");
  if (s === 403) return make("provider_auth", "permission", "OpenAI says this API key isn't allowed to do this. An admin should check the key's permissions in the OpenAI dashboard.");
  /* OpenAI's own image errors (invalid_image, image_parse_error, unsupported_image_media_type, …) are shown as they are */
  if (s === 400 && (/image/i.test(code) || /image|mime|media type|file format/i.test(raw)) && !/size|aspect|quality/i.test(e.param || "")) return new AiError("image_rejected", `OpenAI couldn't read one of the images: ${String(raw || code).slice(0, 300)}`, { detail: `${code} ${raw}`.trim(), providerCode: code || null, reason: "image" });
  if (s === 429) return make("rate_limited", "rate_limit", "OpenAI is busy or limiting this account. Wait a minute and try again.");
  if (s === 413) return make("prompt_too_large", "too_long", "The request is too large for OpenAI.");
  if (s >= 500) return make("upstream_error", "provider_down", "OpenAI had a temporary problem. Try again.");
  return make("upstream_error", "other", "OpenAI returned an error.");
}
function geminiError(s, b) {
  const e = (b && b.error) || {};
  const msg = String(e.message || "");
  const details = Array.isArray(e.details) ? e.details : [];
  const FIND = ' In Admin → AI settings, click "Find available models".';
  if ((s === 400 || s === 403) && /API key/i.test(msg)) return new AiError("provider_auth", "Google rejected the company Gemini API key. An admin should check it in Admin → AI settings.", { detail: msg });
  if (s === 429) {
    const qf = details.find((d) => /QuotaFailure/.test(d["@type"] || ""));
    const ids = ((qf && qf.violations) || []).map((v) => v.quotaId || "").join(" ");
    const ri = details.find((d) => /RetryInfo/.test(d["@type"] || ""));
    const delay = ri ? parseFloat(ri.retryDelay) : NaN;
    if (/limit:\s*0\b/.test(msg)) return new AiError("quota_exceeded", "This Gemini API key has no quota for this model (Google reports a limit of 0 — the free tier doesn't include it)." + FIND, { detail: msg, zeroQuota: true });
    if (/PerDay/i.test(ids) || /per.?day/i.test(msg)) return new AiError("quota_exceeded", "This Gemini API key has used up today's quota for this model. Google resets it at midnight Pacific time (1:30 pm India time).", { detail: msg });
    return new AiError("rate_limited", "Google Gemini is limiting how fast this API key can send requests (free-tier keys allow only a few per minute). Wait a minute and try again.", { detail: msg, retryAfterMs: Number.isFinite(delay) ? Math.ceil(delay * 1000) + 500 : 15000 });
  }
  if (s === 400 && /aspect.?ratio|image.?config|output.?tokens/i.test(msg)) return new AiError("unsupported_param", msg, { detail: msg });
  if (s === 400 && /response.?modalit|does not support.*image|image generation is not/i.test(msg)) return new AiError("provider_model", `This model can't create images: ${msg}` + FIND, { detail: msg, notImage: true });
  if (s === 404 || /no longer available|not found|is not supported for|deprecated|not available/i.test(msg)) return new AiError("provider_model", `Google says this model isn't available to the company API key: ${msg}` + FIND, { detail: msg });
  if (s === 403) return new AiError("provider_auth", `Google refused the request: ${msg}`, { detail: msg });
  return commonError(s, msg, "Google Gemini");
}

/* ---- Gemini model discovery: what this API key can actually use ---- */
async function listGeminiModels({ key, signal }) {
  const root = base("GEMINI_BASE_URL", "https://generativelanguage.googleapis.com");
  const out = []; let token = "";
  for (let page = 0; page < 10; page++) {
    const body = await call(`${root}/v1beta/models?pageSize=1000${token ? "&pageToken=" + encodeURIComponent(token) : ""}`, { method: "GET", headers: { "x-goog-api-key": key } }, { timeoutMs: 30e3, signal, map: geminiError });
    out.push(...(body.models || []));
    if (!body.nextPageToken) break; token = body.nextPageToken;
  }
  return out.map((m) => ({ id: String(m.name || "").replace(/^models\//, ""), displayName: m.displayName || "", methods: m.supportedGenerationMethods || [], outputTokenLimit: m.outputTokenLimit || 0 }));
}
const gver = (id) => { const m = /gemini-(\d+)(?:\.(\d+))?/.exec(id) || /imagen-(\d+)(?:\.(\d+))?/.exec(id); return m ? Number(m[1]) * 100 + Number(m[2] || 0) : 0; };
const unstable = (id) => /preview|exp|experimental/i.test(id);
const NOT_TEXT = /image|tts|audio|embed|live|native|vision|aqa|robotics|computer.?use|learnlm|gemma|nano|veo|imagen|lyria|thinking|deep.?research/i;
function byScore(list, score) { return list.map((m) => ({ m, s: score(m.id) })).sort((a, b) => { for (let i = 0; i < a.s.length; i++) if (a.s[i] !== b.s[i]) return b.s[i] - a.s[i]; return 0; }).map((x) => x.m.id); }
/* ranked candidates, best first; probing decides the final pick */
export function rankGeminiModels(models) {
  const text = models.filter((m) => m.methods.includes("generateContent") && /^gemini-/.test(m.id) && !NOT_TEXT.test(m.id));
  const tier = (id, quick) => (/flash-lite/.test(id) ? (quick ? 3 : 2) : /flash/.test(id) ? (quick ? 2 : 3) : /pro/.test(id) ? 1 : 0);
  const brain = byScore(text, (id) => [unstable(id) ? 0 : 1, tier(id, false), gver(id), /latest/.test(id) ? 0 : 1]);
  const quick = byScore(text, (id) => [unstable(id) ? 0 : 1, tier(id, true), gver(id), /latest/.test(id) ? 0 : 1]);
  const imgs = models.filter((m) => (/^gemini-/.test(m.id) && /image/i.test(m.id) && m.methods.includes("generateContent")) || (/^imagen-/.test(m.id) && m.methods.includes("predict")));
  const image = byScore(imgs, (id) => [/^gemini-/.test(id) ? 1 : 0, unstable(id) ? 0 : 1, gver(id), /pro/.test(id) ? 0 : 1]);
  return { brain, quick, image };
}
const noAspect = new Set(); /* models that rejected an aspect-ratio setting */

/* ================= IMAGES ================= */
function openaiSize({ w, h }) { const r = w / h; return r > 1.2 ? "1536x1024" : r < 0.83 ? "1024x1536" : "1024x1024"; }
function ratioName({ w, h }) {
  const opts = [["1:1", 1], ["3:2", 1.5], ["2:3", 2 / 3], ["4:3", 4 / 3], ["3:4", 0.75], ["16:9", 16 / 9], ["9:16", 9 / 16], ["4:5", 0.8], ["5:4", 1.25]];
  const r = w / h; return opts.reduce((a, b) => (Math.abs(Math.log(b[1] / r)) < Math.abs(Math.log(a[1] / r)) ? b : a))[0];
}

export const IMAGE_PROVIDERS = {
  openai: {
    name: "OpenAI Images",
    keyEnv: "OPENAI_API_KEY",
    defaultModel: "gpt-image-1",
    qualities: ["low", "medium", "high"],
    async generate({ key, model, prompt, aspect, references = [], quality = "medium", signal, meter }) {
      const root = base("OPENAI_BASE_URL", "https://api.openai.com");
      const size = openaiSize(aspect);
      const isDalle = /^dall-e/.test(model);
      let body;
      if (references.length && !isDalle) {
        const fd = new FormData();
        fd.append("model", model); fd.append("prompt", prompt); fd.append("size", size); fd.append("quality", quality); fd.append("n", "1");
        references.slice(0, 4).forEach((r, i) => fd.append("image[]", new Blob([Buffer.from(r.b64, "base64")], { type: r.mime }), `reference-${i + 1}.${r.mime.split("/")[1] || "png"}`));
        body = await call(`${root}/v1/images/edits`, { method: "POST", headers: { authorization: `Bearer ${key}` }, body: fd }, { timeoutMs: 300e3, signal, meter, retries: 0, map: openaiError }); /* retries are decided by the studio's recovery logic, so every image call is counted */
      } else {
        const payload = isDalle ? { model, prompt, size: "1024x1024", n: 1, response_format: "b64_json" } : { model, prompt, size, quality, n: 1 };
        body = await call(`${root}/v1/images/generations`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${key}` }, body: JSON.stringify(payload) }, { timeoutMs: 300e3, signal, meter, retries: 0, map: openaiError }); /* retries are decided by the studio's recovery logic, so every image call is counted */
      }
      if (meter) { meter.usage = readUsage("openai", "image", body); meter.size = isDalle ? "1024x1024" : size; meter.quality = isDalle ? null : quality; meter.images = (body.data || []).filter((x) => x && x.b64_json).length; }
      const d = (body.data || [])[0];
      if (!d || !d.b64_json) throw new AiError("empty_image", "The image provider returned no image.");
      return { b64: d.b64_json, mime: `image/${body.output_format || "png"}` };
    },
  },
  gemini: {
    name: "Google Gemini image",
    keyEnv: "GEMINI_API_KEY",
    defaultModel: "gemini-2.5-flash-image",
    qualities: [],
    listModels: listGeminiModels,
    async generate({ key, model, prompt, aspect, references = [], signal, meter }) {
      const root = base("GEMINI_BASE_URL", "https://generativelanguage.googleapis.com");
      const headers = { "content-type": "application/json", "x-goog-api-key": key };
      if (/^imagen-/i.test(model)) { /* Imagen models use the :predict method */
        const r = aspect.w / aspect.h, ar = [["1:1", 1], ["3:4", 0.75], ["4:3", 4 / 3], ["9:16", 9 / 16], ["16:9", 16 / 9]].reduce((a, b) => (Math.abs(Math.log(b[1] / r)) < Math.abs(Math.log(a[1] / r)) ? b : a))[0];
        const body = await call(`${root}/v1beta/models/${encodeURIComponent(model)}:predict`, { method: "POST", headers, body: JSON.stringify({ instances: [{ prompt }], parameters: { sampleCount: 1, aspectRatio: ar } }) }, { timeoutMs: 300e3, signal, meter, retries: 2, map: geminiError });
        if (meter) meter.usage = readUsage("gemini", "image", body);
        const p = (body.predictions || [])[0];
        if (!p || !p.bytesBase64Encoded) throw new AiError("refused", "The image request was declined by the provider's safety rules. Try rewording the brief.");
        return { b64: p.bytesBase64Encoded, mime: p.mimeType || "image/png" };
      }
      const ratio = ratioName(aspect);
      const framed = `${prompt}\n\nFRAME: compose this image for a ${ratio} (width:height) frame. Keep the main subject comfortably inside the frame with space on every side, because the layout crops the photo to fit.`;
      const parts = [{ text: framed }, ...references.slice(0, 3).map((r) => ({ inline_data: { mime_type: r.mime, data: r.b64 } }))];
      const send = (withRatio) => call(`${root}/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
        method: "POST", headers,
        body: JSON.stringify({ contents: [{ role: "user", parts }], generationConfig: withRatio ? { responseModalities: ["TEXT", "IMAGE"], imageConfig: { aspectRatio: ratio } } : { responseModalities: ["TEXT", "IMAGE"] } }),
      }, { timeoutMs: 300e3, signal, meter, retries: 2, map: geminiError });
      let body;
      if (noAspect.has(model)) body = await send(false);
      else {
        try { body = await send(true); }
        catch (e) { if (e.code !== "unsupported_param") throw e; noAspect.add(model); body = await send(false); /* the layout engine crops to the frame, never stretches */ }
      }
      if (meter) meter.usage = readUsage("gemini", "image", body);
      const c = (body.candidates || [])[0] || {};
      const img = ((c.content && c.content.parts) || []).map((p) => p.inlineData || p.inline_data).find(Boolean);
      if (!img) {
        if (c.finishReason && c.finishReason !== "STOP") throw new AiError("refused", "The image request was declined by the provider's safety rules. Try rewording the brief.");
        throw new AiError("empty_image", "The image provider returned no image.");
      }
      return { b64: img.data, mime: img.mimeType || img.mime_type || "image/png" };
    },
  },
};
