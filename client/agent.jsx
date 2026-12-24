import { eligible, selectDesign, reviewAccepted, canReplace, referenceSubjectBrief } from "./designpolicy.js";
/* Creative Agent home screen: one prompt in, finished editable creatives out. */
import { Icon, uid, readImage, isHex } from "./shared.jsx";
import { DesignPreview } from "./layout.jsx";
import { db } from "./storage.js";
import { CONCEPTS, aiErrorMessage } from "./ai.js";
import { TASKS, buildPlanPrompt, validatePlan, routeJobs, brandLogos, generateCreative, reviseCreative, adaptCreative, reviewRendered, docSummary, renderForReview, imageLimit, SENDABLE, dataToBlob } from "./agentcore.js";
import { visualGeometry, buildVisualBriefPrompt, buildChatGPTPrompt, chatgptUrl, fillPlaceholders, hasPlaceholder } from "./visual.js";
import { polish } from "./quality.js";
import { resolveBrandStrict, brandIntegrity, foreignBrandLeaks, norm, brandNames } from "./brandmatch.js";
import { providerStatus, generateImage, activeProvider } from "./imagegen.js";
import { cleanForm, cleanCopy } from "./copyclean.js";
import { extractContentSection, parseContent, wantsLabels, contentForm } from "./content.js";
import { untint, adaptBlueprintToPhoto } from "./blueprint.js";
import { structuredCandidates, campaignObjective } from "./structure.js";
import { COMPOSITIONS, rankCompositions, layoutCreative, validateCreative, bestLayout, evaluateCandidates, scoreCandidate, logoInk, ENGINE_VERSION } from "./autolayout.js";
import { classifyImageError, compliantConceptPrompt, categoryStandards, libraryCandidates, libraryPickPrompt, requestKey, MAX_IMAGE_CALLS_PER_VISUAL } from "./visualsafety.js";
import { conceptPrompt, normalizeConcept, conceptFromBlueprint, basePrompt, analyzeBase, layoutsOnBase, draftOnPlan, DEFAULT_CONCEPT, RASTER_NOTE, lookFromBlueprint } from "./visualfirst.js";
import { planEngine, orchestrate, designQuality } from "./orchestrate.js";
import { pixelSimilarity, REUSED, originalityPrompt, readOriginality } from "./originality.js";
import { analyzeBlueprint, blueprintCandidates, compareToReference, INFLUENCE, correctionsFrom } from "./blueprint.js";
const compLabel = (k) => COMPOSITIONS[k] || (k === "reference" ? "Reference-derived design" : k === "structured" ? "Structured design (content arranged in groups across the creative)" : k === "visual-first" ? "Visual-first design (generated base + editable layers)" : String(k || ""));
import { promptWantsPhoto, ensurePhotoSlot, hasRealVisual, photoCount } from "./photoguard.js";
import { readSubject, imageSize } from "./boxes.js";
import { CORE_NEXT, BriefPanel, PhotoPick } from "./core/BriefPanel.jsx";
import { designCreative, buildBrief } from "./core/design.js";
import { GOOGLE_FONTS, CUSTOM_FONTS } from "./shared.jsx";
import { dataURLToFile, serverStatus } from "./platform.js";
const { useState, useRef, useEffect } = React;

const SETTINGS_KEY = "ai-creative-studio-agent-settings";
const STAGE_TEXT = {
  thinking: "Developing the concept and art direction…", writing: "Composing the layout", checking: "Rendering and checking text, contrast and brand rules…",
  repairing: "Fixing critical problems with a second AI pass…", reviewing: "The AI is looking at the rendered creative…", correcting: "Correcting what the visual review found…", placing: "Placing your visual and re-checking the layout…",
};
export const SIZE_PRESETS = [{ w: 1080, h: 1080, label: "Square" }, { w: 1080, h: 1350, label: "Portrait" }, { w: 1080, h: 1920, label: "Story" }, { w: 1920, h: 1080, label: "Landscape" }, { w: 1200, h: 627, label: "LinkedIn" }, { w: 1200, h: 1500, label: "Print 4:5" }];
const STEP_LABELS = [["understand", "Understand request"], ["brand", "Retrieve brand"], ["route", "Plan & route"], ["create", "Generate & render"], ["review", "AI visual review"], ["visual", "Generate visual"], ["done", "Final result"]];
const ago = (t) => { const s = (Date.now() - t) / 1000; return s < 60 ? "just now" : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : new Date(t).toLocaleDateString(); };

/* honest status: technical checks and design quality are separate; incomplete or off-brand work is never "complete" */
export function creativeStatus(r) {
  if (!r) return { k: "none", label: "" };
  if (r.brandIssues && r.brandIssues.length) return { k: "blocked", label: "Wrong brand content" };
  if (r.incomplete || hasPlaceholder(r.doc) || (r.requiresVisual && !hasRealVisual(r.doc))) return { k: "incomplete", label: "Incomplete — needs its visual" };
  const crit = (r.issues || []).filter((x) => x.level === "critical").length;
  const d = r.review && r.review.score != null ? r.review.score : null;
  if (crit || (d != null && !reviewAccepted(r.review))) return { k: "attention", label: "Needs attention" };
  if (d == null) return { k: "unreviewed", label: "Checks passed · not design-reviewed" };
  return { k: "complete", label: "Complete" };
}

/* history storage: images are de-duplicated per run */
function pack(run) {
  const images = {}; const keyOf = new Map(); let n = 0;
  const swap = (src) => { if (typeof src !== "string" || !src.startsWith("data:")) return src; if (!keyOf.has(src)) { const k = "img:" + n++; keyOf.set(src, k); images[k] = src; } return keyOf.get(src); };
  const packDoc = (d) => d && { ...d, elements: d.elements.map((e) => (e.src ? { ...e, src: swap(e.src) } : e)) };
  const att = {}; for (const k of ["product", "reference"]) if (run.attachments[k]) att[k] = { ...run.attachments[k], data: swap(run.attachments[k].data) };
  return {
    ...run, sourceDoc: packDoc(run.sourceDoc), attachments: att, images, status: run.status === "running" ? "interrupted" : run.status,
    results: run.results.map((r) => ({ ...r, status: r.status === "loading" ? "error" : r.status, error: r.status === "loading" ? "Interrupted before it finished." : r.error, result: r.result && { ...r.result, doc: packDoc(r.result.doc) }, versions: (r.versions || []).map(packDoc) })),
  };
}
function unpack(run) {
  const im = run.images || {};
  const sw = (s) => (typeof s === "string" && im[s] ? im[s] : s);
  const ud = (d) => d && { ...d, elements: d.elements.map((e) => (e.src ? { ...e, src: sw(e.src) } : e)) };
  const att = {}; for (const k of ["product", "reference"]) if (run.attachments && run.attachments[k]) att[k] = { ...run.attachments[k], data: sw(run.attachments[k].data) };
  const { images, ...rest } = run;
  const busyV = rest.visual && ["generating", "preparing", "placing"].includes(rest.visual.status);
  if (busyV) rest.visual = { ...rest.visual, status: rest.visual.prompt ? "waiting" : "error" };
  return { ...rest, sourceDoc: ud(run.sourceDoc), attachments: att, results: (run.results || []).map((r) => ({ ...r, result: r.result && { ...r.result, doc: ud(r.result.doc) }, versions: (r.versions || []).map(ud) })) };
}

