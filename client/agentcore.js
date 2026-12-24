/* Master Creative Agent: understands a free-text request, finds the brand, routes the task and runs the workflow.
   Every AI step is a real call to Claude through the artifact's `sample` capability. */
import { clamp } from "./shared.jsx";
import { ensureFonts, drawDoc } from "./layout.jsx";
import { CONCEPTS, STYLES, conceptOrder, buildGeneratePrompt, buildRevisionPrompt, buildAdaptPrompt, validateDesign } from "./ai.js";
import { polish, imageTone } from "./quality.js";
import { cleanCopy } from "./copyclean.js";

import { prepareAiImage, dataToBlob } from "./aiimage.js";
export { dataToBlob };
/* any stored image may be sent: an AI-safe copy (format, size, compression) is made just before sending */
export const SENDABLE = /^data:image\//;
export async function imageLimit(sample) { const lim = await sample.limits().catch(() => null); return (lim && lim.images && lim.images.maxCount) || 0; }
const crit = (q) => q.issues.filter((i) => i.level === "critical").length;
const str = (v, n = 300) => (typeof v === "string" ? v.trim().slice(0, n) : "");

export async function brandLogos(brand, assets) {
  if (!brand) return [];
  const out = [];
  for (const slot of ["primary", "secondary"]) {
    const a = brand.logos[slot] && assets.find((x) => x.id === brand.logos[slot]);
    if (a) out.push({ slot, data: a.data, w: a.w || 1, h: a.h || 1, tone: (await imageTone(a.data)).tone });
  }
  return out;
}
const fontsFor = (brand) => [brand.primaryFont, brand.secondaryFont].flatMap((f) => [300, 400, 500, 600, 700, 800].map((w) => [f, w]));

/* ---------- 1. understand the prompt ---------- */
export const TASKS = { new: "New creative", reference: "Reference-inspired creative", modify: "Modify existing creative", adapt: "Adapt to new size", variations: "Multiple variations" };
const SIZE_TABLE = `Instagram / Facebook square post 1080x1080; Instagram portrait post 1080x1350; Story / Reel / TikTok / Shorts 1080x1920; landscape / YouTube 1920x1080; YouTube thumbnail 1280x720; LinkedIn square post 1200x1200; LinkedIn link post or ad 1200x627; Facebook link ad 1200x628; X/Twitter post 1600x900; Pinterest pin 1000x1500; display banners 300x250, 728x90, 160x600, 970x250; website hero banner 1920x600; email header 1200x400; A4 poster at screen size 1240x1754.`;

