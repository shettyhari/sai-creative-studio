/* AI usage and cost records. Works for every brand, person and model: nothing here names a brand.
   Token numbers come only from what the provider reports in its reply. When it reports nothing, the value stays
   empty ("not reported") — it is never guessed. Cost = reported tokens x list price, worked out when the call is made. */

const n = (v) => (Number.isFinite(Number(v)) && v !== null && v !== undefined && v !== "" ? Math.max(0, Math.round(Number(v))) : null);
const sub = (a, ...b) => Math.max(0, b.reduce((x, y) => x - (y || 0), a || 0));

/* ---------- reading each provider's usage block ---------- */
/* input always means ALL input tokens, cached ones included */
export function readUsage(provider, kind, body) {
  const b = body || {};
  if (provider === "openai" && b.usage) {
    const u = b.usage;
    if (kind === "image") {
      if (n(u.input_tokens) === null && n(u.output_tokens) === null) return null;
      const d = u.input_tokens_details || {}, o = u.output_tokens_details || {}, cd = d.cached_tokens_details || {};
      return { input: n(u.input_tokens), output: n(u.output_tokens), cached: n(d.cached_tokens), imageInput: n(d.image_tokens), imageOutput: n(o.image_tokens), cachedImage: n(cd.image_tokens) };
    }
    if (n(u.prompt_tokens) === null && n(u.completion_tokens) === null) return null;
    const p = u.prompt_tokens_details || {}, c = u.completion_tokens_details || {};
    return { input: n(u.prompt_tokens), output: n(u.completion_tokens), cached: n(p.cached_tokens), cacheWrite: n(p.cache_write_tokens), reasoning: n(c.reasoning_tokens) };
  }
  if (provider === "anthropic" && b.usage) {
    const u = b.usage, r = n(u.cache_read_input_tokens), w = n(u.cache_creation_input_tokens);
    if (n(u.input_tokens) === null) return null;
    return { input: n(u.input_tokens) + (r || 0) + (w || 0), output: n(u.output_tokens), cached: r, cacheWrite: w };
  }
  if (provider === "gemini" && b.usageMetadata) {
    const u = b.usageMetadata, t = n(u.thoughtsTokenCount);
    if (n(u.promptTokenCount) === null) return null;
    return { input: n(u.promptTokenCount), output: (n(u.candidatesTokenCount) || 0) + (t || 0), cached: n(u.cachedContentTokenCount), reasoning: t };
  }
  return null;
}

/* ---------- prices: US dollars per 1 million tokens ---------- */
/* OpenAI list prices, checked 22 Dec 2026. An admin can change them or add other models in Admin -> AI usage and cost. */
export const PRICES_CHECKED = "22 Dec 2026";
export const LIST_PRICES = {
  "gpt-6.2-sol": { input: 2, cached: 0.1, cacheWrite: 2.5, output: 10, maxInput: 272000 },
  "gpt-5.4-mini": { input: 0.75, cached: 0.075, output: 4.5 },
  "gpt-image-2.5-flare": { input: 5, cached: 1.25, imageInput: 8, cachedImage: 2, output: 30 },
};
export const PRICE_FIELDS = ["input", "cached", "cacheWrite", "imageInput", "output"];
export const baseModel = (m) => String(m || "").replace(/-\d{4}-\d{2}-\d{2}$/, "");
export function priceFor(model, custom) {
  const k = baseModel(model), own = custom && Object.hasOwn(custom, k) ? custom[k] : null, list = Object.hasOwn(LIST_PRICES, k) ? LIST_PRICES[k] : null;
  return own ? { ...(list || {}), ...own } : list;
}
export function cleanPrices(input) {
  const out = {};
  for (const [m, p] of Object.entries(input && typeof input === "object" ? input : {}).slice(0, 50)) {
    const k = baseModel(String(m).trim().slice(0, 100)); if (!/^[\w.\-:/@]+$/.test(k) || ["__proto__", "constructor", "prototype"].includes(k)) continue;
    const q = {}; for (const f of PRICE_FIELDS) { const v = p && p[f]; if (v !== "" && v !== null && v !== undefined && Number.isFinite(Number(v)) && Number(v) >= 0 && Number(v) <= 10000) q[f] = Number(v); }
    if (q.input !== undefined && q.output !== undefined) out[k] = q;
  }
  return out;
}
/* null = can't be worked out (no tokens reported, or no price known) */
export function costOf(kind, u, p) {
  if (!u || !p || u.input === null || u.output === null || !Number.isFinite(p.input) || !Number.isFinite(p.output)) return null;
  if (p.maxInput && u.input > p.maxInput) return null; /* a different long-prompt price applies */
  const cachedP = p.cached ?? p.input, M = 1e6;
  if (kind === "image") {
    const imgIn = u.imageInput || 0, cImg = Math.min(imgIn, u.cachedImage || 0), cTxt = Math.min(sub(u.input, imgIn), sub(u.cached || 0, cImg));
    const txt = sub(u.input, imgIn, cTxt), out = u.imageOutput ?? u.output;
    return (txt * p.input + cTxt * cachedP + (imgIn - cImg) * (p.imageInput ?? p.input) + cImg * (p.cachedImage ?? cachedP) + out * p.output) / M;
  }
  const c = Math.min(u.input, u.cached || 0), w = Math.min(u.input - c, u.cacheWrite || 0);
  return (sub(u.input, c, w) * p.input + c * cachedP + w * (p.cacheWrite ?? p.input) + u.output * p.output) / M;
}