export function AgentHome(p) {
  const { brands, ai } = p;
  const [prompt, setPrompt] = useState("");
  const [copy, setCopy] = useState(""); const [showCopy, setShowCopy] = useState(false);
  const [refMode, setRefMode] = useState("balanced");
  const [dims, setDims] = useState([]); const [cw, setCw] = useState(""); const [ch, setCh] = useState("");
  const [att, setAtt] = useState({});
  const [brandPick, setBrandPick] = useState("auto");
  const [settings, setSettings] = useState(() => { try { return { quality: "best", review: true, visuals: "auto", saveVisuals: true, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}") }; } catch (_) { return { quality: "best", review: true, visuals: "auto", saveVisuals: true }; } });
  const [runs, setRuns] = useState([]);
  const [active, setActive] = useState(null);
  const [providers, setProviders] = useState([]);
  const [showProv, setShowProv] = useState(false);
  const runsRef = useRef(runs); runsRef.current = runs;
  const ctxs = useRef({}); const ctl = useRef({});
  const prodIn = useRef(); const refIn = useRef();
  const ready = ai.state === "ready";
  const autoP = providers.find((x) => x.automatic && x.available);
  useEffect(() => { try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch (_) {} }, [settings]);
  useEffect(() => {
    providerStatus().then(setProviders);
    (async () => {
      try {
        const ids = (await db.get("kv", "agentRuns")) || [];
        const list = (await Promise.all(ids.map((id) => db.get("kv", "run:" + id).catch(() => null)))).filter(Boolean).map(unpack);
        setAll((cur) => [...cur, ...list.filter((r) => !cur.some((c) => c.id === r.id))]);
      } catch (_) {}
    })();
  }, []);

  const run = runs.find((r) => r.id === active) || null;
  /* state changes are mirrored into runsRef at once, so running jobs always read the latest run */
  const setAll = (fn) => { runsRef.current = fn(runsRef.current); setRuns(fn); };
  const upd = (id, f) => setAll((rs) => rs.map((r) => (r.id === id ? (typeof f === "function" ? f(r) : { ...r, ...f }) : r)));
  const updRes = (id, i, f) => upd(id, (r) => ({ ...r, results: r.results.map((x, j) => (j === i ? (typeof f === "function" ? f(x) : { ...x, ...f }) : x)) }));
  const step = (id, k, s, detail) => upd(id, (r) => ({ ...r, steps: { ...r.steps, [k]: { s, detail: detail ?? (r.steps[k] && r.steps[k].detail) } } }));
  const save = async (id) => {
    const r = runsRef.current.find((x) => x.id === id); if (!r) return;
    try {
      await db.put("kv", pack(r), "run:" + id);
      const ids = runsRef.current.map((x) => x.id).filter((x) => x !== id);
      await db.put("kv", [id, ...ids].slice(0, 50), "agentRuns");
    } catch (e) { p.say(e && e.message ? "History couldn't be saved: " + e.message : "History couldn't be saved"); }
  };
  const delRun = async (id) => {
    setAll((rs) => rs.filter((r) => r.id !== id)); if (active === id) setActive(null);
    try { await db.del("kv", "run:" + id); } catch (e) { p.say(e && e.message ? e.message : "Couldn't delete it from the shared history"); }
  };
  const lastDoc = () => {
    const r = runsRef.current.find((x) => x.id === active) || runsRef.current.find((x) => x.results.some((y) => y.result));
    if (!r) return null; const pick = r.results[r.picked || 0] && r.results[r.picked || 0].result ? r.results[r.picked || 0] : r.results.find((y) => y.result);
    return pick ? pick.result.doc : null;
  };

  const attach = async (kind, file) => {
    try { const { src, w, h } = await readImage(file, false); setAtt((a) => ({ ...a, [kind]: { name: file.name, data: src, w, h } })); }
    catch (_) { p.say("That file isn't an image. Try a PNG, JPG or WEBP."); }
  };

  /* rebuild what a run needs (also after a page reload) */
  const ensureCtx = async (r) => {
    if (ctxs.current[r.id]) return ctxs.current[r.id];
    const brand = brands.find((b) => b.id === r.brandId); if (!brand) throw new Error("This run's brand kit no longer exists.");
    const assets = await p.getAssets(brand.id); const logos = await brandLogos(brand, assets);
    const photos = assets.filter((a) => a.category === "product").sort((a, b) => b.w * b.h - a.w * a.h);
    const photo = r.attachments.product ? { id: "att-" + r.id, category: "product", ...r.attachments.product } : photos[0] || null;
    const refs = assets.filter((a) => a.category === "reference");
    const c = { brand, assets, logos, photo, refs, userRef: r.attachments.reference || null, plan: r.plan, form: r.content ? r.form : cleanForm(r.form), sourceDoc: r.sourceDoc || null, content: r.content || null, refStyle: r.refStyle || null, prompt: r.prompt || "" };
    c.refImage = r.attachments.reference || (r.refStyle && r.refStyle.refId ? refs.find((a) => a.id === r.refStyle.refId) : null) || (r.refStyle && r.refStyle.refName ? refs.find((a) => a.name === r.refStyle.refName) : null) || null;
    ctxs.current[r.id] = c; return c;
  };

  const reviewAndCorrect = async (c, result, signal, onStage, keepPhoto) => {
    let review = null;
    if (!settings.review) return { result, review };
    onStage("reviewing");
    try {
      review = await reviewRendered({ sample: p.sample(), doc: result.doc, brand: c.brand, plan: c.plan, signal });
      if (review && review.verdict === "fix" && review.critical.length && review.fixInstruction) {
        onStage("correcting");
        const photos = photoCount;
        const hadPhotoSlot = photos(result.doc) > 0;
        const instruction = review.fixInstruction + (hadPhotoSlot ? " Keep the existing photo element exactly as it is (same image, size and position). Do not remove it and do not add any other image element." : "");
        const r2 = await reviseCreative({ sample: p.sample(), brand: c.brand, logos: c.logos, assets: c.assets, doc: result.doc, instruction, form: c.plan.copyMode === "exact" ? c.form : null, photo: keepPhoto, tier: "default", signal, onStage: () => {} });
        const before = review;
        if (photos(r2.doc) < photos(result.doc)) {
          /* the correction removed the area where the photo goes — keep the original design */
          review = { ...before, correctionRejected: "The AI's correction removed the photo area, so the original design was kept." };
        } else if (r2.score >= result.score - 5) {
          const original = result;
          const corrected = { ...r2, conceptName: result.conceptName, art: result.art, rationale: result.rationale, imagePrompt: result.imagePrompt || r2.imagePrompt, fixed: [...(result.preFixed || []), ...r2.fixed, "Corrected the problems found in the AI visual review."] };
          let after = null; try { after = await reviewRendered({ sample: p.sample(), doc: corrected.doc, brand: c.brand, plan: c.plan, signal }); } catch (e) { if (e && e.code === "cancelled") throw e; }
          if (after && typeof after.score === "number" && typeof before.score === "number" && after.score < before.score) {
            /* the correction made it worse — keep the original design and its review */
            result = original;
            review = { ...before, correctionRejected: `The AI's correction scored lower (${after.score} vs ${before.score}), so the original design was kept.` };
          } else {
            result = corrected;
            review = after ? { ...after, corrected: true, before: before.score, fixedList: before.critical } : { ...before, corrected: true, rechecked: false, fixedList: before.critical };
          }
        }
      }
    } catch (e) { if (e && e.code === "cancelled") throw e; review = { error: aiErrorMessage(e) }; }
    return { result, review };
  };

  const otherBrands = (brand) => brands.filter((b) => b.id !== brand.id);
  const cleanConcept = (name, brand, fallback) => {
    const n = ` ${norm(name)} `;
    return otherBrands(brand).some((b) => brandNames(b).some((x) => x.length > 2 && n.includes(` ${x} `))) ? fallback : name;
  };
  const checkBrand = (c, result, extra = []) => {
    const problems = brandIntegrity(result.doc, c.brand, c.assets, [c.photo && c.photo.data, ...extra].filter(Boolean));
    return { ...result, brandIssues: problems };
  };

  /* ---------- auto-layout engine (exact copy) ---------- */
  /* the AI looks at the latest reference and says which structure and theme it follows; layout itself is computed */
  const analyzeReference = async (ref, content, brand, mode = "balanced") => {
    if (!ref || !ref.data) return null;
    const max = await imageLimit(p.sample()); if (!max) return null;
    const list = Object.entries(COMPOSITIONS).map(([k, v]) => `"${k}": ${v}`).join("; ");
    const raw = await p.sample().json(`REFERENCE LAYOUT ANALYSIS. The attached image is the user's latest reference for a ${brand.name} advertising creative. Decide how the new creative should be structured.
First decide what the reference is: "layout" if it is a finished ad/poster/social creative with designed text, or "photo" if it is only a photograph (then it guides the photographic style, not the layout).
For a layout reference, pick the composition that matches it best from: ${list}. For a photo reference pick the composition that would present such a photograph best with ${content.blocks.length} blocks of copy.
Reply with ONLY JSON: {"kind":"layout"|"photo","composition":"one of the ids","textAlign":"left"|"center","theme":"dark"|"light","photoStyle":"one sentence on the photographic style, light and mood to reproduce","notes":"one sentence on hierarchy/spacing to follow"}`, { cache: false, modelTier: "default", images: [dataToBlob(ref.data)], imageLabels: [`reference image "${ref.name || "reference"}"`] });
    if (!raw || typeof raw !== "object") return null;
    /* a finished ad as reference: read its full design blueprint (panels, cards, slots, hierarchy) — text model only */
    let blueprint = null;
    if (raw.kind === "layout" && mode !== "inspired") { try { blueprint = await analyzeBlueprint({ sample: p.sample(), ref, brand, content, mode, toBlob: dataToBlob }); } catch (e) { if (e && e.code === "cancelled") throw e; console.warn("[blueprint]", e); } }
    return { blueprint, mode, refId: ref.id || null, kind: raw.kind === "layout" ? "layout" : "photo", composition: COMPOSITIONS[raw.composition] ? raw.composition : null, align: raw.textAlign === "center" ? "center" : "left", theme: raw.theme === "light" ? "light" : "dark", photoStyle: typeof raw.photoStyle === "string" ? raw.photoStyle.slice(0, 300) : "", notes: typeof raw.notes === "string" ? raw.notes.slice(0, 300) : "", refName: ref.name || "" };
  };
  const issuesScore = (issues) => Math.max(0, 100 - issues.filter((x) => x.level === "critical").length * 18 - issues.filter((x) => x.level === "warn").length * 5);
  /* lay out the locked copy; photo = {data,w,h,assetId,focus} or null (then a photo area waits for the generated image) */
  /* where is the photograph's main subject? (AI vision, once per image) — used to crop around it and keep text off it */
  const subjects = useRef(new Map());
  const analyzeSubject = async (photo) => {
    if (!photo || !photo.data) return null;
    const key = photo.data.length + ":" + photo.data.slice(-64);
    if (subjects.current.has(key)) return subjects.current.get(key);
    let out = null;
    try {
      if (await imageLimit(p.sample())) {
        const raw = await p.sample().json(`SUBJECT LOCATION. Look at the attached photograph and locate its main subject — the person (especially faces), product or object a viewer must see. Give a tight bounding box as fractions of the image width/height (0–1, origin top-left).
If there are people, also give one box enclosing all their faces (heads), else "face": null.
Reply with ONLY JSON: {"label":"short name of the subject","box":{"x":0.0,"y":0.0,"w":0.0,"h":0.0},"faces":true|false,"face":{"x":0.0,"y":0.0,"w":0.0,"h":0.0} or null}`, { cache: false, modelTier: "default", images: [dataToBlob(photo.data)], imageLabels: ["photograph"] });
        const dim = await imageSize(photo.data);
        out = readSubject(raw, dim); /* unreadable = unknown (null), never a zero-size box */
      }
    } catch (e) { if (e && e.code === "cancelled") throw e; }
    subjects.current.set(key, out); return out;
  };
  /* the composition this brand used most recently (variety: a new request should not silently repeat it) */
  const lastBrandComposition = (brandId, exceptRunId) => {
    for (const r of runsRef.current) { if (r.id === exceptRunId || r.brandId !== brandId) continue; const d = r.results.map((x) => x.result && x.result.doc).find((d) => d && d.engine); if (d) return d.engine.composition; }
    return null;
  };
  const engineLayout = async ({ c, content, W, H, photo, prefer, skip = [], noPhoto = false, runId }) => {
    const logo = c.logos[0] ? { data: c.logos[0].data, w: c.logos[0].w, h: c.logos[0].h, ink: await logoInk(c.logos[0].data) } : null;
    const rs = c.refStyle || {};
    const referenceExpected = rs.mode !== "inspired" && (rs.kind === "layout" || (c.userRef && !rs.kind));
    const useBp = !!(rs.blueprint && rs.mode !== "inspired");
    const bp = useBp && noPhoto ? {...rs.blueprint,photo:null,overlay:{type:"none",strength:0}} : rs.blueprint;
    if (prefer === "reference") prefer = null;
    const preferred = prefer || (rs.kind === "layout" ? rs.composition : null) || null;
    let order = rankCompositions(W, H, content, preferred || rs.composition, noPhoto, { product: !!(photo && photo.product) });
    order = order.filter((x) => !skip.includes(x)); /* Regenerate: a genuinely different structure */
    if (!order.length) order = rankCompositions(W, H, content, null, noPhoto);
    const subject = photo && photo.data ? await analyzeSubject(photo) : null;
    const focus = subject ? { x: subject.x + subject.w / 2, y: subject.y + subject.h / 2 } : photo && photo.focus;
    const vopts = { content, brand: c.brand, requireImage: !!(photo && photo.data), logoData: logo && logo.data, W, H, subject };
    const avoid = preferred ? null : lastBrandComposition(c.brand.id, runId);
    let candidates = await evaluateCandidates({ W, H, brand: c.brand, content, logo, photo, theme: rs.theme || "dark", align: rs.align || "left", photoFocus: focus }, order, vopts, { preferred: prefer || (skip.length ? null : preferred), avoid });
    /* the reference's own design, rebuilt with this brand and copy, competes with the structural layouts */
    if (useBp) {
      const bpc = await blueprintCandidates({ W, H, brand: c.brand, content, logo, photo, photoFocus: focus, photoSubject: subject }, bp, rs.mode || "balanced", vopts, scoreCandidate, validateCreative);
      candidates = [...bpc, ...candidates];
      /* the photo doesn't fit the reference's composition: adapt the reference design to the actual photo (conflicting
         panels move into the photo's clear areas) instead of dropping to a generic structure */
      if (photo && photo.data && !photo.product && subject && !bpc.some((k) => eligible(k) && !designQuality(k, { W, H }).poor.length)) {
        try {
          const analysis = await analyzeBase(photo.data, W, H, { subject });
          for (const ab of adaptBlueprintToPhoto(untint(bp), analysis, content).slice(0, 4))
            candidates.push(...(await blueprintCandidates({ W, H, brand: c.brand, content, logo, photo, photoFocus: focus, photoSubject: subject }, ab, "close", vopts, scoreCandidate, validateCreative))); /* an adapted panel keeps its new bounds: reference-tight type growth */
        } catch (e) { console.warn("[reference] adaptation to the photo failed", e); }
      }
      candidates.sort((a, b) => b.score - a.score);
    }
    /* structured patterns: the copy's groups arranged across the creative, styled by the reference's design language and
       treated according to the campaign objective read from the prompt and the copy */
    try {
      const look = rs.blueprint ? lookFromBlueprint(untint(rs.blueprint)) : null;
      const objective = campaignObjective(c.prompt, content);
      for (const k of candidates) if (k.doc && k.doc.engine) k.doc.engine.objective = objective;
      if (!skip.includes("structured")) candidates.push(...(await structuredCandidates({ W, H, brand: c.brand, content, logo, photo: noPhoto ? null : photo, photoFocus: focus, photoSubject: subject }, vopts, scoreCandidate, validateCreative, { look, objective, arrangement: rs.kind === "layout" ? rs.composition : null })));
      candidates.sort((a, b) => b.score - a.score);
    } catch (e) { console.warn("[structured] patterns failed", e); }
    /* selection policy. Close: the reference-derived design is delivered (repaired if needed) unless every version of it has
       a hard defect (copy, clipping, overlap, unreadable text). Balanced: it wins whenever it has no critical problem.
       The decision and the reasons are stored with the creative. */
    const crit = (k) => k.validation.issues.filter((x) => x.level === "critical").map((x) => x.msg).concat(k.notes || []);
    if (!noPhoto && !photo) candidates = candidates.map(k=>{
      if (!hasPlaceholder(k.doc)) return k;
      const geo=visualGeometry(k.doc); if (geo && geo.region) return k;
      return {...k,validation:{...k.validation,issues:[...k.validation.issues,{level:"critical",msg:"No clear image area remains for a professional photograph."}],critical:k.validation.critical+1}};
    });
    /* the same selection everywhere: validity is the gate, design quality ranks (see orchestrate.js) */
    const decision = orchestrate({ aCands: candidates, bCands: [], mode: rs.mode || "balanced", referenceExpected, keep: rs.kind === "layout" && !useBp && rs.mode !== "inspired" ? rs.composition || null : null, W, H });
    const {best, reason} = decision;
    best.doc.engine.selection = { reason, chosen: best.composition + (best.variant ? ` (${best.variant})` : ""), considered: candidates.slice(0, 8).map((k) => ({ layout: k.composition + (k.variant ? ` (${k.variant})` : ""), score: Math.round(k.score), problems: crit(k).slice(0, 3) })) };
    const issues = [...(referenceExpected && !useBp ? [(rs.mode === "close" ? {level:"critical",msg:"Reference blueprint was not available; the layout has not been validated against the selected reference."} : {level:"warn",msg:"The reference's detailed design couldn't be read, so the layout follows only its overall structure."})] : []), ...(photo && photo.data && !photo.product && !subject ? [{level:"warn",msg:"The position of the photo's main subject couldn't be read, so check that the design doesn't cover it."}] : []), ...(decision.issue ? [{level:"critical",msg:decision.issue}] : []), ...best.notes.map((msg) => ({ level: "critical", msg: msg + " Nothing was removed — shorten the copy or choose a larger size." })), ...(best.info || []).map((msg) => ({ level: "warn", msg })), ...best.validation.issues];
    /* rebuild the reference design with corrections (used by the review's correction round) */
    const rebuild = useBp ? async (tune, bpUsed) => blueprintCandidates({ W, H, brand: c.brand, content, logo, photo, photoFocus: focus, photoSubject: subject }, bpUsed || bp, tune.close ? "close" : rs.mode || "balanced", vopts, scoreCandidate, validateCreative, tune) : null;
    return { best, order, issues, candidates, subject, rebuild };
  };
  /* a design score never reads as "ready" while a critical problem stands */
  const capReview = (rv, issues) => (rv && Number.isFinite(rv.score) && (issues || []).some((q) => q.level === "critical") ? { ...rv, score: Math.min(rv.score, 49), verdict: "fix", capped: "critical problems remain" } : rv);
  const engineResult = (best, issues, extraFixed = []) => ({
    doc: best.doc, score: issuesScore(issues), issues, engine: true, placeholder: hasPlaceholder(best.doc),
    conceptName: compLabel(best.composition), imagePrompt: "", art: null,
    rationale: `Auto-layout: ${compLabel(best.composition).toLowerCase()}. Sizes and positions were measured with the brand fonts; every approved line is its own editable text layer.`,
    fixed: [...extraFixed, `Laid out the exact approved copy with the auto-layout engine (${compLabel(best.composition).toLowerCase()}, text scale ${Math.round(best.scale * 100)}%).`],
  });
  /* AI design review of the rendered creative; a "fix" verdict is answered with a different composition (same photo), bounded to one attempt */
  /* AI design review of the rendered creative. When another candidate (same photo) is close behind on the
     deterministic score, both are reviewed and the stronger one is delivered — at most two reviews per creative. */
  const engineReview = async (c, content, result, photo, signal, candidates, rebuild) => {
    if (!settings.review) return { result, review: null };
    if (c.refStyle && c.refStyle.blueprint && c.refImage && c.refImage.data) return referenceReview(c, result, signal, candidates, rebuild);
    let review = null;
    try { review = await reviewRendered({ sample: p.sample(), doc: result.doc, brand: c.brand, plan: c.plan, signal }); } catch (e) { if (e && e.code === "cancelled") throw e; return { result, review: { error: aiErrorMessage(e) } }; }
    if (!review) return { result, review };
    const cur = result.doc.engine && result.doc.engine.composition;
    const pool = (candidates || []).filter((k) => k.doc !== result.doc && (k.composition !== cur || k.composition === "visual-first") && !k.validation.critical && k.fits && !(k.quality && k.quality.poor.length));
    const curScore = (candidates || []).find((k) => k.doc === result.doc) || (candidates || []).find((k) => k.composition === cur);
    const alt = pool[0];
    const close = alt && curScore && alt.score >= curScore.score - 15;
    if (!alt || (!close && !(review.verdict === "fix" && review.score < 75))) return { result, review };
    let after = null; try { after = await reviewRendered({ sample: p.sample(), doc: alt.doc, brand: c.brand, plan: c.plan, signal }); } catch (e) { if (e && e.code === "cancelled") throw e; }
    if (canReplace(curScore, alt, review, after)) {
      const issues = alt.validation.issues;
      const r2 = { ...result, ...engineResult(alt, issues, (result.fixed || []).filter((f) => !/^Laid out/.test(f))), requiresVisual: result.requiresVisual };
      return { result: r2, review: { ...after, compared: { [compLabel(cur)]: review.score, [compLabel(alt.composition)]: after.score }, ...(review.verdict === "fix" ? { corrected: true, before: review.score, fixedList: review.critical } : {}) } };
    }
    return { result, review: { ...review, compared: after ? { [compLabel(cur)]: review.score, [compLabel(alt.composition)]: after.score } : undefined } };
  };
  /* reference mode: the rendered creative is compared directly with the reference (two images to the AI).
     The best reference-derived and the best other candidate are compared (at most two calls); the stronger one ships.
     A generic-looking or low result is reported as such — a technically valid layout is not automatically accepted. */
  const referenceReview = async (c, result, signal, candidates, rebuild) => {
    const cur0 = result.doc.engine && result.doc.engine.composition; const mode = (c.refStyle && c.refStyle.mode) || "balanced";
    const one = async (doc) => { try { return await compareToReference({ sample: p.sample(), png: await renderForReview(doc, 1000), ref: c.refImage, brand: c.brand, toBlob: dataToBlob, signal }); } catch (e) { if (e && e.code === "cancelled") throw e; return null; } };
    if (!(await imageLimit(p.sample()).catch(() => 0) > 1)) { try { const rv = await reviewRendered({ sample: p.sample(), doc: result.doc, brand: c.brand, plan: c.plan, signal }); return { result, review: rv }; } catch (e) { if (e && e.code === "cancelled") throw e; return { result, review: null }; } }
    const hardK = (k) => !eligible(k);
    const pack = (x, extra = {}) => ({ score: x.overall, verdict: x.overall >= 75 && !x.generic && !x.critical.length ? "ship" : "fix", critical: x.generic ? ["Looks like a generic template compared with the reference.", ...x.critical] : x.critical, minor: [], reference: x.scores, generic: x.generic, ...extra });
    const asResult = (k, note) => ({ ...result, ...engineResult(k, [...(k.info || []).map((msg) => ({ level: "warn", msg })), ...k.validation.issues], [...(result.fixed || []).filter((f) => !/^Laid out/.test(f)), ...(note ? [note] : [])]), requiresVisual: result.requiresVisual });
    let curRes = result, curK = (candidates || []).find(k=>k.doc === result.doc), cur = await one(result.doc); if (!cur) return { result, review: null };
    const compared = { [compLabel(cur0) + (result.doc.engine.variant ? ` (${result.doc.engine.variant})` : "")]: cur.overall };
    /* 1. a structural layout was chosen (Balanced): the reference design gets its comparison too */
    if (cur0 !== "reference" && mode !== "inspired") {
      const refK = (candidates || []).find((k) => k.composition === "reference" && !hardK(k));
      if (refK && (cur.overall < 85 || cur.generic)) { const r2 = await one(refK.doc); if (r2) { compared[compLabel("reference") + ` (${refK.variant})`] = r2.overall; if (canReplace(curK, refK, pack(cur), pack(r2))) { refK.doc.engine.selection = { ...(result.doc.engine.selection || {}), reason: "the visual comparison with your reference preferred the reference design", chosen: "reference (" + refK.variant + ")" }; cur = r2; curK = refK; curRes = asResult(refK); } } }
    }
    /* 2. the review found real problems: turn its findings into layout corrections, rebuild, render, compare again; keep the better */
    let corrections = null;
    const isRef = (curRes.doc.engine && curRes.doc.engine.composition) === "reference";
    if (isRef && rebuild && (!reviewAccepted(pack(cur)) || (curRes.issues || []).some(x=>x.level === "critical"))) {
      const corr = correctionsFrom(pack(cur));
      if (corr) {
        const list = await rebuild(corr.tune, curRes.doc.engine.blueprint && !curRes.doc.engine.blueprint.repaired && !curRes.doc.engine.blueprint.mirrored ? curRes.doc.engine.blueprint : null);
        const fixedK = (corr.tune.clear ? list.filter((k) => k.variant !== "as read from the reference") : list).find((k) => !hardK(k)) || list.find((k) => !hardK(k));
        if (fixedK) {
          const r3 = await one(fixedK.doc);
          corrections = { applied: corr.why, before: cur.overall, after: r3 ? r3.overall : null, kept: false };
          if (r3) { compared[`Corrected reference design (${corr.why.join("; ")})`] = r3.overall; if (canReplace(curK, fixedK, pack(cur), pack(r3))) { const prevSel = curRes.doc.engine.selection; fixedK.doc.engine.selection = { ...(prevSel || {}), reason: `${prevSel ? prevSel.reason + "; " : ""}corrected after the visual review`, chosen: "reference (" + fixedK.variant + ")" }; cur = r3; curK = fixedK; curRes = asResult(fixedK, `Applied the visual review's findings automatically: ${corr.why.join("; ")}.`); corrections.kept = true; } }
        }
      }
    }
    return { result: curRes, review: pack(cur, { compared: Object.keys(compared).length > 1 ? compared : undefined, corrections }) };
  };
  /* only the copy must stay exact: revisions that lose, add or repeat approved copy are refused */
  const copyBroken = async (doc, content, brand) => {
    if (!content) return null;
    const v = await validateCreative(doc, { content, brand, W: doc.width, H: doc.height });
    const bad = v.issues.filter((x) => /^(Missing approved copy|Approved copy appears|Text that isn't in the approved copy)/.test(x.msg));
    return bad.length ? bad.map((x) => x.msg).join(" ") : null;
  };
  const realPhotoOf = (doc) => { const e = doc && doc.elements.find((q) => q.type === "image" && !q.placeholder && !q.hidden && q.src); return e ? { data: e.src, w: e.iw, h: e.ih, assetId: e.assetId, focus: { x: e.focusX ?? 0.5, y: e.focusY ?? 0.5 }, product: e.name === "Product image" } : null; };

  const runJob = async (id, i, opts = {}) => {
    const r = runsRef.current.find((x) => x.id === id); const job = r.jobs[i];
    const c = await ensureCtx(r); const sample = p.sample(); const signal = ctl.current[id].signal;
    const tier = settings.quality === "fast" ? "default" : "complex";
    const onStage = (stage, chars) => updRes(id, i, chars != null ? { stage, chars } : { stage });
    updRes(id, i, { status: "loading", stage: "thinking", chars: 0, error: "" });
    try {
      let result; let cands = null; let rebuildFn = null;
      const srcContent = c.sourceDoc && c.sourceDoc.engine && c.sourceDoc.engine.content;
      const sameSize = r.jobs.slice(0, i).filter((j) => j.W === job.W && j.H === job.H).length;
      if (c.content && job.kind === "generate" && job.incomplete && planEngine({ refStyle: c.refStyle, hasProduct: !!c.photo, needsPhoto: true }).engine === "B") {
        /* engine B (beta): plan the whole visual design, then lay the copy over the generated base once it arrives */
        onStage("thinking");
        const bp = c.refStyle && c.refStyle.blueprint ? untint(c.refStyle.blueprint) : null;
        /* one visual design per run and size: every variation shares the single generated base */
        c.vfConcepts = c.vfConcepts || {}; const ck = job.W + "x" + job.H;
        c.vfConcepts[ck] = c.vfConcepts[ck] || (async () => {
          let k = null;
          try { k = normalizeConcept(await sample.json(conceptPrompt({ brand: c.brand, content: c.content, refStyle: c.refStyle, blueprint: bp, W: job.W, H: job.H, standards: categoryStandards(c.brand).text }), { cache: false, modelTier: "default", signal })); } catch (e) { if (e && e.code === "cancelled") throw e; }
          return k || (bp ? conceptFromBlueprint(bp, { W: job.W, H: job.H }) : DEFAULT_CONCEPT);
        })();
        const concept = await c.vfConcepts[ck];
        const logo0 = c.logos[0] ? { data: c.logos[0].data, w: c.logos[0].w, h: c.logos[0].h, ink: await logoInk(c.logos[0].data) } : null;
        const d = await draftOnPlan({ W: job.W, H: job.H, brand: c.brand, content: c.content, logo: logo0, concept });
        const v = await validateCreative(d.doc, { content: c.content, brand: c.brand, W: job.W, H: job.H });
        result = { ...engineResult({ ...d, composition: "visual-first", scale: d.scale }, v.issues, [`Planned the whole visual design first (${concept.source === "ai" ? "AI art direction" : concept.source === "blueprint" ? "from your reference's design" : "default plan"}): the image will be generated for these copy areas.`]) };
      } else if (c.content && job.kind === "generate") {
        /* exact copy: deterministic auto-layout (variations and Regenerate move on to the next composition) */
        const photo = job.incomplete || !c.photo ? null : { data: c.photo.data, w: c.photo.w, h: c.photo.h, assetId: c.photo.id, product: true };
        const base = rankCompositions(job.W, job.H, c.content, c.refStyle && c.refStyle.composition);
        const skip = [...base.slice(0, sameSize), ...(opts.skip || [])];
        onStage("checking");
        const e = await engineLayout({ c, content: c.content, W: job.W, H: job.H, photo, skip, noPhoto: !photo && !job.incomplete, runId: id });
        result = engineResult(e.best, e.issues); cands = e.candidates; rebuildFn = e.rebuild;
      } else if (job.kind === "adapt" && srcContent) {
        /* resize an auto-layout creative: same copy, same photograph, new layout for the new shape — no AI, no credits */
        onStage("checking");
        const srcPhoto = realPhotoOf(c.sourceDoc);
        const e = await engineLayout({ c, content: srcContent, W: job.W, H: job.H, photo: srcPhoto, noPhoto: !srcPhoto, runId: id }); cands = e.candidates; rebuildFn = e.rebuild;
        result = engineResult(e.best, e.issues, ["Resized with the auto-layout engine using the same photograph."]);
      } else if (job.kind === "modify") result = await reviseCreative({ sample, brand: c.brand, logos: c.logos, assets: c.assets, doc: c.sourceDoc, instruction: c.plan.modifyInstruction, form: c.plan.copyMode === "exact" ? c.form : null, photo: r.attachments.product ? c.photo : null, tier, signal, onStage });
      else if (job.kind === "adapt") result = await adaptCreative({ sample, brand: c.brand, logos: c.logos, assets: c.assets, doc: c.sourceDoc, W: job.W, H: job.H, notes: c.plan.modifyInstruction, tier, signal, onStage });
      else result = await generateCreative({ sample, brand: c.brand, logos: c.logos, assets: c.assets, form: c.form, W: job.W, H: job.H, concept: job.concept, others: job.others, photo: job.incomplete ? null : c.photo, refs: c.refs, userRef: c.userRef, tier, signal, onStage });
      if (job.kind === "adapt") result = { ...result, conceptName: `Adapted to ${job.W}×${job.H}` };
      if (job.kind === "modify" && srcContent) { const bad = await copyBroken(result.doc, srcContent, c.brand); if (bad) throw new Error("The change wasn't applied because it would alter the approved copy: " + bad); }
      if (job.kind === "modify") result = { ...result, conceptName: "Modified creative", lastRevision: result.summary || c.plan.modifyInstruction };
      if (job.incomplete) {
        /* a new image is required: never rely on the AI leaving a photo area */
        const g = ensurePhotoSlot(result.doc, c.brand);
        result = { ...result, doc: g.doc, requiresVisual: true, placeholder: true, issues: [{ level: "critical", msg: "Required photograph is missing — the studio generates it next. This creative is not complete until the image is placed." }, ...(result.issues || []).filter((x) => !/^Placeholder layout/.test(x.msg))], fixed: g.added ? ["Added a full-bleed photo area for the required generated image (the layout had none).", ...(result.fixed || [])] : result.fixed };
      }
      const rc = hasPlaceholder(result.doc) ? { result, review: null } /* reviewed after the photo is placed */
        : result.engine ? await engineReview(c, result.doc.engine.content, result, realPhotoOf(result.doc), signal, cands, rebuildFn)
        : await reviewAndCorrect(c, result, signal, onStage, job.incomplete ? null : c.photo);
      result = rc.result; const review = rc.review;
      let incomplete = null;
      if (hasPlaceholder(result.doc)) {
        incomplete = "Waiting for its visual — the studio generates it next and then completes this creative.";
      }
      result = checkBrand(c, { ...result, conceptName: cleanConcept(result.conceptName, c.brand, job.concept && CONCEPTS[job.concept] ? CONCEPTS[job.concept].name : "Creative") });
      updRes(id, i, (x) => ({ ...x, status: "done", stage: "", result: { ...result, review, incomplete }, versions: x.versions || [] }));
    } catch (e) {
      updRes(id, i, { status: "error", stage: "", error: aiErrorMessage(e) });
      if (e && ["not_granted", "sampling_disabled", "capability_disabled", "not_declared"].includes(e.code)) p.onAiBlocked(aiErrorMessage(e));
    }
  };

  const finishRun = (id) => {
    const r = runsRef.current.find((x) => x.id === id); if (!r) return;
    const ok = r.results.filter((x) => x.status === "done").length;
    const reviewed = r.results.filter((x) => x.result && x.result.review && x.result.review.score != null).length;
    step(id, "create", ok ? "done" : "error", `${ok} of ${r.results.length} creative${r.results.length > 1 ? "s" : ""} generated`);
    const photoPending = r.results.some((x) => x.result && hasPlaceholder(x.result.doc));
    step(id, "review", !settings.review ? "skip" : reviewed ? "done" : photoPending ? "pending" : "skip", !settings.review ? "Turned off" : reviewed ? `${reviewed} reviewed by the AI` : photoPending ? "Runs once the photo is in place" : "Not available in this view");
    const sts = r.results.filter((x) => x.result).map((x) => creativeStatus(x.result).k);
    const complete = sts.filter((k) => k === "complete").length;
    const parts = [complete && `${complete} complete`, sts.filter((k) => k === "incomplete").length && `${sts.filter((k) => k === "incomplete").length} waiting for a visual`, sts.filter((k) => k === "unreviewed").length && `${sts.filter(k=>k === "unreviewed").length} not design-reviewed`, sts.filter((k) => k === "attention").length && `${sts.filter((k) => k === "attention").length} need attention`, sts.filter((k) => k === "blocked").length && `${sts.filter((k) => k === "blocked").length} blocked (wrong brand content)`].filter(Boolean);
    const allGood = ok === r.results.length && complete === r.results.length;
    step(id, "done", !ok ? "error" : allGood ? "done" : "warn", !ok ? "Nothing could be generated" : parts.join(" · "));
    upd(id, { status: !ok ? "error" : allGood ? "done" : "attention" });
    if (r.needVisual) {
      /* safety net: every finished creative that still lacks its required image gets a photo area */
      runsRef.current.find((x) => x.id === id).results.forEach((x, i) => {
        if (x.result && !hasRealVisual(x.result.doc) && !hasPlaceholder(x.result.doc)) {
          const g = ensurePhotoSlot(x.result.doc, ctxs.current[id] && ctxs.current[id].brand);
          updRes(id, i, (y) => ({ ...y, result: { ...y.result, doc: g.doc, requiresVisual: true, placeholder: true } }));
        }
      });
    }
    const needs = runsRef.current.find((x) => x.id === id).results.some((x) => x.result && hasPlaceholder(x.result.doc));
    if (needs) prepareVisual(id);
    else if (r.needVisual) step(id, "visual", "error", "A new image was required but no layout could take it — regenerate this creative.");
    setTimeout(() => save(id), 50);
  };

  /* which creative a follow-up ("make the headline bigger") refers to, and which brand it belongs to */
  const lastSource = (target) => {
    const canvas = p.getCanvasDoc();
    const canvasDoc = canvas && canvas.elements.length ? canvas : null;
    const domBrand = (d) => { const ids = d ? d.elements.map((e) => e.brandId).filter(Boolean) : []; return ids.length ? ids.sort((x, y) => ids.filter((v) => v === y).length - ids.filter((v) => v === x).length)[0] : null; };
    const r = runsRef.current.find((x) => x.id === active && x.results.some((y) => y.result)) || runsRef.current.find((x) => x.results.some((y) => y.result));
    const pick = r && (r.results[r.picked || 0] && r.results[r.picked || 0].result ? r.results[r.picked || 0] : r.results.find((y) => y.result));
    const last = pick ? { doc: pick.result.doc, brandId: r.brandId } : null;
    if (target === "canvas" && canvasDoc) return { doc: canvasDoc, brandId: domBrand(canvasDoc) };
    return last || (canvasDoc ? { doc: canvasDoc, brandId: domBrand(canvasDoc) } : null);
  };

  const fail = (id, e) => {
    const msg = aiErrorMessage(e);
    upd(id, (r) => { const st = { ...r.steps }; const k = Object.keys(st).find((x) => st[x].s === "active") || "understand"; st[k] = { s: "error", detail: msg }; return { ...r, status: "error", error: msg, steps: st }; });
    if (e && ["not_granted", "sampling_disabled", "capability_disabled", "not_declared"].includes(e.code)) p.onAiBlocked(msg);
    setTimeout(() => save(id), 50);
  };

  /* ---------- the new design core (test view only) ---------- */
  const [corePhoto, setCorePhoto] = useState(null);
  const coreJob = async (id, i, { change = null, again = false } = {}) => {
    const r = runsRef.current.find((x) => x.id === id), x = r.results[i], brand = brands.find((b) => b.id === r.brandId); const signal = ctl.current[id].signal; const prev = x.result && x.result.doc;
    updRes(id, i, { status: "loading", stage: "thinking", chars: 0, error: "" });
    try {
      const assets = (await p.getAssets(brand.id)).filter((a) => a.brandId === brand.id); const logos = (await brandLogos(brand, assets)).map((l) => ({ ...l, id: brand.logos[l.slot] }));
      const brief = buildBrief({ prompt: r.userPrompt || "", copy: r.copy || "", brand, assets, logos, sizes: [{ w: x.W, h: x.H }], reference: r.attachments.reference || null, referenceMode: r.refMode, knownFonts: [...Object.keys(GOOGLE_FONTS), ...Object.keys(CUSTOM_FONTS)] });
      const ph = r.attachments.product, idea = (d) => d && d.core && d.core.plan && d.core.plan.idea; const avoid = [again ? idea(prev) : null, ...runsRef.current.filter((q) => q.brandId === brand.id && q.id !== id).flatMap((q) => q.results.map((z) => idea(z.result && z.result.doc)))].filter(Boolean).slice(0, 4);
      const o = await designCreative({ sample: p.sample(), brief, W: x.W, H: x.H, photo: { data: ph.data, w: ph.w, h: ph.h, assetId: ph.assetId }, reference: r.attachments.reference || null, logos, avoid: change ? [] : avoid, change: change && prev && prev.core ? { plan: prev.core.plan, text: change } : null, signal, onStage: (stage) => updRes(id, i, { stage }) });
      const issues = [...o.problems.map((m) => ({ level: "critical", msg: m[0].toUpperCase() + m.slice(1) + "." })), ...brief.checks.filter((c) => c.level === "fix").map((c) => ({ level: "warn", msg: c.msg }))];
      const res = { doc: o.doc, score: issuesScore(issues), issues, fixed: o.notes, conceptName: "AI-designed (new core)", rationale: o.plan.idea, core: true, review: null, incomplete: null, brandIssues: brandIntegrity(o.doc, brand, assets, [ph.data]) };
      updRes(id, i, (y) => ({ ...y, status: "done", stage: "", result: { ...res, lastRevision: change ? "Revised: " + change : undefined }, versions: [...(y.versions || []), ...(prev ? [prev] : [])].slice(-5) }));
    } catch (e) { updRes(id, i, (y) => ({ ...y, status: y.result ? "done" : "error", stage: "", error: e && e.code && e.message ? e.message : aiErrorMessage(e) })); if (e && e.record) updRes(id, i, { aiRecord: e.record }); }
  };
  const coreFinish = (id) => { const r = runsRef.current.find((x) => x.id === id), sts = r.results.map((x) => (x.result ? creativeStatus(x.result).k : "error")), ok = sts.filter((k) => k !== "error").length; upd(id, (x) => ({ ...x, status: ok ? (sts.every((k) => k === "unreviewed" || k === "complete") ? "done" : "attention") : "error", steps: { ...x.steps, create: { s: ok ? "done" : "error", detail: `${ok} of ${sts.length} designed` }, done: { s: ok === sts.length ? "done" : "warn", detail: "Designed by the AI with the new core. Please judge the look yourself." } } })); setTimeout(() => save(id), 50); };
  const coreStart = async () => {
    const brand = brands.find((b) => b.id === (brandPick !== "auto" ? brandPick : p.brandId)); if (!brand) { p.say("Choose a brand first."); return; }
    const photo = att.product || corePhoto; if (!photo || (!att.product && corePhoto.brandId !== brand.id)) { p.say("Choose a photograph first."); return; }
    const sizes = dims.length ? dims.map((k) => { const [w, h] = k.split("x").map(Number); return { w, h }; }) : [{ w: 1080, h: 1350 }]; const id = uid("run");
    const read = buildBrief({ prompt, copy, brand }); if (!read.message) { p.say("Add your approved advertising content first."); return; }
    const r0 = { id, core: true, at: Date.now(), prompt: prompt.trim() || `New core: ${read.message.blocks[0].text}`, userPrompt: prompt, copy, attachments: { ...(att.reference ? { reference: att.reference } : {}), product: { name: photo.name, data: photo.data, w: photo.w, h: photo.h, assetId: photo.assetId || photo.id } }, refMode, brandId: brand.id, brandName: brand.name, brandHow: "chosen by you", status: "running", missing: [], sizes, jobs: sizes.map((z) => ({ kind: "generate", W: z.w, H: z.h })), plan: null, error: "",
      steps: { understand: { s: "done", detail: `${read.message.blocks.length} pieces of copy, used exactly` }, brand: { s: "done", detail: brand.name }, create: { s: "active", detail: "The AI is planning the design…" } }, results: sizes.map((z) => ({ label: `${z.w}×${z.h}`, kind: "generate", W: z.w, H: z.h, status: "loading", stage: "thinking", chars: 0, versions: [] })) };
    setAll((rs) => [r0, ...rs]); setActive(id); ctl.current[id] = new AbortController();
    for (let i = 0; i < sizes.length; i++) await coreJob(id, i); coreFinish(id);
  };
  const coreAgain = async (id, i, opt) => { if (!ctl.current[id] || ctl.current[id].signal.aborted) ctl.current[id] = new AbortController(); await coreJob(id, i, opt); coreFinish(id); };

  const start = async () => {
    if (!ready || !(prompt.trim() || copy.trim())) return;
    if (CORE_NEXT) return coreStart();
    if (!brands.length) { p.say("Create a brand kit first — the agent designs with your brand."); return; }
    const chosenBrand = brandPick !== "auto" ? brands.find((b) => b.id === brandPick) : null;
    const sizes = dims.map((k) => { const [w, h] = k.split("x").map(Number); const z = SIZE_PRESETS.find((q) => q.w === w && q.h === h); return { w, h, label: z ? z.label : `${w}×${h}` }; });
    /* the universal brief: employees only add instructions when they want something specific */
    const text = prompt.trim() || `Create one professional, agency-quality advertising creative${chosenBrand ? ` for ${chosenBrand.name}` : ""} using the approved content exactly as supplied${att.reference ? ", following the attached reference" : ""}${att.product ? ", featuring the attached product image unchanged" : settings.visuals !== "none" ? ", with professional photography that suits the content and leaves room for the copy" : ""}.${sizes.length ? ` Size: ${sizes.map((z) => `${z.w}x${z.h}`).join(", ")}.` : ""}`;
    const id = uid("run");
    const picked = brandPick !== "auto" ? brandPick : null;
    /* 0. lock the approved copy: the separate field first, else a "CONTENT:" section of the prompt */
    const copyText = copy.trim() ? copy : extractContentSection(text);
    const content = copyText ? parseContent(copyText, { showLabels: wantsLabels(text) }) : null;
    const r0 = { id, at: Date.now(), prompt: text, copy: copy.trim() ? copy : undefined, content: content && content.blocks.length ? content : undefined, attachments: att, pickedBrand: picked, status: "running", steps: { understand: { s: "active" } }, plan: null, results: [], jobs: [], error: "" };
    r0.sizes = sizes.length ? sizes : undefined; r0.refMode = refMode;
    setAll((rs) => [r0, ...rs]); setActive(id); setPrompt(""); setAtt({}); setCopy(""); setShowCopy(false);
    ctl.current[id] = new AbortController(); const signal = ctl.current[id].signal;
    try {
      /* 1. understand */
      const selected = brands.find((b) => b.id === p.brandId);
      const photoNames = (await Promise.all(brands.map(async (b) => { const as = await p.getAssets(b.id); const ph = as.filter((a) => a.category === "product").map((a) => a.name); return `"${b.name}": ${ph.length ? ph.slice(0, 8).join(", ") : "none"}`; }))).join("; ");
      const src = lastSource();
      const raw = await p.sample().json(buildPlanPrompt({ prompt: text + (copy.trim() ? `\n\nAPPROVED ADVERTISING COPY (exact, do not change):\n${copy}` : ""), brands, selectedBrand: selected, context: { product: att.product, reference: att.reference, canvas: docSummary(p.getCanvasDoc()), last: docSummary(src && src.doc), brandPhotos: photoNames } }), { cache: false, signal, modelTier: "default" });
      const plan = validatePlan(raw, { prompt: text });
      /* content pasted without instructions is always a NEW creative — never a resize or edit of whatever is on the canvas */
      if (r0.content && !prompt.trim() && (plan.task === "modify" || plan.task === "adapt")) plan.task = att.reference ? "reference" : "new";
      if (r0.content && plan.task !== "modify" && plan.task !== "adapt") Object.assign(plan, contentForm(r0.content));
      if (sizes.length && plan.task !== "modify") { plan.sizes = sizes; if (plan.task !== "variations") plan.count = 1; } /* the chosen sizes, exactly */
      if (att.reference && plan.task === "new") plan.task = "reference";
      upd(id, { plan, steps: { understand: { s: "done", detail: plan.summary || TASKS[plan.task] }, brand: { s: "active", detail: "Matching the brand…" } } });
      /* 2. brand — strict: a named brand must have its own kit */
      let pick = resolveBrandStrict({ plan, brands, prompt: text, selectedId: (plan.task === "modify" || plan.task === "adapt") && src && src.brandId ? src.brandId : p.brandId, pickedId: picked });
      if (pick.brand && (plan.task === "modify" || plan.task === "adapt") && !picked && src && src.brandId && pick.how.startsWith("your currently selected")) pick = { brand: brands.find((b) => b.id === src.brandId) || pick.brand, how: "the brand of the creative being changed" };
      if (pick.issue) { askBrand(id, pick.issue); return; }
      await proceed(id, pick);
    } catch (e) { fail(id, e); }
  };

  const askBrand = (id, issue) => {
    const msg = { missing: `No brand kit found for “${issue.mentioned}”.`, unsure: `“${issue.mentioned}” doesn't exactly match a brand kit.`, multiple: `Your request mentions ${issue.mentioned}.`, conflict: `Your prompt names “${issue.mentioned}” but a different brand is chosen in the brand menu.`, choose: "No brand was named and none is selected." }[issue.kind];
    upd(id, (r) => ({ ...r, status: "needs-brand", brandIssue: issue, steps: { ...r.steps, brand: { s: "warn", detail: `${msg} Waiting for you — nothing was generated.` } } }));
    setTimeout(() => save(id), 50);
  };
  const confirmBrand = async (id, brandId) => {
    const brand = brands.find((b) => b.id === brandId); if (!brand) return;
    upd(id, (r) => ({ ...r, status: "running", brandIssue: null }));
    if (!ctl.current[id] || ctl.current[id].signal.aborted) ctl.current[id] = new AbortController();
    try { await proceed(id, { brand, how: "confirmed by you" }); } catch (e) { fail(id, e); }
  };

  const proceed = async (id, pick) => {
    const r = runsRef.current.find((x) => x.id === id); const plan = r.plan; const text = r.prompt; const att = r.attachments || {};
    const brand = pick.brand;
    delete ctxs.current[id];
    const assets = (await p.getAssets(brand.id)).filter((a) => a.brandId === brand.id);
    const logos = await brandLogos(brand, assets);
    const photos = assets.filter((a) => a.category === "product").sort((a, b) => b.w * b.h - a.w * a.h);
    /* which visual does this creative use? */
    const ov = settings.visuals || "auto";
    let vmode;
    if (att.product) vmode = "attached";
    else if (ov === "chatgpt") vmode = "chatgpt";
    else if (ov === "none") vmode = "none";
    else if (ov === "brand") vmode = photos.length ? "brand" : "none";
    else if (plan.task === "modify" || plan.task === "adapt") vmode = "none";
    else if (plan.visual === "new-image") vmode = "chatgpt";
    else if (plan.visual === "none") vmode = "none";
    else if (photos.length) vmode = "brand";
    else vmode = plan.needsProductPhoto || plan.visual === "brand-photo" ? "chatgpt" : "none";
    /* deterministic: the user's own prompt asks for photography and no photo was chosen → generate one */
    const wantsPhoto = plan.task !== "modify" && plan.task !== "adapt" && promptWantsPhoto(text);
    if (wantsPhoto && vmode === "none") vmode = "chatgpt";
    const photo = vmode === "attached" ? { id: "att-" + id, category: "product", ...att.product } : vmode === "brand" ? photos[0] : null;
    const needVisual = vmode === "chatgpt";
    const missing = [];
    if (!logos.length) missing.push("no logo uploaded — none will be invented");
    const brandDetail = `${brand.name} — ${pick.how}${missing.length ? ` · ${missing.join(", ")}` : ""}`;
    p.setBrandId(brand.id);
    /* 3. route */
    let sourceDoc = null;
    if (plan.task === "modify" || plan.task === "adapt") {
      const src = lastSource(plan.modifyTarget);
      if (!src) throw new Error("There's no creative to " + (plan.task === "modify" ? "modify" : "adapt") + " yet. Generate one first, or open one in the editor.");
      if (src.brandId && src.brandId !== brand.id) throw new Error(`The creative you want to change belongs to a different brand, not ${brand.name}. Generate a new ${brand.name} creative instead.`);
      sourceDoc = src.doc;
    }
    const autoProv = needVisual ? await activeProvider(true).catch(() => null) : null; const autoLabel = autoProv ? autoProv.label : null;
    const jobs = routeJobs(plan, { photo, sourceDoc, defaultSize: { w: 1080, h: 1080, label: "Square post" }, needVisual });
    if (!jobs.length) throw new Error("The agent couldn't turn this request into a creative task.");
    const form = r.content ? { brief: `${plan.objective}\nOriginal request: ${text}`, ...contentForm(r.content), purpose: plan.creativeType, audience: plan.audience || brand.audience, style: plan.style } : cleanForm({ brief: `${plan.objective}\nOriginal request: ${text}`, headline: plan.headline, subheadline: plan.subheadline, cta: plan.cta, purpose: plan.creativeType, audience: plan.audience || brand.audience, style: plan.style, copyMode: plan.copyMode, referenceNotes: plan.referenceNotes });
    /* the latest reference wins: the one attached now, else the newest in the brand kit */
    const refsAll = assets.filter((a) => a.category === "reference").sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    let refStyle = null;
    if (r.content && plan.task !== "modify" && plan.task !== "adapt") {
      upd(id, (x) => ({ ...x, steps: { ...x.steps, route: { s: "active", detail: "Studying the reference…" } } }));
      refStyle = await analyzeReference(att.reference || refsAll[0] || null, r.content, brand, r.refMode || "balanced").catch((e) => { if (e && e.code === "cancelled") throw e; return null; });
    }
    if (att.reference && !refStyle && r.refMode !== "inspired") refStyle = { mode: r.refMode || "balanced", kind: "layout", blueprint: null, refName: att.reference.name || "reference" };
    ctxs.current[id] = { brand, assets, logos, photo, refs: refsAll, userRef: att.reference || null, plan, form, sourceDoc, content: r.content || null, refStyle, refImage: att.reference || (refStyle && refStyle.refId ? refsAll.find((q) => q.id === refStyle.refId) : null) || null };
    const routeDetail = (refStyle && refStyle.blueprint ? `Reference design read (${refStyle.blueprint.panels.length} panel${refStyle.blueprint.panels.length === 1 ? "" : "s"}, ${refStyle.blueprint.slots.length} areas) · ${(INFLUENCE[refStyle.mode] || "").split(" —")[0]} · ` : refStyle && refStyle.composition ? `Reference: ${refStyle.kind === "layout" ? "layout" : "photo style"} → ${COMPOSITIONS[refStyle.composition].toLowerCase()} · ` : "") + (r.content ? `exact copy locked (${r.content.blocks.length} blocks) · ` : "") + `${TASKS[plan.task]} → ${jobs.length} creative${jobs.length > 1 ? "s" : ""} (${[...new Set(jobs.map((j) => `${j.W}×${j.H}`))].join(", ")})${photo ? ` · photo: ${att.product ? "your attachment" : photo.name}` : needVisual ? ` · new visual: ${autoLabel ? "generated by " + autoLabel : "ChatGPT fallback (automatic generation not set up)"}` : " · no photo"}`;
    upd(id, (x) => ({ ...x, brandId: brand.id, brandName: brand.name, brandHow: pick.how, missing, form, sourceDoc, jobs, needVisual, vmode, refStyle, results: jobs.map((j) => ({ label: j.label, kind: j.kind, concept: j.concept, W: j.W, H: j.H, status: "loading", stage: "thinking", chars: 0 })),
      steps: { understand: x.steps.understand, brand: { s: "done", detail: brandDetail }, route: { s: "done", detail: routeDetail }, create: { s: "active" }, review: { s: settings.review ? "pending" : "skip" }, ...(needVisual ? { visual: { s: "pending", detail: "After the layouts are ready" } } : {}) } }));
    /* 4-6. generate, review, correct */
    await Promise.all(jobs.map((_, i) => runJob(id, i)));
    finishRun(id);
  };

  /* the visual already generated for this run (in any layout, undo step, or saved to the brand's assets) */
  const previousVisual = async (r) => {
    const docs = [];
    r.results.forEach((x) => { if (x.result && x.result.doc) docs.push(x.result.doc); (x.versions || []).forEach((v) => docs.push(v)); });
    for (const d of docs) {
      const e = d.elements.find((q) => q.type === "image" && !q.placeholder && !q.hidden && typeof q.src === "string" && q.src.startsWith("data:image/") && (q.name === "Generated visual" || q.name === "ChatGPT visual" || (r.visual && r.visual.assetId && q.assetId === r.visual.assetId)));
      if (e) return { data: e.src, assetId: e.assetId };
    }
    if (!r.brandId || !r.visual || r.visual.status !== "done") return null;
    try {
      const as = (await p.getAssets(r.brandId)).filter((a) => a.brandId === r.brandId && typeof a.data === "string");
      const byId = r.visual.assetId && as.find((a) => a.id === r.visual.assetId);
      if (byId) return { data: byId.data, assetId: byId.id };
      /* runs saved before the asset id was recorded: accept the AI visual saved for this brand during this run ONLY when
         the match is unambiguous — exactly one candidate in the run's window, and no other run of this brand started in
         that window. Otherwise nothing is guessed and the creative reports why. */
      const t0 = r.at || 0, t1 = t0 + 30 * 60e3;
      const hits = as.filter((a) => /^AI visual/i.test(a.name || "") && a.createdAt >= t0 && a.createdAt <= t1);
      const rivals = runsRef.current.filter((o) => o.id !== r.id && o.brandId === r.brandId && (o.at || 0) >= t0 - 30 * 60e3 && (o.at || 0) <= t1);
      if (hits.length === 1 && !rivals.some((o) => hits[0].createdAt >= (o.at || 0))) return { data: hits[0].data, assetId: hits[0].id, legacy: true };
      if (hits.length) return { ambiguous: true, count: hits.length };
      return null;
    } catch (_) { return null; }
  };
  const placePrevious = async (id, i) => {
    const r = runsRef.current.find((x) => x.id === id); if (!r) return false;
    const v = await previousVisual(r); if (!v) return false;
    if (v.ambiguous) { updRes(id, i, (y) => ({ ...y, result: y.result ? { ...y.result, issues: [{ level: "critical", msg: `This creative's original photo couldn't be identified unambiguously (${v.count} possible images in the brand library from the same time), so none was placed automatically. Choose it in the editor or generate a new visual.` }, ...(y.result.issues || []).filter((q) => !/couldn't be identified unambiguously/.test(q.msg))] } : y.result })); return false; }
    await importVisual(id, dataURLToFile(v.data, "generated-visual.png"), i, { source: "this run", reuse: true, assetId: v.assetId });
    return true;
  };
  const regenerate = async (id, i) => {
    if ((runsRef.current.find((x) => x.id === id) || {}).core) return coreAgain(id, i, { again: true });
    if (!ctl.current[id] || ctl.current[id].signal.aborted) ctl.current[id] = new AbortController();
    const before = runsRef.current.find((x) => x.id === id);
    const prevDoc = before && before.results[i] && before.results[i].result && before.results[i].result.doc;
    const pv0 = before ? await previousVisual(before) : null; const prevVisual = pv0 && !pv0.ambiguous ? pv0 : null;
    repaired.current.add(id + ":" + i); /* this function places the photo itself */
    const tried = ((before && before.results[i] && before.results[i].tried) || []).concat(prevDoc && prevDoc.engine ? [prevDoc.engine.composition] : []).concat(prevDoc && prevDoc.engine && prevDoc.engine.engineB && prevDoc.engine.engineB.variant ? ["vf:" + prevDoc.engine.engineB.variant] : []);
    try { await runJob(id, i, { skip: tried }); } catch (e) { updRes(id, i, { status: "error", error: aiErrorMessage(e) }); }
    if (tried.length) updRes(id, i, (y) => ({ ...y, tried: [...new Set(tried)].slice(-5) }));
    const now = runsRef.current.find((x) => x.id === id);
    const cur = now && now.results[i];
    if (cur && cur.result && prevDoc && !hasPlaceholder(prevDoc)) updRes(id, i, (y) => ({ ...y, versions: [...(y.versions || []), prevDoc].filter((v) => !hasPlaceholder(v)).slice(-5) }));
    if (cur && cur.result && hasPlaceholder(cur.result.doc)) {
      /* the new layout needs its photo: reuse the one already generated, otherwise generate it */
      if (prevVisual) await importVisual(id, dataURLToFile(prevVisual.data, "generated-visual.png"), i, { source: "this run", reuse: true, assetId: prevVisual.assetId });
      else if (now.needVisual) await prepareVisual(id);
    }
    repaired.current.delete(id + ":" + i);
    setTimeout(() => save(id), 50);
  };
  /* the full image prompt for a layout waiting for its photo (used for the first request and for a re-planned concept) */
  const composeVisualPrompt = (c, first, geo, brief, fallback) => {
    let prompt = buildChatGPTPrompt({ brand: c.brand, plan: c.plan, brief, geo, fallback });
    if (c.refStyle && c.refStyle.photoStyle) prompt += `\nPHOTOGRAPHIC STYLE FROM THE USER'S REFERENCE: ${c.refStyle.photoStyle}`;
    /* one placement instruction only: the measured clear region (from the rendered layout) says WHERE; the reference
       blueprint adds WHAT the subject is and that the region outside it carries the design's panels */
    if (first && first.engine && first.engine.composition === "reference" && first.engine.blueprint) prompt += referenceSubjectBrief(first.engine.blueprint, geo);
    if (c.content) prompt += "\nThe photograph is placed in its own area of the layout; all copy is set separately, so the image must contain no text at all.";
    return prompt;
  };
  /* ---------- Phase 5: ChatGPT visual ---------- */
  const prepareVisual = async (id) => {
    const r = runsRef.current.find((x) => x.id === id); if (!r) return;
    const waiting = r.results.map((x, i) => [x, i]).filter(([x]) => x.result && hasPlaceholder(x.result.doc));
    if (!waiting.length) return;
    const first = waiting[0][0].result.doc;
    const geo = visualGeometry(first);
    const vfB = first.engine && first.engine.composition === "visual-first" && first.engine.engineB;
    if (vfB) {
      /* engine B: the visual base prompt comes straight from the plan (no second art-direction call) */
      const c = await ensureCtx(r).catch(() => null); if (!c) return;
      const prompt = basePrompt({ concept: vfB.concept, brand: c.brand, W: first.width, H: first.height, img: geo && geo.aspect ? { w: geo.aspect.w, h: geo.aspect.h } : undefined, standards: categoryStandards(c.brand).text, photoStyle: c.refStyle && c.refStyle.photoStyle });
      const leaks = foreignBrandLeaks(prompt, c.brand, brands);
      if (leaks.length) { upd(id, (x) => ({ ...x, visual: { status: "error", geo }, steps: { ...x.steps, visual: { s: "error", detail: `Stopped: the image prompt referenced another brand (${leaks.join(", ")}).` } } })); return; }
      const auto = await activeProvider(true).catch(() => null);
      upd(id, (x) => ({ ...x, status: "awaiting", visual: { status: "waiting", geo, prompt, brief: true, auto: !!auto, engine: "visual-first" }, steps: { ...x.steps, visual: { s: "active", detail: auto ? "Visual base planned — generating it…" : "Visual base planned — automatic image generation isn't set up" }, done: { s: "pending", detail: "Waiting for your visual" } } }));
      if (auto) return autoVisual(id);
      setTimeout(() => save(id), 50); return;
    }
    const closeLayout = r.refMode === "close" && r.refStyle && r.refStyle.kind === "layout";
    if (closeLayout && (!geo || !geo.region || !first.engine || first.engine.composition !== "reference" || waiting[0][0].result.issues.some(x=>x.level==="critical" && /Close reference adaptation|Reference blueprint was not available|No clear image area/.test(x.msg)))) {
      const msg="The reference composition could not be validated before generating a photo. No image credits were used. The draft needs a larger canvas, a different reference or Balanced adaptation.";
      upd(id,x=>({...x,status:"attention",visual:{status:"preflight-blocked",error:msg},steps:{...x.steps,visual:{s:"error",detail:msg},done:{s:"warn",detail:"Draft only — reference layout not validated"}}}));
      setTimeout(()=>save(id),50); return;
    }
    upd(id, (x) => ({ ...x, status: "awaiting", visual: { status: "preparing", geo }, steps: { ...x.steps, visual: { s: "active", detail: "The AI is writing the photo brief…" }, done: { s: "pending", detail: "Waiting for your visual" } } }));
    let brief = null;
    try {
      const c = await ensureCtx(r); const sample = p.sample();
      const max = await imageLimit(sample); const imgs = [];
      if (max) { imgs.push(await renderForReview(first, 900)); if (c.userRef && SENDABLE.test(c.userRef.data) && max > 1) imgs.push(dataToBlob(c.userRef.data)); }
      const raw = await sample.json(buildVisualBriefPrompt({ brand: c.brand, plan: c.plan, request: r.prompt, geo, hasLayoutImage: imgs.length > 0, hasReference: imgs.length > 1, refScene: c.refStyle && c.refStyle.blueprint && c.refStyle.blueprint.photo && c.refStyle.blueprint.photo.subject ? c.refStyle.blueprint.photo.subject.desc : "" }), { cache: false, signal: ctl.current[id] && !ctl.current[id].signal.aborted ? ctl.current[id].signal : undefined, modelTier: "default", ...(imgs.length ? { images: imgs, imageLabels: ["rendered layout", "reference image"] } : {}) });
      if (raw && typeof raw === "object" && !Array.isArray(raw)) brief = raw;
    } catch (e) { if (e && e.code === "cancelled") return; }
    const c = await ensureCtx(r).catch(() => null);
    if (!c) return;
    let prompt = composeVisualPrompt(c, first, geo, brief, waiting[0][0].result.imagePrompt);
    let leaks = foreignBrandLeaks(prompt, c.brand, brands);
    if (leaks.length) { prompt = buildChatGPTPrompt({ brand: c.brand, plan: c.plan, brief: null, geo, fallback: "" }); leaks = foreignBrandLeaks(prompt, c.brand, brands); }
    if (leaks.length) { upd(id, (x) => ({ ...x, visual: { status: "error", geo }, steps: { ...x.steps, visual: { s: "error", detail: `Stopped: the image prompt referenced another brand (${leaks.join(", ")}).` } } })); return; }
    const auto = await activeProvider(true).catch(() => null);
    upd(id, (x) => ({ ...x, visual: { status: "waiting", geo, prompt, brief: !!brief, auto: !!auto }, steps: { ...x.steps, visual: { s: "active", detail: auto ? "Prompt ready — generating the visual…" : `Prompt ready (${geo ? geo.aspect.label : "square"}) — automatic image generation isn't set up, so create it in ChatGPT and paste it here` } } }));
    if (auto) return autoVisual(id);
    setTimeout(() => save(id), 50);
  };
  /* automatic visual: the company server generates the image, then it is placed exactly like a pasted one */
  /* originality of a new photograph against the uploaded reference: a measurable pixel comparison (catches the reference
     itself, re-used) and a visual comparison by the vision model (catches the same scene recreated) */
  const checkOriginality = async (c, data, signal) => {
    const ref = c && c.refImage && c.refImage.data; if (!ref || !SENDABLE.test(ref)) return null;
    const bp = c.refStyle && c.refStyle.blueprint;
    let pixel = null; try { pixel = await pixelSimilarity(ref, data, bp && bp.photo); } catch (_) {}
    let ai = null;
    try { if ((await imageLimit(p.sample())) >= 2) ai = readOriginality(await p.sample().json(originalityPrompt({ preserved: c.photo ? ["the supplied product"] : [] }), { cache: false, modelTier: "default", images: [dataToBlob(ref), dataToBlob(data)], imageLabels: ["reference advertisement", "new photograph"], signal })); }
    catch (e) { if (e && e.code === "cancelled") throw e; }
    const reused = !!(pixel && pixel.score >= REUSED);
    return { pixel, ai, reused, tooClose: reused || !!(ai && ai.tooClose), checked: !!ai };
  };
  const autoVisual = async (id) => {
    const r = runsRef.current.find((x) => x.id === id); if (!r || !r.visual || !r.visual.prompt) return;
    const { geo } = r.visual;
    if (!ctl.current[id] || ctl.current[id].signal.aborted) ctl.current[id] = new AbortController();
    const signal = ctl.current[id].signal;
    const c = await ensureCtx(r).catch(() => null);
    /* originality: the reference is NOT sent to the image model (it pulls the model towards recreating the same scene);
       its style and design language arrive as words in the brief. Only a supplied product photo would be attached. */
    const refs = [];
    const prompt = r.visual.prompt;
    const shape = geo ? geo.aspect.label : "square";
    /* shared company queue: tell people when others' images are ahead of theirs */
    const st = await serverStatus(true).catch(() => null); const qq = st && st.ai && st.ai.queue && st.ai.queue.image;
    const queued = qq && qq.active >= qq.capacity ? ` — ${qq.waiting + 1} image${qq.waiting ? "s" : ""} from colleagues ahead of yours in the company queue` : "";
    upd(id, (x) => ({ ...x, status: "awaiting", visual: { ...x.visual, status: "generating", error: null }, steps: { ...x.steps, visual: { s: "active", detail: `Generating the ${shape} visual${refs.length ? " from your reference" : ""}${queued || " — this usually takes under a minute…"}` } } }));
    /* reliability and recovery: transient failures are retried within limits; a safety decline is never resent — the photo
       is re-planned as a genuinely different, compliant concept; when generation can't succeed, an approved image from
       this brand's own library is used; otherwise the limitation is reported and the creative stays incomplete. */
    const aspect = geo ? { w: geo.aspect.w, h: geo.aspect.h } : { w: 1024, h: 1024 };
    const attempts = [...((r.visual && r.visual.attempts) || [])];
    const declined = new Set((r.visual && r.visual.declined) || []);
    const note = (a) => { attempts.push({ at: Date.now(), ...a }); upd(id, (x) => ({ ...x, visual: { ...x.visual, attempts: [...attempts], declined: [...declined] } })); };
    const step = (detail) => upd(id, (x) => ({ ...x, steps: { ...x.steps, visual: { s: "active", detail } } }));
    let calls = 0; let lastErr = null; let used = null;
    /* creatives saved before this system: their earlier safety decline counts — that request is not resent */
    if (!attempts.length && r.visual && /safety (rules|system)/i.test(r.visual.error || "")) { declined.add(requestKey(prompt, refs)); lastErr = { kind: "safety", code: "refused", label: "declined by the image provider's safety system", categories: [] }; note({ purpose: "requested photo (earlier attempt)", outcome: "failed", kind: "safety", detail: r.visual.error }); }
    const tryGen = async (p0, refs0, purpose) => {
      const key = requestKey(p0, refs0);
      if (declined.has(key)) { note({ purpose, outcome: "skipped", why: "this exact request was already declined by the provider's safety system — it is never resent" }); return null; }
      if (calls >= MAX_IMAGE_CALLS_PER_VISUAL) { note({ purpose, outcome: "skipped", why: `automatic image calls for this visual are capped at ${MAX_IMAGE_CALLS_PER_VISUAL}` }); return null; }
      calls++;
      try { const img = await generateImage(p0, { aspect, references: refs0, signal }); note({ purpose, outcome: "ok", refs: refs0.length }); return img; }
      catch (e) {
        if (e && e.code === "cancelled") throw e;
        const k = classifyImageError(e); lastErr = k;
        if (k.kind === "safety") declined.add(key);
        note({ purpose, outcome: "failed", kind: k.kind, code: k.code, detail: (k.detail || k.message || "").slice(0, 300), categories: k.categories });
        return null;
      }
    };
    try {
      let img = await tryGen(prompt, refs, "requested photo");
      let finalPrompt = prompt;
      /* transient problems: one more try with the same request (after a pause) */
      if (!img && lastErr && ["rate", "network", "timeout", "provider"].includes(lastErr.kind)) {
        step(`The image provider had a temporary problem (${lastErr.label}) — trying once more in ${Math.round(lastErr.waitMs / 1000)} s…`);
        await new Promise((res, rej) => { const t = setTimeout(res, lastErr.waitMs); signal.addEventListener("abort", () => { clearTimeout(t); rej({ code: "cancelled" }); }, { once: true }); });
        img = await tryGen(prompt, refs, "retry after a temporary problem");
      }
      /* an attachment the provider couldn't use: try without it (the reference's style is already described in words) */
      if (!img && lastErr && ["attachment", "format"].includes(lastErr.kind) && refs.length) {
        step("The provider couldn't use the attached reference image — generating from the written brief only…");
        img = await tryGen(r.visual.prompt, [], "retry without the reference attachment");
        if (img) finalPrompt = r.visual.prompt;
      }
      /* safety decline: re-plan a genuinely different, compliant concept (text AI), never resubmit the same request */
      if (!img && lastErr && lastErr.kind === "safety" && c) {
        step("The provider's safety system declined that photo — planning a different, compliant concept…");
        const std = categoryStandards(c.brand);
        let concept = null;
        try {
          concept = await p.sample().json(compliantConceptPrompt({ brand: c.brand, objective: c.plan && c.plan.objective, copy: c.content ? c.content.blocks.map((b) => b.text).join(" / ") : "", refStyle: c.refStyle, declinedPrompt: r.visual.prompt, categories: lastErr.categories, standards: std.text }), { cache: false, modelTier: "default", signal });
        } catch (e) { if (e && e.code === "cancelled") throw e; note({ purpose: "compliant concept", outcome: "failed", kind: "planning", detail: aiErrorMessage(e) }); }
        if (concept && typeof concept === "object" && concept.subject) {
          const first = (r.results.find((x) => x.result && hasPlaceholder(x.result.doc)) || {}).result;
          const p2 = composeVisualPrompt(c, first && first.doc, geo, { ...concept, avoid: [...(Array.isArray(concept.avoid) ? concept.avoid : []), std.avoid].filter(Boolean), subject: `${concept.subject}${concept.people ? `. People: ${concept.people}` : ""}` }, "");
          const leaks = foreignBrandLeaks(p2, c.brand, brands);
          if (!leaks.length) {
            step("Generating the re-planned photo…");
            img = await tryGen(p2, [], "re-planned compliant concept");
            if (img) { finalPrompt = p2; used = { kind: "concept", why: concept.why || "" }; }
          }
        }
      }
      /* originality against the reference: one bounded regeneration when the new photo recreates the reference's scene */
      let originality = null;
      if (img && c && c.refImage) {
        step("Checking the new photo is original (not a copy of the reference)…");
        originality = await checkOriginality(c, img.data, signal);
        if (originality && originality.tooClose) {
          const p2 = finalPrompt + `\n\nORIGINALITY CORRECTION: the previous attempt recreated the reference's scene${originality.ai && originality.ai.avoid ? ` (${originality.ai.avoid})` : ""}. Create a clearly different scene: different setting or viewpoint, different people and poses, a different camera angle.`;
          step("The new photo was too close to the reference — generating a clearly different scene (one automatic correction)…");
          const img2 = await tryGen(p2, [], "originality correction");
          if (img2) { const o2 = await checkOriginality(c, img2.data, signal); if (!o2 || !o2.tooClose || ((o2.ai && o2.ai.copied) || 0) < ((originality.ai && originality.ai.copied) || 0)) { img = img2; finalPrompt = p2; originality = o2; } }
        }
      }
      if (img) {
        upd(id, (x) => ({ ...x, visual: { ...x.visual, originality, prompt: finalPrompt, recovered: used || (attempts.filter((a) => a.outcome === "failed").length ? { kind: "retry" } : null) } }));
        await importVisual(id, dataURLToFile(img.data, "generated-visual.png"), undefined, { source: img.providerName, refs: img.usedReferences, recovered: used || null });
        return;
      }
      /* still no photo: an approved image from this brand's own library (never another brand's) */
      if (c && lastErr && lastErr.kind !== "cancelled") {
        const cands = libraryCandidates(c.assets, c.brand, { aspect });
        let pick = null, why = "";
        if (cands.length) {
          step(`No new photo could be generated (${lastErr.label}) — choosing an approved image from the ${c.brand.name} library…`);
          try {
            const raw = await p.sample().json(libraryPickPrompt({ brand: c.brand, objective: c.plan && c.plan.objective, copy: c.content ? c.content.blocks.map((b) => b.text).join(" / ") : "", standards: categoryStandards(c.brand).text, n: cands.length }), { cache: false, modelTier: "default", signal, images: cands.map((a) => dataToBlob(a.data)), imageLabels: cands.map((a, i) => `library image ${i + 1}: ${a.name}`) });
            const k = Math.round(Number(raw && raw.pick)); if (k >= 1 && k <= cands.length) { pick = cands[k - 1]; why = String((raw && raw.why) || "").slice(0, 200); }
            else note({ purpose: "brand library", outcome: "none suitable", why: String((raw && raw.why) || "").slice(0, 200) });
          } catch (e) {
            if (e && e.code === "cancelled") throw e;
            /* the AI couldn't look (e.g. the same account is out of credit): use the brand's most recent generated photo of the right shape */
            pick = null; why = "The library could not be reviewed; no unverified photograph was selected.";
          }
        }
        if (pick) {
          note({ purpose: "brand library", outcome: "ok", asset: pick.name, why });
          upd(id, (x) => ({ ...x, visual: { ...x.visual, recovered: { kind: "library", asset: pick.name, why } } }));
          await importVisual(id, dataURLToFile(pick.data, pick.name || "library-image.png"), undefined, { library: { name: pick.name, why, reason: lastErr.label }, assetId: pick.id });
          return;
        }
      }
      throw lastErr ? { code: lastErr.code, message: lastErr.message, kind: lastErr.kind, label: lastErr.label, admin: lastErr.admin } : { code: "unknown", message: "No image could be produced." };
    } catch (e) {
      const stopped = e && e.code === "cancelled";
      const lib = c ? libraryCandidates(c.assets, c.brand, { aspect }).length : 0;
      const msg = stopped ? "Stopped." : `No photo could be produced automatically: ${e.label || aiErrorMessage(e)}.${e.kind === "safety" ? " A re-planned, compliant concept was tried once; the declined request was not resent." : ""}${e.admin ? " " + e.admin : ""}${lib ? "" : ` The ${c ? c.brand.name : "brand"} library has no approved photos to use instead — add some under Brand kit → Asset library, or paste an image here.`} The creative stays incomplete until a photo is placed.`;
      upd(id, (x) => ({ ...x, status: "awaiting", visual: { ...x.visual, status: "waiting", error: stopped ? null : msg, attempts: [...attempts], declined: [...declined] }, steps: { ...x.steps, visual: { s: stopped ? "active" : "error", detail: stopped ? "Stopped — generate it again, or paste your own image" : msg } } }));
      setTimeout(() => save(id), 50);
    }
  };
  const importVisual = async (id, file, only, meta) => {
    const auto = !!(meta && meta.source); const reuse = !!(meta && meta.reuse);
    if (!file || !file.type || !file.type.startsWith("image/")) { p.say("That isn't an image. Copy or download the picture, then paste or drop it here."); return; }
    const r = runsRef.current.find((x) => x.id === id); if (!r) return;
    let img;
    try { const { src, w, h } = await readImage(file, false); img = { data: src, w, h, name: file.name || "chatgpt-visual.png" }; } catch (_) { p.say("That image couldn't be read."); return; }
    if (!ctl.current[id] || ctl.current[id].signal.aborted) ctl.current[id] = new AbortController();
    const signal = ctl.current[id].signal;
    const c = await ensureCtx(r);
    /* the reference is inspiration only: it (or a lightly edited copy of it) is never placed as the creative's photograph */
    if (c.refImage && c.refImage.data && SENDABLE.test(c.refImage.data) && !(meta && (meta.reuse || meta.library))) {
      const px = await pixelSimilarity(c.refImage.data, img.data, c.refStyle && c.refStyle.blueprint && c.refStyle.blueprint.photo).catch(() => null);
      if (px && px.score >= REUSED) { p.say("That image is the uploaded reference itself (or a lightly edited copy of it). The reference is used only for inspiration — use a new photograph."); if (only == null) upd(id, (x) => ({ ...x, visual: { ...(x.visual || {}), status: "error", error: "The reference image can't be used as the photograph." } })); return; }
    }
    const originality = (r.visual && r.visual.originality) || null;
    const origIssues = originality && originality.tooClose ? [{ level: "critical", msg: `The photograph recreates the reference's scene${originality.ai ? ` (similarity ${originality.ai.copied}/100${originality.ai.flags.length ? ": " + originality.ai.flags.map((f) => ({ sameSetting: "same setting", samePeopleOrPoses: "same people or poses", sameCameraAngle: "same camera angle", sameArrangement: "same arrangement" }[f])).join(", ") : ""})` : ""} even after one automatic correction. Regenerate for a different scene.` }] : [];
    const origNote = originality ? `Originality against your reference: ${originality.ai ? `visual comparison ${originality.ai.copied}/100 similar (${originality.tooClose ? "too close" : "a different scene"})` : "visual comparison unavailable"}${originality.pixel ? `, pixel similarity ${Math.round(originality.pixel.score * 100)}%` : ""}.` : null;
    const focus = (r.visual && r.visual.geo && r.visual.geo.focus) || { x: 0.5, y: 0.5 };
    let assetId = meta && meta.assetId;
    const lib = meta && meta.library;
    if (settings.saveVisuals && only == null && !reuse && !lib) { try { const a = await p.onSaveVisual(c.brand.id, `${auto ? "AI visual" : "Pasted visual"} ${new Date().toLocaleDateString()}.png`, img.data); assetId = a && a.id; } catch (_) {} }
    const targets = r.results.map((x, i) => i).filter((i) => (only == null || i === only) && r.results[i].result && hasPlaceholder(r.results[i].result.doc));
    if (!targets.length) { p.say("There's no photo area waiting in this creative."); return; }
    if (only == null) upd(id, (x) => ({ ...x, visual: { ...(x.visual || {}), status: "placing", imported: { w: img.w, h: img.h } }, steps: { ...x.steps, visual: { s: "active", detail: `Placing the ${img.w}×${img.h} image into ${targets.length} layout${targets.length > 1 ? "s" : ""}…` } } }));
    await Promise.all(targets.map(async (i) => {
      const onStage = (stage) => updRes(id, i, { busy: stage });
      onStage("placing");
      try {
        const x = runsRef.current.find((q) => q.id === id).results[i];
        const placedNote = lib ? `No new photo could be generated (${lib.reason}), so the approved image "${lib.name}" from the ${c.brand.name} library was placed${lib.why ? ` — ${lib.why}` : ""}.` : meta && meta.recovered && meta.recovered.kind === "concept" ? `The first photo request was declined by the provider's safety system, so the photo was re-planned as a different, compliant concept${meta.recovered.why ? ` (${meta.recovered.why})` : ""} and generated with ${meta.source}.` : reuse ? `Reused the visual already generated for this run (${img.w}×${img.h}) — no new image was generated.` : auto ? `Generated a new ${img.w}×${img.h} visual with ${meta.source}${meta.refs ? " using your reference" : c.refImage ? " inspired by your reference (the reference itself is never sent to the image model or reused)" : ""} and placed it as an editable image layer.` : `Placed your pasted visual (${img.w}×${img.h}) as an editable image layer.`;
        if (x.result.engine && x.result.doc.engine && x.result.doc.engine.content) {
          /* auto-layout creative, either engine: BOTH engines lay the exact copy out on the SAME real photograph, every
             candidate is rendered and validated, the orchestrator ranks them (validity is a gate, design quality ranks,
             the reference stays authoritative), then the AI review may compare the best alternatives. No new image. */
          const content = x.result.doc.engine.content; const W = x.result.doc.width, H = x.result.doc.height;
          const eng0 = x.result.doc.engine; const plannedB = eng0.composition === "visual-first" && !!eng0.engineB;
          const rs = c.refStyle || {};
          const photo = { data: img.data, w: img.w, h: img.h, assetId, focus };
          const tried = x.tried || [];
          const triedA = tried.filter((k) => k !== eng0.composition && k !== "visual-first" && !String(k).startsWith("vf:")); /* after Regenerate: a structure not already shown */
          const e = await engineLayout({ c, content, W, H, photo, prefer: plannedB ? null : eng0.composition, runId: id, skip: triedA });
          let bC = [], analysis = null;
          try {
            const concept = plannedB ? eng0.engineB.concept : rs.blueprint && rs.mode !== "inspired" ? conceptFromBlueprint(untint(rs.blueprint), { W, H }) : null;
            const logo0 = c.logos[0] ? { data: c.logos[0].data, w: c.logos[0].w, h: c.logos[0].h, ink: await logoInk(c.logos[0].data) } : null;
            analysis = await analyzeBase(img.data, W, H, { subject: e.subject, concept });
            const vopts = { content, brand: c.brand, requireImage: true, logoData: logo0 && logo0.data, W, H, subject: e.subject };
            const shown = new Set(tried.filter((k) => String(k).startsWith("vf:")).map((k) => k.slice(3)));
            bC = (await layoutsOnBase({ W, H, brand: c.brand, content, logo: logo0, base: photo, analysis, concept, subject: e.subject, validateOpts: vopts, scoreCandidate, validateCreative, look: rs.blueprint && rs.mode !== "inspired" ? lookFromBlueprint(untint(rs.blueprint)) : null })).filter((k) => !shown.has(k.variant));
          } catch (err) { console.warn("[orchestrate] visual-first candidates unavailable", err); }
          const referenceExpected = rs.mode !== "inspired" && (rs.kind === "layout" || (c.userRef && !rs.kind));
          const o = orchestrate({ aCands: e.candidates, bCands: bC, mode: rs.mode || "balanced", referenceExpected, planned: plannedB ? "B" : "A", keep: rs.kind === "layout" && !(rs.blueprint && rs.mode !== "inspired") && rs.mode !== "inspired" ? rs.composition || null : null, W, H });
          const best = o.best;
          const label = (k) => (k.engineId === "B" ? "visual-first" : k.composition) + (k.variant ? ` (${k.variant})` : "");
          best.doc.engine.selection = { reason: o.reason, chosen: label(best), engine: best.engineId, quality: best.quality.score, considered: o.candidates.slice(0, 10).map((k) => ({ layout: label(k), engine: k.engineId, score: Math.round(k.score), quality: k.quality.score, problems: [...k.validation.issues.filter((q) => q.level === "critical").map((q) => q.msg), ...k.quality.poor].slice(0, 3) })) };
          best.doc.engine.subject = e.subject || null;
          if (rs.blueprint && referenceExpected) { best.doc.engine.refBlueprint = rs.blueprint; best.doc.engine.refMode = rs.mode || "balanced"; }
          if (best.engineId === "B") best.doc.engine.engineB = { ...(best.doc.engine.engineB || {}), concept: plannedB ? eng0.engineB.concept : best.doc.engine.engineB && best.doc.engine.engineB.concept, variant: best.variant };
          /* issues: the layout engine's reference notes, the selection outcome, the chosen layout's own validation, and a
             clearly poor composition (only when no candidate on this image avoided it) */
          const refNotes = e.issues.filter((q) => !e.best.validation.issues.includes(q) && !/^Close reference adaptation could not|^No layout satisfies/.test(q.msg));
          const poorMsg = best.quality.poor.length ? [{ level: "critical", msg: `Design quality: ${best.quality.poor.join(" ")} No layout on this image avoided this.` }] : [];
          const issues = [...origIssues, ...o.fallbackIssues, ...refNotes, ...(o.issue ? [{ level: "critical", msg: o.issue }] : []), ...(best.notes || []).map((msg) => ({ level: "critical", msg: msg + " Nothing was removed — shorten the copy or choose a larger size." })), ...best.validation.issues, ...poorMsg];
          let res = { ...x.result, ...engineResult(best, issues, [placedNote, o.summary, ...(origNote ? [origNote] : []), ...(best.engineId === "B" ? [RASTER_NOTE] : [])]), requiresVisual: true, incomplete: null };
          const rc = await engineReview(c, content, res, photo, signal, o.candidates, best.engineId === "A" ? e.rebuild : null);
          res = checkBrand(c, { ...rc.result, incomplete: null, requiresVisual: true, review: capReview(rc.review, rc.result.issues) }, [img.data]);
          updRes(id, i, (y) => ({ ...y, busy: null, versions: (y.versions || []).filter((v) => !hasPlaceholder(v)).slice(-5), result: { ...res, lastRevision: creativeStatus(res).k === "complete" ? "Visual placed — creative complete." : `Visual placed — status: ${creativeStatus(res).label.toLowerCase()}.` } }));
          return;
        }
        const filled = fillPlaceholders(x.result.doc, img, focus, assetId);
        const cc = cleanCopy(filled.doc, c.form); /* no content labels or repeated headline/CTA, even in creatives from history */
        const q = await polish(cc.doc, { brand: c.brand, logos: c.logos, form: c.plan.copyMode === "exact" ? c.form : null });
        let res = { ...x.result, doc: q.doc, score: q.score, issues: q.issues, fixed: [lib || (meta && meta.recovered) ? placedNote : reuse ? `Reused the visual already generated for this run (${img.w}×${img.h}) — no new image was generated.` : auto ? `Generated a new ${img.w}×${img.h} visual with ${meta.source}${meta.refs ? " using your reference" : c.refImage ? " inspired by your reference (the reference itself is never sent to the image model or reused)" : ""} and placed it as an editable image layer.` : `Placed your pasted visual (${img.w}×${img.h}) as an editable image layer.`, ...cc.notes, ...q.fixed], placeholder: false, incomplete: null };
        res.preFixed = res.fixed;
        const rc = await reviewAndCorrect(c, res, signal, onStage, null);
        const kept = hasRealVisual(rc.result.doc) ? rc.result : res; /* quality correction may never remove the required image */
        res = checkBrand(c, { ...kept, conceptName: x.result.conceptName, incomplete: null, requiresVisual: !!(x.result.requiresVisual || r.needVisual), review: kept === rc.result ? rc.review || x.result.review : { ...(rc.review || {}), correctionRejected: "The correction removed the photo, so the version with the photo was kept." } }, [img.data]);
        /* the placeholder layout is never kept as an undo step: undo must not bring the empty photo area back */
        updRes(id, i, (y) => ({ ...y, busy: null, versions: (y.versions || []).filter((v) => !hasPlaceholder(v)).slice(-5), result: { ...res, lastRevision: creativeStatus(res).k === "complete" ? "Visual placed — creative complete." : `Visual placed — status: ${creativeStatus(res).label.toLowerCase()}.` } }));
      } catch (e) { updRes(id, i, { busy: null, error: aiErrorMessage(e) }); }
    }));
    const left = runsRef.current.find((q) => q.id === id).results.some((x) => x.result && (hasPlaceholder(x.result.doc) || (x.result.requiresVisual && !hasRealVisual(x.result.doc))));
    const stsAfter = runsRef.current.find((q) => q.id === id).results.filter((x) => x.result).map((x) => creativeStatus(x.result).k);
    const goodAfter = stsAfter.length === runsRef.current.find(q=>q.id===id).results.length && stsAfter.every(k=>k === "complete");
    upd(id, (x) => ({ ...x, status: left ? "awaiting" : goodAfter ? "done" : "attention", visual: { ...(x.visual || {}), status: left ? "waiting" : "done", ...(assetId ? { assetId } : {}) },
      steps: { ...x.steps, review: (() => { const n = x.results.filter((y) => y.result && y.result.review && y.result.review.score != null).length; return n ? { s: "done", detail: `${n} reviewed by the AI with the photo in place` } : x.steps.review; })(), visual: { s: left ? "active" : "done", detail: left ? "Some layouts still need a visual" : `${auto ? "Generated and placed" : "Imported"} ${img.w}×${img.h} visual into ${targets.length} layout${targets.length > 1 ? "s" : ""}` }, done: { s: left ? "pending" : goodAfter ? "done" : "warn", detail: left ? "Waiting for your visual" : goodAfter ? "Complete — ready to edit or export" : "Visual placed — some creatives need your attention (see their status)" } } }));
    p.say(left ? "Visual placed" : goodAfter ? "Visual placed — creatives complete" : "Visual placed — please review the flagged creatives");
    setTimeout(() => save(id), 50);
  };
  const revise = async (id, i, instruction) => {
    if ((runsRef.current.find((x) => x.id === id) || {}).core) return coreAgain(id, i, { change: instruction });
    const r = runsRef.current.find((x) => x.id === id); const cur = r.results[i];
    if (!cur.result || !instruction.trim()) return;
    if (!ctl.current[id] || ctl.current[id].signal.aborted) ctl.current[id] = new AbortController();
    updRes(id, i, { revising: true, error: "" });
    try {
      const c = await ensureCtx(r);
      const out = await reviseCreative({ sample: p.sample(), brand: c.brand, logos: c.logos, assets: c.assets, doc: cur.result.doc, instruction, form: null, photo: r.attachments.product ? c.photo : null, tier: "default", signal: ctl.current[id].signal });
      let review = null;
      if (settings.review) { try { review = await reviewRendered({ sample: p.sample(), doc: out.doc, brand: c.brand, plan: c.plan, signal: ctl.current[id].signal }); } catch (e) { review = { error: aiErrorMessage(e) }; } }
      const placed = cur.result.doc.elements.filter((e) => (e.name === "ChatGPT visual" || e.name === "Generated visual")).map((e) => e.src);
      const locked = cur.result.doc.engine && cur.result.doc.engine.content;
      if (locked) { const bad = await copyBroken(out.doc, locked, c.brand); if (bad) throw new Error("That change wasn't applied because it would alter the approved copy. " + bad); out.doc = { ...out.doc, engine: cur.result.doc.engine }; }
      if (photoCount(out.doc) < photoCount(cur.result.doc) && (cur.result.requiresVisual || r.needVisual)) throw new Error("That change would remove the creative's photo, so it wasn't applied. Ask for the change again and say to keep the photo.");
      const checked = checkBrand(c, { ...out }, placed);
      updRes(id, i, (x) => ({ ...x, revising: false, versions: [...(x.versions || []), x.result.doc].slice(-5), result: { ...x.result, ...checked, incomplete: hasPlaceholder(checked.doc) ? x.result.incomplete : null, conceptName: x.result.conceptName, art: x.result.art, review, lastRevision: out.summary || instruction } }));
      setTimeout(() => save(id), 50);
    } catch (e) { updRes(id, i, { revising: false, error: aiErrorMessage(e) }); }
  };
  const undoVersion = (id, i) => { updRes(id, i, (x) => { const v = [...(x.versions || [])].filter((d) => !hasPlaceholder(d) || !hasRealVisual(x.result.doc)); const prev = v.pop(); return prev ? { ...x, versions: v, result: { ...x.result, doc: prev, lastRevision: "Restored the previous version." } } : x; }); setTimeout(() => save(id), 50); };

  /* a creative from history that lost its photo (e.g. after Regenerate or Undo) gets the run's
     already-generated visual back automatically — no new image is generated */
  const repaired = useRef(new Set());
  useEffect(() => {
    const r = runs.find((x) => x.id === active);
    if (!r || r.status === "running" || !r.visual || r.visual.status !== "done") return;
    if (r.visual && ["generating", "preparing", "placing"].includes(r.visual.status)) return;
    r.results.forEach((x, i) => {
      const k = r.id + ":" + i;
      if (!x.result || x.status !== "done" || x.busy || !hasPlaceholder(x.result.doc) || repaired.current.has(k)) return;
      repaired.current.add(k);
      placePrevious(r.id, i).then((ok) => { if (ok) setTimeout(() => save(r.id), 50); });
    });
  }, [active, runs]);

  /* creatives made by an older version of the layout engine are re-laid out with the current rules
     (e.g. CTA buttons) from the copy the user entered and the SAME photograph — no image generation */
  const refreshRunStatus = (id) => upd(id, (x) => {
    const sts = x.results.filter((y) => y.result).map((y) => creativeStatus(y.result).k);
    const good = sts.length === x.results.length && sts.length > 0 && sts.every(k=>k === "complete");
    const waiting = x.results.some((y) => y.result && hasPlaceholder(y.result.doc));
    return { ...x, status: waiting ? "awaiting" : good ? "done" : "attention", steps: { ...x.steps, done: { s: waiting ? "pending" : good ? "done" : "warn", detail: waiting ? "Waiting for your visual" : good ? "Complete — ready to edit or export" : "Some creatives need your attention (see their status)" } } };
  });
  const upgradeEngine = async (id, i) => {
    const r = runsRef.current.find((x) => x.id === id); if (!r) return;
    const x = r.results[i]; const d = x.result.doc;
    const text = r.copy || extractContentSection(r.prompt);
    const content = text ? parseContent(text, { showLabels: !!(d.engine.content && d.engine.content.showLabels) }) : d.engine.content;
    if (!content || !content.blocks.length) return;
    if (!ctl.current[id] || ctl.current[id].signal.aborted) ctl.current[id] = new AbortController();
    updRes(id, i, { busy: "placing" });
    try {
      const c = await ensureCtx(r); if (c.content) c.content = content;
      /* creatives made before the reference blueprint existed: read the same reference's design once (text model, no image credits) */
      if (c.refStyle && c.refStyle.kind === "layout" && !c.refStyle.blueprint && !c.refStyle.bpTried && c.refImage && c.refImage.data) {
        let bp = null; try { bp = await analyzeBlueprint({ sample: p.sample(), ref: c.refImage, brand: c.brand, content, mode: r.refMode || "balanced", toBlob: dataToBlob }); } catch (e2) { if (e2 && e2.code === "cancelled") throw e2; }
        c.refStyle = { ...c.refStyle, blueprint: bp, mode: c.refStyle.mode || r.refMode || "balanced", bpTried: true };
        upd(id, (q) => ({ ...q, refStyle: c.refStyle }));
      }
      const photo = realPhotoOf(d);
      const e = await engineLayout({ c, content, W: d.width, H: d.height, photo, prefer: c.refStyle && c.refStyle.blueprint && c.refStyle.mode !== "inspired" ? "reference" : d.engine.composition, noPhoto: !photo && !x.result.requiresVisual, runId: id });
      let res = { ...x.result, ...engineResult(e.best, e.issues, [c.refStyle && c.refStyle.blueprint ? "Updated to the latest layout engine: rebuilt from your reference's design (panels, cards, hierarchy) using the same photograph — no new image was generated." : "Updated to the latest layout engine (call-to-action button, logo placement and checks) using the same photograph — no new image was generated."]), requiresVisual: x.result.requiresVisual };
      if (photo && !hasPlaceholder(res.doc)) { const rc = await engineReview(c, content, res, photo, ctl.current[id].signal, e.candidates, e.rebuild); res = { ...rc.result, review: rc.review }; }
      else res.review = null;
      res = checkBrand(c, res, photo ? [photo.data] : []);
      updRes(id, i, (y) => ({ ...y, busy: null, versions: [...(y.versions || []), d].filter((v) => !hasPlaceholder(v)).slice(-5), result: { ...res, incomplete: hasPlaceholder(res.doc) ? x.result.incomplete : null, lastRevision: "Updated to the latest layout engine — same photograph, exact copy." } }));
      if (r.content) upd(id, (q) => ({ ...q, content }));
      refreshRunStatus(id);
      setTimeout(() => save(id), 50);
    } catch (err) { updRes(id, i, { busy: null, error: aiErrorMessage(err) }); }
  };
  const upgraded = useRef(new Set());
  useEffect(() => {
    const r = runs.find((x) => x.id === active);
    if (!r || r.status === "running" || (r.visual && ["generating", "preparing", "placing"].includes(r.visual.status))) return;
    r.results.forEach((x, i) => {
      const d = x.result && x.result.doc; const k = r.id + ":" + i;
      if (!d || !d.engine || (d.engine.version || 1) >= ENGINE_VERSION || x.busy || x.status !== "done" || hasPlaceholder(d) || upgraded.current.has(k)) return;
      upgraded.current.add(k);
      upgradeEngine(r.id, i);
    });
  }, [active, runs]);

  const examples = (brands[0] ? [
    `3 Instagram posts for ${brands[0].name} announcing our new centre, premium feel, CTA "Book a tour"`,
    `A story ad for ${brands[0].name} with the headline "Your office, ready today" using the attached photo`,
    "Make a 1920×1080 version of the last creative",
  ] : []);

  return (
    <div className="agent">
      <div className="amain">
        <section className="abox" aria-label="Creative Agent">
          {!run && <h1 className="atitle">What should we create today?</h1>}
          {!run && <p className="asub">Choose the brand, paste your approved content, add a reference and the sizes, then click Generate. The studio designs it with your brand kit, checks it and hands you an editable creative.</p>}
          {!ready && <div className={"aistate " + ai.state}><Icon n={ai.state === "checking" ? "sparkle" : "warn"} s={16} /><span>{ai.state === "checking" ? "Connecting to the AI service…" : ai.message || "AI generation isn't available yet. An admin needs to add the company AI key in Admin → AI settings."}</span></div>}
          <div className="pbox" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) attach(att.product ? "reference" : "product", f); }}>
            <div className="frow">
              <label className="flbl" htmlFor="bpick">Brand</label>
              <select id="bpick" className="bpick big" value={brandPick} onChange={(e) => setBrandPick(e.target.value)} aria-label="Brand">
                <option value="auto">Detect from the content</option>
                {brands.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </div>
            <label className="flbl" htmlFor="exactcopy">Advertising content <span className="muted">— paste the approved copy. It is used word for word; labels like “USP 1” or “CTA:” only say what a line is.</span></label>
            <textarea id="exactcopy" className="ctext" value={copy} rows={run ? 4 : 7} placeholder={"Headline\nSupporting line\n\n• Benefit one\n• Benefit two\nPrice or offer\nCall to action\n*Terms and conditions apply."} onChange={(e) => setCopy(e.target.value)} aria-label="Advertising content" />
            <div className="frow wrap">
              <span className="flbl">Images</span>
              {["reference", "product"].map((k) => att[k] ? (
                <span key={k} className="attchip"><img src={att[k].data} alt="" /><span>{k === "product" ? "Product" : "Reference"}: {att[k].name}</span><button className="mini" onClick={() => setAtt((a) => { const n = { ...a }; delete n[k]; return n; })} aria-label={"Remove " + k + " image"}><Icon n="close" s={14} /></button></span>
              ) : (
                <button key={k} className="tool sm" onClick={() => (k === "product" ? prodIn : refIn).current.click()}><Icon n={k === "product" ? "image" : "layers"} s={14} />{k === "product" ? "Product image (optional)" : "Reference image"}</button>
              ))}
            </div>
            <div className="frow wrap">
              <span className="flbl">Dimensions</span>
              {SIZE_PRESETS.map((z) => { const k = z.w + "x" + z.h; const on = dims.includes(k); return <button key={k} className={"chip sm dim" + (on ? " on" : "")} aria-pressed={on} onClick={() => setDims((d) => (on ? d.filter((x) => x !== k) : [...d, k]))}>{z.label} <small>{z.w}×{z.h}</small></button>; })}
              <span className="dimcustom"><input type="number" min="200" max="4000" placeholder="W" value={cw} onChange={(e) => setCw(e.target.value)} aria-label="Custom width" />×<input type="number" min="200" max="4000" placeholder="H" value={ch} onChange={(e) => setCh(e.target.value)} aria-label="Custom height" /><button className="tool sm" disabled={!(cw >= 200 && ch >= 200)} onClick={() => { const k = Math.round(cw) + "x" + Math.round(ch); setDims((d) => (d.includes(k) ? d : [...d, k])); setCw(""); setCh(""); }}>Add</button></span>
              {dims.filter((k) => !SIZE_PRESETS.some((z) => z.w + "x" + z.h === k)).map((k) => <button key={k} className="chip sm dim on" onClick={() => setDims((d) => d.filter((x) => x !== k))}>{k.replace("x", "×")} <small>remove</small></button>)}
            </div>
            <label className="flbl" htmlFor="ptext">Creative instructions <span className="muted">— optional. The studio already follows your brand kit, the reference and professional design rules.</span></label>
            <textarea id="ptext" className="ptext" value={prompt} rows={2} placeholder={run ? "Optional: ask for a change (e.g. “make a story version”), or describe the next creative" : "Optional: e.g. warm festive mood, show a family enjoying dinner"}
              onChange={(e) => setPrompt(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) start(); }} aria-label="Creative instructions (optional)" />
            <div className="prow">
              <select className="bpick sm" value={refMode} onChange={(e) => setRefMode(e.target.value)} aria-label="Reference influence" title="How closely the creative follows the reference design">
                {Object.entries(INFLUENCE).map(([k, v]) => <option key={k} value={k}>Reference: {v.split(" —")[0]}</option>)}
              </select>
              <span className="muted small">{dims.length ? `${dims.length} size${dims.length > 1 ? "s" : ""}` : "Size: from your instructions, else square"}{att.reference ? " · follows your reference" : ""}</span>
              <button className="btn primary gen" onClick={start} disabled={!ready || !(prompt.trim() || copy.trim()) || !brands.length}><Icon n="sparkle" s={16} />Generate</button>
            </div>
            <input ref={prodIn} type="file" accept="image/*" hidden onChange={(e) => { if (e.target.files[0]) attach("product", e.target.files[0]); e.target.value = ""; }} />
            <input ref={refIn} type="file" accept="image/*" hidden onChange={(e) => { if (e.target.files[0]) attach("reference", e.target.files[0]); e.target.value = ""; }} />
          </div>
          {CORE_NEXT && <PhotoPick brand={brands.find((b) => b.id === (brandPick !== "auto" ? brandPick : p.brandId)) || null} getAssets={p.getAssets} value={corePhoto} onPick={setCorePhoto} own={att.product || null} />}
          {CORE_NEXT && <BriefPanel brand={brands.find((b) => b.id === (brandPick !== "auto" ? brandPick : p.brandId)) || null} prompt={prompt} copy={copy} sizes={dims.map((k) => { const [w, h] = k.split("x").map(Number); return { w, h }; })} reference={att.reference || null} referenceMode={refMode} product={att.product || null} getAssets={p.getAssets} />}
          <div className="asettings">
            <div className="seg two small"><button className={settings.quality === "best" ? "on" : ""} onClick={() => setSettings((s) => ({ ...s, quality: "best" }))}>Best quality</button><button className={settings.quality === "fast" ? "on" : ""} onClick={() => setSettings((s) => ({ ...s, quality: "fast" }))}>Faster</button></div>
            <label className="check"><input type="checkbox" checked={settings.review} onChange={(e) => setSettings((s) => ({ ...s, review: e.target.checked }))} />AI visual review</label>
            <select className="bpick" value={settings.visuals} onChange={(e) => setSettings((s) => ({ ...s, visuals: e.target.value }))} aria-label="Visuals">
              <option value="auto">Visuals: agent decides</option>
              <option value="chatgpt">Visuals: always generate a new image</option>
              <option value="brand">Visuals: brand photos only</option>
              <option value="none">Visuals: type-only designs</option>
            </select>
            <button className="linkbtn" onClick={() => setShowProv((v) => !v)}><Icon n="image" s={14} />Image generation: {autoP ? `automatic (${autoP.label || autoP.name})` : "not set up — ChatGPT fallback"}</button>
          </div>
          {showProv && (
            <div className="provbox">
              <p><b>{autoP ? "New images are generated automatically by the company image provider." : "Automatic image generation isn't set up yet."}</b> When a creative needs a new visual, the AI plans the layout and writes a detailed image prompt from your request, the layout and the brand kit. {autoP ? "The server generates the image with the company API key, then the studio places it in every layout, checks it and finishes the creative — no copying or pasting." : "Until an admin adds an image provider in Admin → AI settings, you create the image in ChatGPT and paste it back."} The studio never fakes photography.</p>
              <ul>{providers.map((x) => <li key={x.id}><b>{x.name}</b> — {x.available ? "available" : x.reason}<br /><small className="muted">Needs: {x.needs}</small></li>)}</ul>
            </div>
          )}
          {!run && !brands.length && <div className="warn"><Icon n="warn" s={16} /><span>Create a brand kit first — the agent designs with your logos, colours, fonts and photos. <button className="linkbtn" onClick={p.onCreateBrand}>Create one</button></span></div>}
          {!run && examples.length > 0 && <div className="chips">{examples.map((x) => <button key={x} className="chip sm" onClick={() => setPrompt(x)}>{x}</button>)}</div>}
        </section>

        {run && <RunView run={run} brands={brands} onUseBrand={(bid) => confirmBrand(run.id, bid)} onCreateBrand={(name) => p.onCreateBrand(name)} onEditBrand={(bid) => p.openManager(bid)} onEdit={p.onEdit} onExport={p.exportDoc} onRegen={(i) => regenerate(run.id, i)} onRevise={(i, t) => revise(run.id, i, t)} onUndo={(i) => undoVersion(run.id, i)} onImport={(f, i) => importVisual(run.id, f, i)} onAuto={() => autoVisual(run.id)} saveVisuals={settings.saveVisuals} setSaveVisuals={(v) => setSettings((s) => ({ ...s, saveVisuals: v }))} onPick={(i) => upd(run.id, { picked: i })} onStop={() => ctl.current[run.id] && ctl.current[run.id].abort()} say={p.say} canAct={ready} />}
      </div>

      <aside className="ahist" aria-label="Creative history">
        <div className="ahhead"><h3>History</h3>{run && <button className="tool sm" onClick={() => setActive(null)}><Icon n="plus" s={14} />New</button>}</div>
        {!runs.length && <p className="empty">Your generated creatives will appear here.</p>}
        <ul>
          {runs.map((r) => {
            const first = r.results.find((x) => x.result);
            return (
              <li key={r.id} className={r.id === active ? "on" : ""}>
                <button className="hitem" onClick={() => setActive(r.id)}>
                  <span className="hthumb checker">{first ? <DesignPreview doc={first.result.doc} /> : <Icon n={r.status === "running" ? "sparkle" : "warn"} s={16} />}</span>
                  <span className="htext"><span className="hprompt">{r.prompt}</span><small>{r.brandName ? r.brandName + " · " : ""}{r.status === "error" ? "Failed" : r.status === "needs-brand" ? "Waiting: confirm brand" : r.status === "awaiting" ? "Waiting for visual" : r.status === "attention" ? "Needs attention" : r.plan ? TASKS[r.plan.task] : r.status === "running" ? "Working…" : "Failed"} · {ago(r.at)}</small></span>
                </button>
                <button className="mini del" onClick={() => delRun(r.id)} aria-label="Delete from history" title="Delete"><Icon n="trash" s={14} /></button>
              </li>
            );
          })}
        </ul>
      </aside>
    </div>
  );
}

function RunView({ run, onAuto, brands, onUseBrand, onCreateBrand, onEditBrand, onEdit, onExport, onRegen, onRevise, onUndo, onImport, saveVisuals, setSaveVisuals, onPick, onStop, say, canAct }) {
  const pl = run.plan;
  const facts = pl ? [
    ["Brand", run.brandName ? `${run.brandName}` : "…"], ["Task", TASKS[pl.task]], ["Creative type", pl.creativeType],
    ["Size", run.jobs.length ? [...new Set(run.jobs.map((j) => `${j.W}×${j.H}`))].join(", ") : pl.sizes.map((s) => `${s.w}×${s.h}`).join(", ") || "default"],
    ["Creatives", String(run.jobs.length || pl.count)], ["Style", pl.style], ["Copy", pl.copyMode === "exact" ? "Your exact words" : "AI-written"],
    ["Headline", pl.headline], ["Supporting copy", pl.subheadline], ["Call to action", pl.cta], ["Audience", pl.audience], ["Objective", pl.objective],
    ["Reference", pl.referenceNotes], ["Required assets", pl.requiredAssets.join(", ")],
  ].filter(([, v]) => v) : [];
  return (
    <div className="runview">
      <div className="rhead">
        <blockquote>{run.prompt}</blockquote>
        {run.status === "running" && <button className="btn ghost" onClick={onStop}><Icon n="close" s={16} />Stop</button>}
      </div>
      <ol className="steps">
        {STEP_LABELS.filter(([k]) => k !== "visual" || run.needVisual || run.steps.visual).map(([k, l]) => { const s = run.steps[k] || { s: "pending" }; return (
          <li key={k} className={s.s}><span className="sdot">{s.s === "done" ? <Icon n="check" s={12} /> : s.s === "error" || s.s === "warn" ? "!" : s.s === "active" ? <span className="spin tiny" /> : ""}</span><span><b>{l}</b>{s.detail && <small>{s.detail}</small>}</span></li>
        ); })}
      </ol>
      {run.error && <div className="verr"><Icon n="warn" s={16} /><span>{run.error}</span></div>}
      {run.brandIssue && <BrandIssue issue={run.brandIssue} brands={brands} onUse={onUseBrand} onCreate={onCreateBrand} onEditBrand={onEditBrand} />}
      {pl && (
        <details className="understood" open={run.status === "running"}>
          <summary>What the agent understood{pl.assumptions.length ? ` · ${pl.assumptions.length} assumption${pl.assumptions.length > 1 ? "s" : ""}` : ""}</summary>
          <dl>{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
          {run.brandHow && <p className="hint">Brand: {run.brandHow}.</p>}
          {pl.assumptions.length > 0 && <ul className="assume">{pl.assumptions.map((a, i) => <li key={i}>{a}</li>)}</ul>}
        </details>
      )}
      {run.visual && run.visual.status !== "done" && <VisualHandoff run={run} onAuto={onAuto} onImport={(f) => onImport(f)} saveVisuals={saveVisuals} setSaveVisuals={setSaveVisuals} say={say} />}
      {run.results.length > 0 && (
        <div className="rgrid">
          {run.results.map((x, i) => <ResultCard key={i} x={x} picked={(run.picked || 0) === i} onPick={() => onPick(i)} onEdit={() => onEdit(x.result.doc)} onExport={(k) => onExport(x.result.doc, k)} onRegen={() => onRegen(i)} onRevise={(t) => onRevise(i, t)} onUndo={() => onUndo(i)} onImportOne={(f) => onImport(f, i)} say={say} canAct={canAct} running={run.status === "running"} />)}
        </div>
      )}
    </div>
  );
}

function ResultCard({ x, picked, onPick, onEdit, onExport, onRegen, onRevise, onUndo, onImportOne, say, canAct }) {
  const [text, setText] = useState("");
  const fileRef = useRef();
  const r = x.result;
  const rv = r && r.review;
  return (
    <article className={"rcard " + x.status + (picked ? " picked" : "")} onClick={onPick}>
      <div className="vhead">
        <div><b>{r ? r.conceptName : x.kind === "modify" ? "Modified creative" : x.kind === "adapt" ? `Adapted to ${x.W}×${x.H}` : CONCEPTS[x.concept] ? CONCEPTS[x.concept].name : "Creative"}</b><span className="muted">{x.W}×{x.H}{x.kind !== "generate" ? ` · ${x.kind === "modify" ? "modification" : "adaptation"}` : ""}</span></div>
      </div>
      {r && (() => { const st = creativeStatus(r); const d = r.review && r.review.score != null ? r.review.score : null; return (
        <div className="cstatus">
          <span className={"spill " + st.k}>{st.k === "complete" ? <Icon n="check" s={13} /> : <Icon n="warn" s={13} />}{st.label}</span>
          <span className="sc" title="Automatic technical checks: text fits, contrast, overlaps, brand colours, exact size, copy">Checks <b>{r.score}</b></span>
          <span className={"sc" + (d == null ? "" : d >= 75 ? " good" : d >= 60 ? " mid" : " low")} title="Claude's visual design review of the rendered creative">Design <b>{d == null ? "—" : r.review.before != null ? `${r.review.before}→${d}` : d}</b></span>
        </div>); })()}
      {r && r.brandIssues && r.brandIssues.length > 0 && <div className="verr"><Icon n="warn" s={16} /><span><b>Blocked — content from another brand detected.</b> {r.brandIssues.slice(0, 3).join(" ")} Regenerate this creative.</span></div>}
      {r && r.incomplete && <div className="incomplete"><Icon n="warn" s={16} /><div><b>Incomplete — needs its visual</b><span>{r.incomplete}</span><button className="tool sm" onClick={(e) => { e.stopPropagation(); fileRef.current.click(); }} disabled={!canAct}><Icon n="upload" s={14} />Use a different image for this one</button></div></div>}
      <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => { if (e.target.files[0]) onImportOne(e.target.files[0]); e.target.value = ""; }} />
      {x.busy && <div className="vnote busy"><span className="spin dark" aria-hidden="true"></span><span>{STAGE_TEXT[x.busy] || "Working…"}</span></div>}
      {x.status === "loading" && <div className="vload" style={{ aspectRatio: `${x.W}/${x.H}` }}><span className="spin" aria-hidden="true"></span><span>{x.stage === "writing" ? `${STAGE_TEXT.writing}… ${Math.round((x.chars || 0) / 100) / 10}k characters` : STAGE_TEXT[x.stage] || STAGE_TEXT.thinking}</span></div>}
      {x.status === "error" && <div className="verr"><Icon n="warn" s={16} /><span>{x.error}</span></div>}
      {r && x.status !== "loading" && <button className="vprev" onClick={onEdit} title="Open in the editor"><DesignPreview doc={r.doc} /></button>}
      {x.error && x.status === "done" && <div className="verr"><Icon n="warn" s={16} /><span>{x.error}</span></div>}
      <div className="ractions">
        {r && <button className="btn primary" onClick={onEdit}><Icon n="edit" s={16} />Edit creative</button>}
        {x.status !== "loading" && <button className="btn ghost" onClick={onRegen} disabled={!canAct}><Icon n="redo" s={16} />Regenerate</button>}
        {r && <button className="btn ghost" onClick={() => onExport("svg")}><Icon n="download" s={16} />SVG</button>}
        {r && <button className="btn ghost" onClick={() => onExport("png")}><Icon n="download" s={16} />PNG</button>}
      </div>
      {r && (
        <form className="revrow" onSubmit={(e) => { e.preventDefault(); if (text.trim()) { onRevise(text); setText(""); } }} onClick={(e) => e.stopPropagation()}>
          <input type="text" value={text} placeholder="Revise: e.g. make the logo smaller" onChange={(e) => setText(e.target.value)} disabled={x.revising} aria-label="Revision instruction" />
          <button className="btn ghost" type="submit" disabled={!canAct || x.revising || !text.trim()}>{x.revising ? <span className="spin dark" aria-hidden="true"></span> : <Icon n="sparkle" s={16} />}Revise</button>
        </form>
      )}
      {r && r.core && <p className="hint"><b>Design idea by the AI:</b> {r.rationale}</p>}
      {r && r.lastRevision && <div className="vnote"><Icon n="check" s={16} /><span>{r.lastRevision}{x.versions && x.versions.length ? <> · <button className="linkbtn" onClick={(e) => { e.stopPropagation(); onUndo(); }}>Undo</button></> : null}</span></div>}
      {rv && rv.score != null && (
        <details className="qrep" open={rv.verdict === "fix" && !rv.corrected}>
          <summary><Icon n="eye" s={14} />AI design review: {rv.before != null ? `${rv.before} → ${rv.score}` : rv.score}/100 · {rv.corrected ? (rv.rechecked === false ? "corrected, not re-checked" : rv.verdict === "ship" ? "corrected and re-checked" : "corrected, still needs attention") : rv.verdict === "ship" ? "ready to ship" : "needs attention"}</summary>
          {rv.correctionRejected && <p className="qsub">{rv.correctionRejected}</p>}
          {r.doc && r.doc.engine && r.doc.engine.selection && <p className="qsub">Layout choice: {r.doc.engine.selection.chosen === "reference" || /^reference/.test(r.doc.engine.selection.chosen) ? "reference design" : compLabel(r.doc.engine.selection.chosen)}{r.doc.engine.variant && r.doc.engine.variant !== "as read from the reference" ? ` — ${r.doc.engine.variant}` : ""}. {r.doc.engine.selection.reason}.</p>}
          {rv.corrections && <p className="qsub">Review findings applied automatically: {rv.corrections.applied.join("; ")} — {rv.corrections.kept ? `kept (${rv.corrections.before} → ${rv.corrections.after}/100)` : `not kept: the corrected version scored ${rv.corrections.after ?? "—"} vs ${rv.corrections.before}`}.</p>}
          {rv.reference && <p className="qsub">Against your reference: {[["composition","Composition"],["typography","Typography"],["imageIntegration","Image integration"],["sophistication","Sophistication"],["subjectVisibility","Subject"],["information","Information"],["graphics","Graphics"],["logo","Logo"],["readability","Readability"]].map(([k, l]) => `${l} ${rv.reference[k]}`).join(" · ")}{rv.generic ? " — still looks generic next to the reference." : ""}</p>}
          {rv.compared && <p className="qsub">Compared layouts with the same photo: {Object.entries(rv.compared).map(([k, v]) => `${k} ${v}/100`).join(" · ")}. The higher-scoring one is shown.</p>}
          {rv.fixedList && rv.fixedList.length > 0 && <><p className="qsub">Found and corrected</p><ul className="qfix">{rv.fixedList.map((c, i) => <li key={i}>{c}</li>)}</ul></>}
          {rv.critical.length > 0 && !(rv.corrected && rv.rechecked === false) && <><p className="qsub">Still critical</p><ul className="qatt">{rv.critical.map((c, i) => <li key={i} className="critical">{c}</li>)}</ul></>}
          {rv.minor.length > 0 && <><p className="qsub">Suggestions</p><ul className="qinfo">{rv.minor.map((c, i) => <li key={i}>{c}</li>)}</ul></>}
        </details>
      )}
      {rv && rv.error && <p className="hint">Visual review skipped: {rv.error}</p>}
      {r && <QualityList r={r} />}
      {r && r.art && <details className="artdir"><summary>Art direction</summary><dl>{[["visualHook", "Visual hook"], ["mainSubject", "Main subject"], ["headlineHierarchy", "Headline hierarchy"], ["imageComposition", "Image composition"], ["typographyDirection", "Typography"], ["colourBalance", "Colour balance"], ["logoPlacement", "Logo placement"], ["overall", "Art direction"]].filter(([k]) => typeof r.art[k] === "string" && r.art[k]).map(([k, l]) => <div key={k}><dt>{l}</dt><dd>{r.art[k].slice(0, 400)}</dd></div>)}</dl></details>}
      {r && r.imagePrompt && (
        <details className="iprompt" open={!!r.incomplete}>
          <summary>{r.incomplete ? "Image prompt for the missing photo" : "Suggested image prompt"}</summary>
          <p>{r.imagePrompt}</p>
          <button className="tool sm" onClick={(e) => { e.stopPropagation(); navigator.clipboard.writeText(r.imagePrompt).then(() => say("Image prompt copied — paste it into ChatGPT"), () => say("Copy was blocked by the browser")); }}>Copy prompt</button>
        </details>
      )}
    </article>
  );
}

/* the run stops here until the user confirms which brand kit to use */
function BrandIssue({ issue, brands, onUse, onCreate, onEditBrand }) {
  const [other, setOther] = useState("");
  const created = issue.mentioned ? brands.find((b) => brandNames(b).includes(norm(issue.mentioned))) : null;
  const title = { missing: `There's no brand kit for “${issue.mentioned}”`, unsure: `Did you mean one of your brand kits?`, multiple: `Which brand is this creative for?`, conflict: `Which brand should be used?`, choose: "Which brand is this creative for?" }[issue.kind];
  const body = { missing: `Nothing was generated, so another brand's logo, colours or photos can't be used by mistake. Create the “${issue.mentioned}” brand kit (logo, colours, fonts, photos), then continue.`, unsure: `You wrote “${issue.mentioned}”, which doesn't exactly match a brand kit name or alias.`, multiple: `Your request mentions ${issue.mentioned}. Pick one — each creative uses a single brand.`, conflict: `Your prompt names “${issue.mentioned}”, but a different brand is chosen in the brand menu.`, choose: "No brand was named in the request and none is selected." }[issue.kind];
  return (
    <section className="brandissue" aria-live="polite">
      <div className="hhead"><Icon n="brand" s={18} /><div><b>{title}</b><p className="muted">{body}</p></div></div>
      <div className="hrow">
        {created && <button className="btn primary" onClick={() => onUse(created.id)}><Icon n="check" s={16} />Continue with {created.name}</button>}
        {created && <button className="btn ghost" onClick={() => onEditBrand(created.id)}><Icon n="edit" s={16} />Edit {created.name} kit</button>}
        {!created && issue.mentioned && (issue.kind === "missing" || issue.kind === "unsure") && <button className="btn primary" onClick={() => onCreate(issue.mentioned)}><Icon n="plus" s={16} />Create “{issue.mentioned}” brand kit</button>}
        {issue.candidates.map((c) => <button key={c.id} className="btn ghost" onClick={() => onUse(c.id)}>Use {c.name}{issue.kind === "unsure" ? ` (${Math.round(c.score * 100)}% name match)` : ""}</button>)}
      </div>
      {issue.kind !== "choose" && (
        <div className="hrow">
          <select className="bpick" value={other} onChange={(e) => setOther(e.target.value)} aria-label="Choose another brand kit"><option value="">Another brand kit…</option>{brands.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select>
          <button className="btn ghost" disabled={!other} onClick={() => onUse(other)}>Use it</button>
        </div>
      )}
    </section>
  );
}

/* one-paste ChatGPT workflow */
function VisualHandoff({ run, onAuto, onImport, saveVisuals, setSaveVisuals, say }) {
  const v = run.visual;
  const [over, setOver] = useState(false);
  const fileRef = useRef();
  const waiting = v.status === "waiting";
  useEffect(() => {
    if (!waiting) return;
    const onPaste = (e) => {
      const files = [...((e.clipboardData && e.clipboardData.files) || [])].filter((f) => f.type.startsWith("image/"));
      if (files.length) { e.preventDefault(); onImport(files[0]); }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [waiting, run.id]);
  const copy = () => navigator.clipboard.writeText(v.prompt).then(() => say("Prompt copied"), () => say("Copy was blocked — select the prompt text and copy it"));
  if (v.status === "preflight-blocked") return <section className="handoff"><div className="hauto"><Icon n="warn" s={16}/><div><b>Reference layout needs attention</b><p className="muted">{v.error}</p></div></div></section>;
  if (v.status === "preparing") return <section className="handoff"><div className="hstep"><span className="spin" aria-hidden="true"></span><div><b>Preparing the image prompt</b><p className="muted">The AI is studying the layout{run.attachments && run.attachments.reference ? " and your reference" : ""} to plan the photo: subject, position, empty space for text, light and brand colours.</p></div></div></section>;
  if (v.status === "placing") return <section className="handoff"><div className="hstep"><span className="spin" aria-hidden="true"></span><div><b>Completing your creatives</b><p className="muted">Placing the image in every layout, checking text contrast and running the AI visual review…</p></div></div></section>;
  if (v.status === "generating") return <section className="handoff"><div className="hstep"><span className="spin" aria-hidden="true"></span><div><b>Generating the visual</b><p className="muted">The company image provider is creating a {v.geo ? v.geo.aspect.label : "square"} image from the AI's photo brief{run.attachments && run.attachments.reference ? " and your reference" : ""}. Every layout is completed automatically when it arrives.</p></div></div></section>;
  return (
    <section className="handoff" aria-label="Add the visual">
      {v.auto && <div className="hauto"><Icon n="warn" s={16} /><div><b>{v.error ? "Automatic image generation didn't work" : "Automatic image generation was stopped"}</b>{v.error && <p className="muted">{v.error}</p>}<button className="btn primary" onClick={onAuto}><Icon n="sparkle" s={16} />Generate the visual again</button></div></div>}
      <div className="hhead"><Icon n="image" s={18} /><div><b>{v.auto ? "Or add the visual yourself" : "One step left: add the visual"}</b><p className="muted">Your layouts are ready and waiting for a {v.geo ? v.geo.aspect.label : "square"} image. {v.auto ? "" : "Automatic image generation isn't set up yet (an admin can add it in Admin → AI settings), so create it in ChatGPT with the prompt below. "}The AI wrote the prompt from your request, the layout and your brand kit.</p></div></div>
      <ol className="hsteps">
        <li>
          <b>Open ChatGPT with the prompt</b>
          <div className="hrow">
            <a className="btn primary" href={chatgptUrl(v.prompt)} target="_blank" rel="noopener noreferrer" onClick={copy}><Icon n="sparkle" s={16} />Open ChatGPT</a>
            <button className="btn ghost" onClick={copy}>Copy prompt</button>
          </div>
          <small className="muted">The prompt is filled in for you and also copied. If ChatGPT opens empty, paste it (Ctrl+V) and press Enter.</small>
        </li>
        <li>
          <b>When the image appears, copy it</b>
          <small className="muted">Right-click the image → <em>Copy image</em> (or download it).</small>
        </li>
        <li>
          <b>Paste it here</b>
          <div className={"drop big" + (over ? " over" : "")} tabIndex={0} role="button" aria-label="Paste or drop the ChatGPT image"
            onClick={() => fileRef.current.click()} onKeyDown={(e) => { if (e.key === "Enter") fileRef.current.click(); }}
            onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
            onDrop={(e) => { e.preventDefault(); setOver(false); const f = [...e.dataTransfer.files].find((x) => x.type.startsWith("image/")); if (f) onImport(f); }}>
            <Icon n="upload" /><span>Press Ctrl+V (⌘V on Mac) anywhere on this page</span><small>…or drop the downloaded image here, or click to choose it</small>
          </div>
          <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => { if (e.target.files[0]) onImport(e.target.files[0]); e.target.value = ""; }} />
          <label className="check"><input type="checkbox" checked={saveVisuals} onChange={(e) => setSaveVisuals(e.target.checked)} />Also save the image to the brand's asset library</label>
        </li>
      </ol>
      <details className="iprompt"><summary>See the prompt</summary><p>{v.prompt}</p></details>
    </section>
  );
}

function QualityList({ r }) {
  const att = r.issues.filter((i) => i.level !== "info");
  if (!att.length && !r.fixed.length) return <div className="qok"><Icon n="check" s={14} />Passed all automatic checks</div>;
  return (
    <details className="qrep">
      <summary><Icon n={att.length ? "warn" : "check"} s={14} />Automatic checks: {att.length ? `${att.length} to review` : "no problems left"}{r.fixed.length ? ` · ${r.fixed.length} auto-fixed` : ""}</summary>
      {att.length > 0 && <ul className="qatt">{att.map((x, i) => <li key={i} className={x.level}>{x.msg}</li>)}</ul>}
      {r.fixed.length > 0 && <><p className="qsub">Corrected automatically</p><ul className="qfix">{r.fixed.map((x, i) => <li key={i}>{x}</li>)}</ul></>}
    </details>
  );
}