export function buildPlanPrompt({ prompt, brands, selectedBrand, context }) {
  return `You are the planning brain of a brand creative-generation app. Read the user's request and turn it into a production plan. Reply with ONLY one JSON object.

USER REQUEST:
"""${prompt}"""

BRANDS IN THIS WORKSPACE:
${brands.map((b) => `- "${b.name}"${b.aliases && b.aliases.length ? ` [aliases: ${b.aliases.join(", ")}]` : ""}${b.industry ? ` — ${b.industry}` : ""}${b.tagline ? ` — ${b.tagline}` : ""}${b.description ? ` (${b.description.slice(0, 140)})` : ""}`).join("\n") || "(none)"}
Currently selected brand: ${selectedBrand ? `"${selectedBrand.name}"` : "none"}

CONTEXT
- Product image attached: ${context.product ? `yes ("${context.product.name}", ${context.product.w}x${context.product.h})` : "no"}
- Reference image attached: ${context.reference ? "yes" : "no"}
- Creative currently open in the editor: ${context.canvas ? `${context.canvas.width}x${context.canvas.height}, text: "${context.canvas.text}"` : "none"}
- Last creative generated in this session: ${context.last ? `${context.last.width}x${context.last.height}, text: "${context.last.text}"` : "none"}
- Product photos in each brand kit: ${context.brandPhotos}

STANDARD SIZES: ${SIZE_TABLE}

TASK TYPES
- "new": one new creative.
- "variations": several genuinely different concepts of a new creative.
- "reference": a new creative that should follow an attached or described reference.
- "modify": change an existing creative (the one open in the editor, or the last generated one) — e.g. "make the headline bigger", "change the CTA".
- "adapt": re-lay out an existing creative for other sizes — e.g. "make a story version of this".

RULES
- Brand: "brandMentioned" is the brand name exactly as the user wrote it (null if they named none). "brand" is the matching kit name from the list ONLY if it is the same brand (same name or a listed alias); otherwise null. NEVER substitute a different brand, even if it is the selected one or seems similar.
- Copy: if the user gives exact wording (especially in quotes), copy it character-for-character and set copyMode "exact". If they ask you to write or improve copy, or give none, set copyMode "suggest" and leave headline/subheadline/cta empty unless the user supplied them.
- Never invent statistics, prices, discounts or claims. Put anything you assumed in "assumptions".
- sizes: list each requested size (use the standard sizes table). If none is mentioned, use [] and the app picks a default.
- count: number of creatives per size the user wants (1–5). "a few" = 3. Variations default to 3.
- needsProductPhoto: true when the creative is about a specific product/space/item that should be shown as a photo.
- visual: "new-image" whenever the creative needs a photo or scene that the brand's existing photos don't show (or the brand has none) — a new visual will be generated for it; "brand-photo" when one of the listed brand photos clearly fits; "none" only if the user wants a type-only / purely graphic design.
- visualSubject: one line describing what the image should show (subject + setting), even if visual is "brand-photo".
- style: one of ${STYLES.map((s) => `"${s}"`).join(", ")}.

JSON SHAPE
{"task":"new","brandMentioned":"brand as written in the request, or null","brand":"exact brand name from the list if it is the same brand, else null","objective":"what the creative must achieve","headline":"","subheadline":"","cta":"","audience":"","creativeType":"e.g. Instagram story ad","sizes":[{"w":1080,"h":1080,"label":"Instagram post"}],"count":1,"style":"Brand default","copyMode":"suggest","referenceNotes":"what to take from the reference, if any","requiredAssets":["product photo"],"needsProductPhoto":false,"visual":"new-image","visualSubject":"","modifyInstruction":"for modify/adapt: the exact change requested","modifyTarget":"canvas or last","assumptions":["short notes"],"summary":"one sentence restating what you will make"}`;
}

export function validatePlan(raw, { prompt }) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("The agent couldn't read a plan from Claude's reply.");
  const task = Object.keys(TASKS).includes(raw.task) ? raw.task : "new";
  const sizes = (Array.isArray(raw.sizes) ? raw.sizes : []).map((s) => ({ w: Math.round(+s.w), h: Math.round(+s.h), label: str(s.label, 40) }))
    .filter((s) => Number.isFinite(s.w) && Number.isFinite(s.h) && s.w >= 100 && s.h >= 100 && s.w <= 4000 && s.h <= 4000).slice(0, 4);
  let count = clamp(Math.round(+raw.count) || 1, 1, 5);
  if (task === "variations" && count < 2) count = 3;
  return {
    task, brand: str(raw.brand, 80) || null, brandMentioned: str(raw.brandMentioned, 80) || null, objective: str(raw.objective, 400) || str(prompt, 400),
    headline: str(raw.headline, 200), subheadline: str(raw.subheadline, 260), cta: str(raw.cta, 60), audience: str(raw.audience, 200),
    creativeType: str(raw.creativeType, 80) || "Social media post", sizes, count,
    style: STYLES.includes(raw.style) ? raw.style : "Brand default", copyMode: raw.copyMode === "exact" ? "exact" : "suggest",
    referenceNotes: str(raw.referenceNotes, 300), requiredAssets: (Array.isArray(raw.requiredAssets) ? raw.requiredAssets : []).map((x) => str(x, 60)).filter(Boolean).slice(0, 6),
    needsProductPhoto: !!raw.needsProductPhoto, visual: ["new-image", "brand-photo", "none"].includes(raw.visual) ? raw.visual : "auto", visualSubject: str(raw.visualSubject, 240), modifyInstruction: str(raw.modifyInstruction, 500) || str(prompt, 500),
    modifyTarget: raw.modifyTarget === "canvas" ? "canvas" : "last",
    assumptions: (Array.isArray(raw.assumptions) ? raw.assumptions : []).map((x) => str(x, 160)).filter(Boolean).slice(0, 6),
    summary: str(raw.summary, 300),
  };
}