/* ---------- which brand a request was for: exactly one brand kit named in it, otherwise unknown ---------- */
export function brandInText(text, brands) {
  const t = " " + String(text || "").toLowerCase() + " ";
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const hits = brands.filter((b) => b.name && b.name.trim().length > 2 && new RegExp(`[^\\p{L}\\p{N}]${esc(b.name.trim().toLowerCase())}[^\\p{L}\\p{N}]`, "u").test(t));
  const top = hits.filter((b) => !hits.some((o) => o !== b && o.name.length > b.name.length && o.name.toLowerCase().includes(b.name.trim().toLowerCase())));
  return top.length === 1 ? top[0].id : null;
}

/* ---------- which creative a call belongs to ---------- */
/* The studio's pages don't send a creative's number with each AI call, so calls are matched by person and time:
   the creative that person had started most recently. A call naming another brand is never put on that creative. */
const SLACK = 1500, AFTER_SAVE = 5 * 60e3, OPEN_FOR = 60 * 60e3;
export function matchCalls(calls, runs) {
  const by = new Map();
  for (const r of runs) { if (!by.has(r.user_id)) by.set(r.user_id, []); by.get(r.user_id).push(r); }
  for (const l of by.values()) l.sort((a, b) => a.at - b.at);
  return calls.map((c) => {
    if (c.app === "test") return null;
    const list = by.get(c.user_id) || [], t = c.started_at ?? c.ts - (c.ms || 0);
    let lo = 0, hi = list.length; while (lo < hi) { const m = (lo + hi) >> 1; if (list[m].at - SLACK <= t) lo = m + 1; else hi = m; }
    for (let i = lo - 1, k = 0; i >= 0 && k < 6; i--, k++) {
      const r = list[i]; if (t > Math.max((r.saved_at || r.at) + AFTER_SAVE, r.at + OPEN_FOR)) { if (c.brand_id) continue; return null; }
      if (!c.brand_id || !r.brand_id || c.brand_id === r.brand_id) return r;
    }
    return null;
  });
}

