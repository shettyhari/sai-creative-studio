/* Phase 5.1 — strict brand detection and brand integrity.
   Rule: if the user names a brand, only that brand's kit may be used. Never fall back silently. */
import { allowedColors } from "./quality.js";

const STOP = new Set(["the", "and", "of", "a", "an", "for", "by", "co", "company", "group", "pvt", "ltd", "inc", "llc"]);
export const norm = (s) => String(s || "").toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim();
const tokens = (s) => norm(s).split(" ").filter((t) => t && !STOP.has(t));
export const brandNames = (b) => [b.name, ...(b.aliases || [])].map(norm).filter(Boolean);

/* how similar two names are, 0..1 (shared meaningful words) */
export function nameSimilarity(a, b) {
  const A = new Set(tokens(a)), B = new Set(tokens(b));
  if (!A.size || !B.size) return 0;
  let n = 0; A.forEach((t) => { if (B.has(t)) n++; });
  return n / Math.max(A.size, B.size);
}

/* brand kits whose name or alias appears as whole words in the text */
export function findMentions(text, brands) {
  const t = ` ${norm(text)} `;
  const hits = [];
  for (const b of brands) {
    let best = null;
    for (const [i, n] of brandNames(b).entries()) if (n && t.includes(` ${n} `) && (!best || n.length > best.n.length)) best = { n, alias: i > 0 };
    if (best) hits.push({ brand: b, matched: best.n, viaAlias: best.alias });
  }
  /* drop a brand matched only through a shorter name contained in a longer matched name */
  return hits.filter((h) => !hits.some((o) => o !== h && o.matched.length > h.matched.length && ` ${o.matched} `.includes(` ${h.matched} `)));
}

/**
 * Decide the brand for a request. Returns either { brand, how } or { issue } (generation must stop and ask).
 * issue.kind: "missing" (named brand has no kit), "unsure" (close but not exact), "multiple", "conflict" (menu vs prompt), "choose" (nothing named, nothing selected)
 */
export function resolveBrandStrict({ plan, brands, prompt, selectedId, pickedId }) {
  const hits = findMentions(prompt, brands);
  const mentioned = plan && plan.brandMentioned ? plan.brandMentioned : null;
  const byId = (id) => brands.find((b) => b.id === id);
  if (pickedId) {
    const picked = byId(pickedId);
    if (hits.length && !hits.some((h) => h.brand.id === pickedId)) return { issue: { kind: "conflict", mentioned: hits[0].brand.name, candidates: [hits[0].brand, picked].map((b) => ({ id: b.id, name: b.name })) } };
    if (mentioned && !hits.length && !brandNames(picked).includes(norm(mentioned))) return { issue: { kind: "conflict", mentioned, candidates: [{ id: picked.id, name: picked.name }] } };
    return { brand: picked, how: "chosen by you in the brand menu" };
  }
  if (hits.length === 1) return { brand: hits[0].brand, how: hits[0].viaAlias ? `named in your prompt (alias “${hits[0].matched}”)` : "named in your prompt" };
  if (hits.length > 1) {
    const pref = plan && plan.brand && hits.find((h) => brandNames(h.brand).includes(norm(plan.brand)));
    if (pref) return { brand: pref.brand, how: "named in your prompt" };
    return { issue: { kind: "multiple", mentioned: hits.map((h) => h.brand.name).join(" and "), candidates: hits.map((h) => ({ id: h.brand.id, name: h.brand.name })) } };
  }
  if (mentioned) {
    const exact = brands.find((b) => brandNames(b).includes(norm(mentioned)));
    if (exact) return { brand: exact, how: "named in your prompt" };
    const near = brands.map((b) => ({ id: b.id, name: b.name, score: Math.max(...brandNames(b).map((n) => nameSimilarity(mentioned, n))) })).filter((x) => x.score >= 0.5).sort((a, b) => b.score - a.score);
    return { issue: { kind: near.length ? "unsure" : "missing", mentioned, candidates: near.slice(0, 3) } };
  }
  /* nothing named in the request */
  const sel = byId(selectedId);
  if (sel) return { brand: sel, how: "your currently selected brand (no brand was named in the prompt)" };
  if (brands.length === 1) return { brand: brands[0], how: "your only brand kit (no brand was named)" };
  return { issue: { kind: "choose", mentioned: null, candidates: brands.map((b) => ({ id: b.id, name: b.name })) } };
}

/* final gate: everything in a design must belong to the brand that was requested */
export function brandIntegrity(doc, brand, assets, extraSrcs = []) {
  const problems = [];
  const own = assets.filter((a) => a.brandId === brand.id);
  const logoSrcs = new Set(own.filter((a) => a.category === "logo").map((a) => a.data));
  const imgIds = new Set(own.map((a) => a.id));
  const okSrc = new Set([...own.map((a) => a.data), ...extraSrcs]);
  const cols = new Set(allowedColors(brand));
  if (!cols.has(String(doc.background).toLowerCase())) problems.push(`Background colour ${doc.background} is not a ${brand.name} colour.`);
  for (const e of doc.elements) {
    if (e.brandId && e.brandId !== brand.id) problems.push(`"${e.name || e.type}" belongs to a different brand.`);
    if (e.type === "logo" && e.brandLogo && !logoSrcs.has(e.src)) problems.push(`The logo is not ${brand.name}'s uploaded logo.`);
    if (e.type === "image" && !e.placeholder && e.assetId && !e.assetId.startsWith("att-") && !imgIds.has(e.assetId) && !okSrc.has(e.src)) problems.push(`"${e.name}" is not from ${brand.name}'s asset library.`);
    const c = e.type === "text" ? e.fill : e.type === "shape" && e.role !== "photo-ground" ? e.fill : null;
    if (c && c !== "none" && !cols.has(String(c).toLowerCase())) problems.push(`"${e.name || e.type}" uses ${c}, which is not a ${brand.name} colour.`);
  }
  return [...new Set(problems)];
}

/* remove any other brand's name or colours that might have leaked into text sent elsewhere (e.g. the ChatGPT prompt) */
export function foreignBrandLeaks(text, brand, brands) {
  const t = ` ${norm(text)} `; const own = new Set(allowedColors(brand));
  const leaks = [];
  for (const b of brands) {
    if (b.id === brand.id) continue;
    for (const n of brandNames(b)) if (n.length > 2 && t.includes(` ${n} `) && !brandNames(brand).some((m) => m.includes(n))) leaks.push(b.name);
    for (const c of [b.primaryColor, b.secondaryColor, ...(b.extraColors || [])]) if (c && !own.has(c.toLowerCase()) && text.toLowerCase().includes(c.toLowerCase())) leaks.push(`${b.name} colour ${c}`);
  }
  return [...new Set(leaks)];
}