/* ---------- 2. find the brand ---------- */
export function resolveBrand(plan, brands, prompt, selectedId) {
  const low = (s) => (s || "").toLowerCase().trim();
  const p = low(prompt);
  const named = brands.filter((b) => b.name && p.includes(low(b.name))).sort((a, b) => b.name.length - a.name.length)[0];
  if (named) return { brand: named, how: "named in your prompt" };
  if (plan.brand) {
    const exact = brands.find((b) => low(b.name) === low(plan.brand));
    if (exact) return { brand: exact, how: "identified by the agent" };
    const near = brands.find((b) => low(b.name).includes(low(plan.brand)) || low(plan.brand).includes(low(b.name)));
    if (near) return { brand: near, how: "closest brand name match" };
  }
  const sel = brands.find((b) => b.id === selectedId);
  if (sel) return { brand: sel, how: "your currently selected brand (none was named)" };
  if (brands.length) return { brand: brands[0], how: "the only/first brand kit (none was named)" };
  return { brand: null, how: "" };
}

/* ---------- 3. route to jobs ---------- */
export function routeJobs(plan, { photo, sourceDoc, defaultSize, needVisual }) {
  const sizes = plan.sizes.length ? plan.sizes : [defaultSize];
  if (plan.task === "modify") return sourceDoc ? [{ kind: "modify", W: sourceDoc.width, H: sourceDoc.height, label: "Modified" }] : [];
  if (plan.task === "adapt") {
    if (!sourceDoc) return [];
    const targets = plan.sizes.length ? plan.sizes : [{ w: 1080, h: 1920, label: "Story" }];
    return targets.map((s) => ({ kind: "adapt", W: s.w, H: s.h, label: s.label || `${s.w}×${s.h}` }));
  }
  const needPhotoMissing = needVisual === undefined ? plan.needsProductPhoto && !photo : !!needVisual;
  let order = conceptOrder(plan.style, !!photo);
  if (needPhotoMissing) order = plan.style === "Premium / luxury" || plan.style === "Minimal"
    ? ["placeholderEditorial", "placeholderHero", "placeholderSplit", "placeholderProduct", "typeLed"]
    : ["placeholderHero", "placeholderSplit", "placeholderEditorial", "placeholderProduct", "typeLed"];
  const per = plan.task === "variations" ? Math.max(2, plan.count) : plan.count;
  const jobs = [];
  for (const s of sizes) order.slice(0, per).forEach((concept, i) => jobs.push({ kind: "generate", concept, W: s.w, H: s.h, label: s.label || `${s.w}×${s.h}`, others: order.slice(0, per).filter((_, j) => j !== i), incomplete: needPhotoMissing }));
  return jobs.slice(0, 6);
}