/* ---------- plain-English advice for each kind of problem ---------- */
export const ADVICE = {
  no_credit: ["No credit left", "Open platform.openai.com → Billing. Claim or add credit in the same organisation as the studio's API key."],
  org_spend_limit: ["Organisation spending limit reached", "Open platform.openai.com → Limits. Raise the organisation's spending limit or wait for the monthly reset. Adding credit will not help."],
  project_spend_limit: ["Project spending limit reached", "Open the project's Limits page on platform.openai.com. Raise that project's limit or wait for the monthly reset. Adding credit will not help."],
  key_spend_limit: ["This API key's spending limit reached", "Open platform.openai.com → API keys. Raise that key's monthly limit or wait for next month. Adding credit will not help."],
  usage_limit: ["OpenAI's approved usage limit reached", "Open platform.openai.com → Limits and request a higher approved limit."],
  billing_inactive: ["Billing isn't active", "Open platform.openai.com → Billing and finish the billing set-up."],
  billing_unspecified: ["Billing problem (OpenAI didn't say which)", "Open platform.openai.com. Check Billing for the credit balance first, then Limits for a spending limit."],
  rate_limit: ["Too many requests too quickly", "Wait a minute and try again. This is not a credit problem."],
  invalid_key: ["API key not accepted", "In Admin → AI settings, paste a working key from the organisation that has your credit."],
  org_mismatch: ["The key and organisation don't match", "Use a key created in the same organisation that has your credit."],
  permission: ["The key isn't allowed to do this", "Open platform.openai.com → API keys and check this key's permissions."],
  unverified: ["Organisation needs verification", "Open platform.openai.com → Settings → Organization and complete verification."],
  region: ["Country or region not supported", "OpenAI refused the request because of where the server is."],
  model: ["AI model not available", "In Admin → AI settings, check the model name, and check the key's organisation can use it."],
  provider_down: ["OpenAI had a temporary problem", "Try again in a few minutes."],
  timeout: ["OpenAI took too long or couldn't be reached", "Check the internet connection and try again."],
  free_exhausted: ["Today's free allowance is used up", "Wait until 5:30 am India time, or an admin can choose OpenAI. Nothing was charged."],
  free_token: ["Cloudflare connection not accepted", "In Admin → Free AI, check the account ID and token."],
  free_paid_only: ["Cloudflare wants a paid plan for this model", "The studio stopped. Do not upgrade unless you want to pay."],
  free_model: ["Free model not available", "Cloudflare has changed or removed this model."],
  free_busy: ["Cloudflare's free AI is busy", "Wait a minute and try again."],
  free_down: ["Cloudflare had a temporary problem", "Try again in a few minutes."],
  free_timeout: ["Cloudflare took too long or couldn't be reached", "Check the internet connection and try again."],
  safety: ["Declined by the safety system", "Reword the brief."],
};
const OLD_CODES = { quota_exceeded: "billing_unspecified", rate_limited: "rate_limit", provider_auth: "invalid_key", provider_model: "model", timeout: "timeout", upstream_unreachable: "timeout", refused: "safety" };
export const reasonOf = (row) => row.reason || OLD_CODES[/^[a-z_]+/.exec(row.error || "")?.[0]] || null;

