/* Automatic reflow of a studio-made creative — no AI, no image generation, brand-agnostic.
   • After a text edit (same canvas size): the CURRENT design is re-fitted to the new text — same composition and
     variant when it still works, otherwise the strongest valid alternative.
   • After a size change: the whole composition is rebuilt for the new shape by both engines (orchestrated).
   Kept in both cases: the copy as it is now (user edits included), the same photograph, the original logo, the reference
   design (adapted to the photo when needed), elements the user positioned by hand (logo/photo) and the user's own
   colour/font choices — each carried over only if it doesn't introduce a new critical problem. */
import { knownSubject } from "./boxes.js";
import { rankCompositions, evaluateCandidates, scoreCandidate, validateCreative, logoInk } from "./autolayout.js";
import { blueprintCandidates, untint, adaptBlueprintToPhoto } from "./blueprint.js";
import { analyzeBase, layoutsOnBase, conceptFromBlueprint, lookFromBlueprint } from "./visualfirst.js";
import { structuredCandidates, campaignObjective } from "./structure.js";
import { orchestrate, designQuality } from "./orchestrate.js";
import { eligible } from "./designpolicy.js";

export const canReflow = (doc) => !!(doc && doc.engine && doc.engine.content && Array.isArray(doc.engine.content.blocks) && doc.engine.content.blocks.length && !doc.elements.some((e) => e.placeholder && !e.hidden));
const normWS = (s) => String(s || "").replace(/\s+/g, " ").trim();

/* the approved blocks with the text currently on the canvas (edits kept; an untouched block keeps its line breaks) */
export function currentContent(doc) {
  const c = doc.engine.content;
  const blocks = c.blocks.map((b, i) => {
    const els = doc.elements.filter((e) => e.type === "text" && e.contentKey === b.kind + ":" + i).sort((a, z) => (a.part ?? 0) - (z.part ?? 0) || a.y - z.y);
    if (!els.length) return b;
    const now = els.map((e) => (e.marker || "") + e.text).join(" ");
    return normWS(now) === normWS(b.text) ? b : { ...b, text: now.trim() };
  });
  return { ...c, blocks };
}
export const textChanged = (doc) => currentContent(doc).blocks.some((b, i) => b.text !== doc.engine.content.blocks[i].text);

const crits = (v) => v.issues.filter((q) => q.level === "critical").map((q) => q.msg.replace(/\d+(\.\d+)?%?/g, "#"));