/* ---------- 4. workflows ---------- */
export async function generateCreative({ sample, brand, logos, assets, form, W, H, concept, others = [], photo, refs = [], userRef = null, tier = "complex", signal, onStage = () => {} }) {
  onStage("thinking");
  const max = await imageLimit(sample);
  const blobs = []; const labels = []; let photoAttached = false; let userRefAttached = false; const refsUsed = []; const refsSkipped = [];
  if (max) {
    /* product photo and the user's reference are required: a problem stops with a message naming the image */
    if (photo && SENDABLE.test(photo.data)) { const l = `product image "${photo.name}"`; blobs.push(dataToBlob(await prepareAiImage(photo.data, l))); labels.push(l); photoAttached = true; }
    if (userRef && SENDABLE.test(userRef.data) && blobs.length < max) { const l = `reference image "${userRef.name || "attached"}"`; blobs.push(dataToBlob(await prepareAiImage(userRef.data, l))); labels.push(l); userRefAttached = true; }
    /* brand-kit references are optional: one that can't be prepared is skipped (and reported), never blocking */
    for (const r of refs) {
      if (blobs.length >= Math.min(max, 3) || !SENDABLE.test(r.data)) continue;
      const l = `brand reference image "${r.name}"`;
      try { blobs.push(dataToBlob(await prepareAiImage(r.data, l))); labels.push(l); refsUsed.push(r); }
      catch (e) { if (e && e.code === "cancelled") throw e; refsSkipped.push(e && e.message ? e.message : l); }
    }
  }
  const prompt = buildGeneratePrompt({ brand, logos, assets, form, W, H, concept, others, photo, refs: refsUsed, photoAttached, userRef: userRefAttached, userRefNotes: form.referenceNotes });
  const opts = { cache: false, signal, modelTier: tier, onText: ({ text }) => onStage("writing", text.length) };
  if (blobs.length) { opts.images = blobs; opts.imageLabels = labels; }
  const spec = await sample.json(prompt, opts);
  const out = await finish({ sample, spec, brand, logos, assets, form, W, H, photo, signal, onStage, prev: null, concept, sawPhoto: photoAttached });
  return refsSkipped.length ? { ...out, fixed: [...out.fixed, ...refsSkipped.map((m) => m + " It was skipped for this creative.")] } : out;
}

async function finish({ sample, spec, brand, logos, assets, form, W, H, photo, signal, onStage, prev, concept, sawPhoto, summaryKey }) {
  onStage("checking");
  await ensureFonts(fontsFor(brand));
  const assetsById = Object.fromEntries([...assets.filter((a) => a.category !== "font" && a.category !== "logo"), ...(photo ? [photo] : [])].map((a) => [a.id, a]));
  const v = validateDesign(spec, { W, H, brand, assetsById, logos, prev, form, photo });
  { const cc = cleanCopy(v.doc, form); v.doc = cc.doc; v.warnings = [...v.warnings, ...cc.notes]; }
  let q = await polish(v.doc, { brand, logos, form, selectedImageId: photo && photo.id, colorFixes: v.colorFixes });
  let fixedExtra = [...v.warnings];
  if (crit(q) && !signal.aborted) {
    onStage("repairing");
    try {
      const problems = q.issues.filter((x) => x.level === "critical").map((x) => "- " + x.msg).join("\n");
      const instruction = `Fix these quality problems while keeping the same concept and copy:\n${problems}${photo && !q.doc.elements.some((e) => e.assetId === photo.id) ? `\n- Use the product photo asset "${photo.id}" as the hero image.` : ""}`;
      const s2 = await sample.json(buildRevisionPrompt({ brand, logos, assets: photo ? [photo, ...assets] : assets, doc: q.doc, instruction, keepCopy: true }), { cache: false, signal, modelTier: "default" });
      const v2 = validateDesign(s2, { W, H, brand, assetsById, logos, prev: q.doc, form, photo });
      { const cc = cleanCopy(v2.doc, form); v2.doc = cc.doc; }
      const q2 = await polish(v2.doc, { brand, logos, form, selectedImageId: photo && photo.id, colorFixes: v2.colorFixes });
      const pc = (d) => d.elements.filter((e) => e.placeholder || e.type === "image").length;
      if (crit(q2) < crit(q) && pc(q2.doc) >= pc(q.doc)) { q = q2; fixedExtra = [...fixedExtra, ...v2.warnings, "A second AI pass fixed critical problems."]; }
    } catch (e) { if (e && e.code === "cancelled") throw e; }
  }
  return {
    doc: q.doc, score: q.score, issues: q.issues, fixed: [...new Set([...fixedExtra, ...q.fixed])],
    placeholder: q.doc.elements.some((e) => e.placeholder),
    conceptName: str(spec.conceptName, 60) || (concept && CONCEPTS[concept] ? CONCEPTS[concept].name : "Creative"),
    rationale: str(spec.rationale || spec.summary, 600), summary: str(spec.summary, 400),
    art: spec.artDirection && typeof spec.artDirection === "object" ? spec.artDirection : null,
    imagePrompt: str(spec.imagePrompt, 1500), sawPhoto: !!sawPhoto,
  };
}