/* the advice above is written for OpenAI; for another provider only the plain title is used */
const adviceFor = (c) => { const a = ADVICE[reasonOf(c)]; if (!a) return ["Other problem", ""]; if (c.provider === "openai" || c.provider === "cloudflare") return a; const who = { gemini: "Google Gemini", anthropic: "Anthropic" }[c.provider] || "AI provider"; return [a[0].replace(/\(OpenAI didn't say which\)/, `(${who})`).replace(/OpenAI/g, who), ""]; };

/* ---------- the usage report ---------- */
export function buildReport(db, { from = 0, to = Infinity } = {}) {
  const calls = db.all("SELECT * FROM ai_log WHERE ts>=? AND ts<=? ORDER BY ts", from, Math.min(to, 8.64e15));
  const runs = db.all("SELECT * FROM ai_runs");
  const users = new Map(db.all("SELECT id,name,email FROM users").map((u) => [u.id, u]));
  const brands = new Map(db.all("SELECT id, json_extract(data,'$.name') name FROM records WHERE store='brands'").map((b) => [b.id, b.name]));
  for (const r of runs) if (r.brand_id && !brands.has(r.brand_id)) brands.set(r.brand_id, (r.brand_name || "Deleted brand") + " (deleted)");
  const matched = matchCalls(calls, runs);
  const blank = (key, label, extra = {}) => ({ key, label, textCalls: 0, images: 0, failed: 0, retries: 0, input: 0, cached: 0, output: 0, reasoning: 0, seconds: 0, cost: 0, withTokens: 0, withCost: 0, noTokens: 0, noCost: 0, metered: 0, ...extra });
  const add = (g, c) => {
    if (c.ok) { if (c.kind === "image") g.images += c.images ?? 1; else g.textCalls++; } else g.failed++;
    if (c.attempts !== null) g.metered++;
    g.retries += Math.max(0, (c.attempts || 1) - 1); g.seconds += (c.ms || 0) / 1000;
    if (c.input_tokens !== null) { g.withTokens++; g.input += c.input_tokens; g.cached += c.cached_tokens || 0; g.output += c.output_tokens || 0; g.reasoning += c.reasoning_tokens || 0; }
    else if (c.ok) g.noTokens++;
    if (c.cost_usd !== null) { g.withCost++; g.cost += c.cost_usd; } else if (c.ok) g.noCost++;
  };
  const groups = { creative: new Map(), brand: new Map(), employee: new Map(), model: new Map() }, total = blank("total", "Total");
  const put = (g, key, label, c, extra) => { const m = groups[g]; if (!m.has(key)) m.set(key, blank(key, label, extra)); add(m.get(key), c); };
  calls.forEach((c, i) => {
    const r = matched[i], bid = (r && r.brand_id) || c.brand_id, u = users.get(c.user_id), who = u ? u.name : c.user_id ? "Removed person" : "The server";
    add(total, c);
    const other = c.app === "test" ? ["test", "Connection tests"] : ["none", "Not matched to a creative"];
    put("creative", r ? r.run_id : other[0], r ? r.title || "Untitled creative" : other[1], c, r ? { at: r.at, brand: brands.get(r.brand_id) || "", person: who, deleted: !!r.deleted } : {});
    put("brand", bid || other[0], bid ? brands.get(bid) || "Unknown brand" : c.app === "test" ? other[1] : "Brand not known", c);
    put("employee", c.user_id || "server", who, c, { email: u ? u.email : "" });
    put("model", c.model || "?", c.model || "Not recorded", c, { kind: c.kind, provider: c.provider });
  });
  const list = (g, f) => [...groups[g].values()].sort(f || ((a, b) => b.cost - a.cost || b.textCalls + b.images - a.textCalls - a.images));
  const errors = calls.filter((c) => !c.ok).slice(-25).reverse().map((c) => { const a = adviceFor(c); return { ts: c.ts, person: users.get(c.user_id)?.name || "The server", kind: c.kind, model: c.model, title: a[0], advice: a[1], message: c.error || "", providerCode: c.provider_code || null, httpStatus: c.http_status || null, requestId: c.request_id || null, exact: c.attempts !== null }; });
  const creative = list("creative", (a, b) => (b.at || 0) - (a.at || 0));
  return { total, creative: creative.slice(0, 200), creativeCount: creative.filter((x) => x.at).length, brand: list("brand"), employee: list("employee"), model: list("model"), errors };
}

/* the most recent call for each kind: used to show a warning while the connection is failing */
export function currentProblem(db, using = {}) {
  for (const kind of ["text", "image"]) {
    const c = db.one("SELECT * FROM ai_log WHERE kind=? AND (? IS NULL OR provider=?) AND (ok=1 OR reason IS NOT NULL OR error GLOB 'quota_exceeded*' OR error GLOB 'provider_*' OR error GLOB 'rate_limited*') ORDER BY ts DESC, id DESC LIMIT 1", kind, using[kind] || null, using[kind] || null);
    if (!c || c.ok) continue; const k = reasonOf(c); if (!ADVICE[k] || k === "safety") continue;
    return { ts: c.ts, kind, title: adviceFor(c)[0], advice: adviceFor(c)[1], message: c.error, exact: c.attempts !== null };
  }
  return null;
}