export async function reflowDoc(doc, W, H, { brand, keepDesign = false }) {
  if (!canReflow(doc)) throw new Error("This design wasn't laid out by the studio, so it can't be re-arranged automatically.");
  const eng = doc.engine; const content = currentContent(doc);
  const ph = doc.elements.find((e) => e.type === "image" && e.role === "photo" && !e.placeholder && !e.hidden && e.src);
  const product = !!(ph && ph.fit === "contain");
  const photo = ph ? { data: ph.src, w: ph.iw, h: ph.ih, assetId: ph.assetId, product } : null;
  const lg = doc.elements.find((e) => e.type === "logo" && e.src && !e.hidden);
  const logo = lg ? { data: lg.src, w: lg.iw, h: lg.ih, ink: await logoInk(lg.src) } : null;
  const subject = knownSubject(eng.subject);
  const focus = subject ? { x: subject.x + subject.w / 2, y: subject.y + subject.h / 2 } : ph ? (eng.subject ? { x: 0.5, y: 0.5 } : { x: ph.focusX ?? 0.5, y: ph.focusY ?? 0.5 }) : null;
  const vopts = { content, brand, requireImage: !!photo, logoData: logo && logo.data, W, H, subject };
  /* the uploaded reference's design (kept with the creative), never a visual-first layout's own synthetic plan */
  const ref = eng.refBlueprint || (eng.composition === "reference" ? eng.blueprint : null);
  const bp = ref ? untint(ref) : null;
  const mode = eng.refMode || eng.mode || "balanced";
  const fam = eng.composition;
  const bpInput = (b) => (photo ? b : { ...b, photo: null, overlay: { type: "none", strength: 0 } });
  const refCands = async () => {
    if (!bp) return [];
    let out = await blueprintCandidates({ W, H, brand, content, logo, photo, photoFocus: focus, photoSubject: subject }, bpInput(bp), mode, vopts, scoreCandidate, validateCreative);
    if (photo && !product && subject && !out.some((k) => eligible(k) && !designQuality(k, { W, H }).poor.length)) {
      try { const an = await analyzeBase(photo.data, W, H, { subject }); for (const ab of adaptBlueprintToPhoto(bp, an, content).slice(0, 4)) out.push(...(await blueprintCandidates({ W, H, brand, content, logo, photo, photoFocus: focus, photoSubject: subject }, ab, "close", vopts, scoreCandidate, validateCreative))); } catch (_) {}
    }
    return out;
  };
  const vfCands = async () => {
    if (!photo || product) return [];
    try {
      const concept = bp ? conceptFromBlueprint(bp, { W, H }) : (eng.engineB && eng.engineB.concept) || null;
      const analysis = await analyzeBase(photo.data, W, H, { subject, concept });
      return await layoutsOnBase({ W, H, brand, content, logo, base: photo, analysis, concept, subject, validateOpts: vopts, scoreCandidate, validateCreative, look: lookFromBlueprint(bp) });
    } catch (_) { return []; }
  };
  const patterns = async () => { try { return await structuredCandidates({ W, H, brand, content, logo, photo, photoFocus: focus, photoSubject: subject }, vopts, scoreCandidate, validateCreative, { look: bp ? lookFromBlueprint(bp) : null, objective: eng.objective || campaignObjective("", content) }); } catch (_) { return []; } };
  const structural = async (only) => evaluateCandidates({ W, H, brand, content, logo, photo, theme: eng.theme || "dark", align: eng.align || "left", photoFocus: focus }, only || rankCompositions(W, H, content, null, !photo, { product }), vopts, {});

  let best = null, how = "";
  if (keepDesign) {
    /* same size, new text: re-fit the current design family first */
    const same = fam === "reference" ? await refCands() : fam === "visual-first" ? await vfCands() : fam === "structured" ? await patterns() : await structural([fam]);
    const variant = eng.variant || (eng.engineB && eng.engineB.variant) || null;
    const ok = same.filter(eligible).sort((a, b) => b.score - a.score);
    best = ok.find((k) => (k.variant || null) === variant) || ok[0] || null;
    if (best) { best.quality = { score: 100, poor: [] }; best.engineId = fam === "visual-first" ? "B" : "A"; how = "the same design re-fitted to your text"; }
  }
  if (!best) {
    const aC = [...(await refCands()), ...(await patterns()), ...(await structural())];
    const o = orchestrate({ aCands: aC, bCands: await vfCands(), mode, referenceExpected: !!bp, planned: fam === "visual-first" ? "B" : "A", W, H });
    best = o.best; how = keepDesign ? "the current design could not hold the new text, so the strongest valid layout was chosen" : o.reason;
  }
  const out = best.doc;
  out.engine = { ...out.engine, subject, ...(eng.refBlueprint ? { refBlueprint: eng.refBlueprint, refMode: eng.refMode } : {}), selection: { reason: (keepDesign ? "Re-fitted after a text edit: " : "Re-arranged for the new size: ") + how, chosen: best.composition + (best.variant ? ` (${best.variant})` : ""), engine: best.engineId } };

  /* carry over what the user did by hand, one item at a time, never at the cost of a new critical problem */
  const base = await validateCreative(out, vopts); let before = crits(base);
  const tryCarry = async (apply) => { const snap = JSON.stringify(out.elements); apply(); const v = await validateCreative(out, vopts); const now = crits(v); if (now.some((m) => !before.includes(m))) out.elements = JSON.parse(snap); else before = now; };
  const sameSize = W === doc.width && H === doc.height;
  for (const role of ["logo", "photo"]) {
    const o = doc.elements.find((e) => e.userPlaced && (role === "logo" ? e.type === "logo" : e.role === "photo"));
    const n = out.elements.find((e) => (role === "logo" ? e.type === "logo" : e.role === "photo"));
    if (o && n && sameSize) await tryCarry(() => { Object.assign(n, { x: o.x, y: o.y, w: o.w, h: o.h, userPlaced: true }, role === "photo" ? { focusX: o.focusX, focusY: o.focusY, zoom: o.zoom } : {}); });
  }
  for (const o of doc.elements.filter((e) => e.userStyled)) {
    const n = o.contentKey ? out.elements.find((e) => e.contentKey === o.contentKey && (e.part ?? 0) === (o.part ?? 0)) : o.role ? out.elements.find((e) => e.role === o.role) : null;
    if (n) await tryCarry(() => { for (const k of ["fill", "stroke", "fontFamily", "fontWeight"]) if (o[k] != null) n[k] = o[k]; n.userStyled = true; });
  }
  const v = await validateCreative(out, vopts);
  const crit = v.issues.filter((q) => q.level === "critical");
  const label = keepDesign ? "Re-arranged to fit your text" : `Re-arranged for ${W}×${H}`;
  return { doc: out, issues: v.issues, note: crit.length ? `${label}, but ${crit.length} problem${crit.length > 1 ? "s need" : " needs"} attention: ${crit[0].msg}` : `${label} — ${how}.` };
}