export async function reviseCreative({ sample, brand, logos, assets, doc, instruction, form = null, photo = null, tier = "default", signal, onStage = () => {} }) {
  onStage("thinking");
  const spec = await sample.json(buildRevisionPrompt({ brand, logos, assets: photo ? [photo, ...assets] : assets, doc, instruction, keepCopy: true }), { cache: false, signal, modelTier: tier, onText: ({ text }) => onStage("writing", text.length) });
  return finish({ sample, spec, brand, logos, assets, form, W: doc.width, H: doc.height, photo, signal, onStage, prev: doc });
}

export async function adaptCreative({ sample, brand, logos, assets, doc, W, H, notes, tier = "complex", signal, onStage = () => {} }) {
  onStage("thinking");
  const spec = await sample.json(buildAdaptPrompt({ brand, logos, assets, doc, W, H, notes }), { cache: false, signal, modelTier: tier, onText: ({ text }) => onStage("writing", text.length) });
  return finish({ sample, spec, brand, logos, assets, form: null, W, H, photo: null, signal, onStage, prev: doc });
}

/* ---------- 5. visual review: Claude looks at the rendered creative ---------- */
export async function renderForReview(doc, maxSide = 1200) {
  const s = Math.min(1, maxSide / Math.max(doc.width, doc.height));
  const c = document.createElement("canvas"); c.width = Math.round(doc.width * s); c.height = Math.round(doc.height * s);
  await drawDoc(c.getContext("2d"), doc, { scale: s });
  return new Promise((res) => c.toBlob(res, "image/png"));
}
export async function reviewRendered({ sample, doc, brand, plan, signal }) {
  if (!(await imageLimit(sample))) return null;
  const png = await renderForReview(doc);
  const text = doc.elements.filter((e) => e.type === "text" && !e.hidden).map((e) => `"${e.text}"`).join(", ");
  const raw = await sample.json(`You are a strict senior creative director reviewing a rendered paid-social ad before it ships. The attached image is the actual rendered creative (${doc.width}x${doc.height}px) for the brand "${brand.name}".
Objective: ${plan ? plan.objective : "(not given)"}. Intended copy: ${text || "(none)"}.
A hatched grey box labelled "PRODUCT PHOTO PLACEHOLDER", if present, is a known missing photo — do not count it as a design flaw.
Check what you actually SEE: clipped or cut-off words, text hard to read against its background, text covering the product's key area, awkward crops (subject cut off), crowding or uneven margins, weak hierarchy, logo hard to see, anything that looks unprofessional or template-like, and whether it fits the brand.
Reply with ONLY JSON: {"score":0-100,"verdict":"ship" or "fix","critical":["problems that must be fixed"],"minor":["nice-to-have improvements"],"fixInstruction":"if verdict is fix: one precise instruction to the layout designer that fixes ONLY the critical problems; otherwise empty"}`, { cache: false, signal, modelTier: "default", images: [png], imageLabels: ["rendered creative for review"] });
  if (!raw || typeof raw !== "object") return null;
  return {
    score: clamp(Math.round(+raw.score) || 0, 0, 100), verdict: raw.verdict === "fix" ? "fix" : "ship",
    critical: (Array.isArray(raw.critical) ? raw.critical : []).map((x) => str(x, 200)).filter(Boolean).slice(0, 6),
    minor: (Array.isArray(raw.minor) ? raw.minor : []).map((x) => str(x, 200)).filter(Boolean).slice(0, 6),
    fixInstruction: str(raw.fixInstruction, 600),
  };
}

/* text summary of a design, for planning context */
export const docSummary = (doc) => doc && doc.elements && doc.elements.length ? { width: doc.width, height: doc.height, text: doc.elements.filter((e) => e.type === "text").map((e) => e.text).join(" / ").slice(0, 200) } : null;
