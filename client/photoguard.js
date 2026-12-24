/* Mandatory-photo guard.
   When a creative needs a new photograph, the studio must not depend on the AI remembering to leave a
   photo area in its layout. These helpers are deterministic (no AI calls):
   - promptWantsPhoto: does the user's own prompt explicitly ask for photography?
   - ensurePhotoSlot: guarantees the layout has a photo area, inserting a full-bleed one with a text scrim if the AI left none
   - hasRealVisual / photoCount: is a real (non-placeholder, non-logo) image actually in the design? */
import { lineRects } from "./layout.jsx";
import { uid } from "./shared.jsx";

const NEGATED = /\b(no|without|zero|avoid|skip|exclude)\s+(any\s+|a\s+|an\s+)?(photo|photos|photograph|photographs|photography|images?|pictures?|imagery|visuals?)\b|\b(type[- ]only|text[- ]only|typography[- ]only|purely typographic|type[- ]led)\b/i;
const WANTS = /\b(photo|photos|photograph|photographs|photography|photographic|photoreal|photo-?realistic|picture|pictures|imagery|image of|images of|an image|with (an |a )?image|hero (shot|image)|product shot|lifestyle (shot|image|photo)|stock (photo|image)|camera shot|scene of|showing (a|an|the|people|guests|customers|women|men|clients))\b/i;

export function promptWantsPhoto(text) {
  const t = String(text || "");
  if (!t.trim()) return false;
  if (NEGATED.test(t)) return false;
  return WANTS.test(t);
}

export const isPhotoEl = (e) => !!e && (e.placeholder || (e.type === "image" && e.type !== "logo"));
export const photoCount = (doc) => (doc && Array.isArray(doc.elements) ? doc.elements.filter(isPhotoEl).length : 0);
export const hasRealVisual = (doc) => !!(doc && Array.isArray(doc.elements) && doc.elements.some((e) => e.type === "image" && !e.placeholder && !e.hidden && typeof e.src === "string" && e.src.length > 0));

const lumOf = (hex) => { const n = parseInt(String(hex || "#000000").slice(1), 16); const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };

/* returns { doc, added } — doc always has a visible photo area (placeholder) or a real image */
export function ensurePhotoSlot(doc, brand) {
  if (!doc || !Array.isArray(doc.elements)) return { doc, added: false };
  if (hasRealVisual(doc)) return { doc, added: false };
  const existing = doc.elements.find((e) => e.placeholder);
  if (existing) {
    if (!existing.hidden) return { doc, added: false };
    return { doc: { ...doc, elements: doc.elements.map((e) => (e === existing ? { ...e, hidden: false } : e)) }, added: true };
  }
  const W = doc.width, H = doc.height;
  const els = doc.elements.slice();
  /* go above any full-canvas background fields, below everything else */
  let at = 0;
  while (at < els.length && els[at].type === "shape" && !els[at].hidden && els[at].x <= 2 && els[at].y <= 2 && els[at].w >= W - 4 && els[at].h >= H - 4) at++;
  const brandId = brand && brand.id;
  const ph = { id: uid(), type: "image", placeholder: true, src: "", name: "Photo placeholder", x: 0, y: 0, w: W, h: H, fit: "cover", lockRatio: false, role: "photo", brandId };
  /* gradient scrim behind the text zone so copy stays readable once the photo is in */
  const texts = els.filter((e) => e.type === "text" && !e.hidden);
  const toAdd = [ph];
  if (texts.length) {
    let y0 = H, y1 = 0;
    for (const t of texts) { let rs = []; try { rs = lineRects(t); } catch (_) {} if (rs.length) { y0 = Math.min(y0, ...rs.map((r) => r.y)); y1 = Math.max(y1, ...rs.map((r) => r.y + r.h)); } else { y0 = Math.min(y0, t.y); y1 = Math.max(y1, t.y + (t.fontSize || 40) * 1.3); } }
    const cols = [brand && brand.primaryColor, brand && brand.secondaryColor, ...((brand && brand.extraColors) || []), "#111111"].filter((c) => typeof c === "string" && /^#[0-9a-f]{6}$/i.test(c));
    const dark = cols.sort((a, b) => lumOf(a) - lumOf(b))[0] || "#111111";
    const low = (y0 + y1) / 2 > H / 2;
    const pad = Math.round(H * 0.12);
    const sy = low ? Math.max(0, Math.round(y0 - pad)) : 0;
    const ey = low ? H : Math.min(H, Math.round(y1 + pad));
    toAdd.push({ id: uid(), type: "shape", shape: "rect", role: "scrim", name: "Scrim", x: 0, y: sy, w: W, h: Math.max(1, ey - sy), fill: dark, gradient: { to: dark, direction: low ? "down" : "up", fromOpacity: 0, toOpacity: 0.85 }, opacity: 1, radius: 0, stroke: dark, strokeWidth: 0, lockRatio: false, brandId });
  }
  els.splice(at, 0, ...toAdd);
  return { doc: { ...doc, elements: els }, added: true };
}
