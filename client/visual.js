import { clearPhotoRegion } from "./designpolicy.js";
import { categoryStandards } from "./visualsafety.js";
/* Phase 5 — ChatGPT visual workflow.
   Claude plans the photo (brief), the app measures the layout to decide composition and negative space,
   the user generates the image in ChatGPT (their own subscription), and the studio places it into every layout. */
import { clamp } from "./shared.jsx";
import { lineRects } from "./layout.jsx";

const CELL = [["top-left", "top-centre", "top-right"], ["middle-left", "centre", "middle-right"], ["bottom-left", "bottom-centre", "bottom-right"]];

/* where the photo sits, what covers it, where the subject should go, which shape it needs */
export function visualGeometry(doc) {
  const ph = doc.elements.filter((e) => e.placeholder && !e.hidden).sort((a, b) => b.w * b.h - a.w * a.h)[0];
  if (!ph) return null;
  const x0 = Math.max(0, ph.x), y0 = Math.max(0, ph.y), x1 = Math.min(doc.width, ph.x + ph.w), y1 = Math.min(doc.height, ph.y + ph.h);
  const P = { x: x0, y: y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) };
  const idx = doc.elements.indexOf(ph);
  const obstacles = [];
  doc.elements.slice(idx + 1).forEach((e) => {
    if (e.hidden) return;
    if (e.type === "text") lineRects(e).forEach((r) => obstacles.push(r));
    else if (e.type === "logo") obstacles.push({ x: e.x, y: e.y, w: e.w, h: e.h });
    else if (e.type === "shape" && (e.role === "cta-button" || (e.role === "scrim" && !e.gradient) || e.role === "field" || e.role === "panel" || e.role === "card")) obstacles.push({ x: e.x, y: e.y, w: e.w, h: e.h });
  });
  const cw = P.w / 3, ch = P.h / 3;
  const cells = [];
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
    const cell = { x: P.x + c * cw, y: P.y + r * ch, w: cw, h: ch };
    let cover = 0;
    for (const o of obstacles) { const w = Math.min(cell.x + cell.w, o.x + o.w) - Math.max(cell.x, o.x), h = Math.min(cell.y + cell.h, o.y + o.h) - Math.max(cell.y, o.y); if (w > 0 && h > 0) cover += w * h; }
    cells.push({ r, c, frac: Math.min(1, cover / (cw * ch)) });
  }
  const busy = cells.filter((x) => x.frac > 0.1);
  let free = cells.filter((x) => x.frac <= 0.1);
  if (!free.length) free = cells.slice().sort((a, b) => a.frac - b.frac).slice(0, 3);
  const wsum = free.reduce((s, x) => s + (1 - x.frac), 0);
  const fx = free.reduce((s, x) => s + (x.c + 0.5) / 3 * (1 - x.frac), 0) / wsum;
  const fy = free.reduce((s, x) => s + (x.r + 0.5) / 3 * (1 - x.frac), 0) / wsum;
  const ratio = P.w / P.h;
  const aspect = ratio > 1.2 ? { label: "landscape 3:2", w: 1536, h: 1024 } : ratio < 0.83 ? { label: "portrait 2:3", w: 1024, h: 1536 } : { label: "square 1:1", w: 1024, h: 1024 };
  const region = clearPhotoRegion(P, obstacles, aspect);
  const cx = region ? region.x + region.w/2 : Number.isFinite(fx) ? fx : 0.5;
  const cy = region ? region.y + region.h/2 : Number.isFinite(fy) ? fy : 0.5;
  const horiz = cx < 0.4 ? "in the left third" : cx > 0.6 ? "in the right third" : "horizontally centred";
  const vert = cy < 0.4 ? "in the upper part of the frame" : cy > 0.6 ? "in the lower part of the frame" : "at mid-height";
  return {
    focus: { x: clamp(cx, 0.15, 0.85), y: clamp(cy, 0.15, 0.85) }, aspect, ratio,
    region,
    subjectWhere: `${horiz}, ${vert}`,
    clearAreas: busy.map((x) => CELL[x.r][x.c]),
    coverage: Math.round((P.w * P.h) / (doc.width * doc.height) * 100),
  };
}

/* Claude, acting as photo art director, plans the image (it sees the rendered layout and any reference) */
export function buildVisualBriefPrompt({ brand, plan, request, geo, hasLayoutImage, hasReference, refScene }) {
  return `You are a commercial photo art director. Plan ONE photograph that will be generated with an AI image model (ChatGPT) and placed into an advertising layout for the brand below. Reply with ONLY JSON.

BRAND: ${brand.name}${brand.tagline ? ` — ${brand.tagline}` : ""}
Description: ${brand.description || "(none)"}
Audience: ${plan.audience || brand.audience || "(none)"}
Tone of voice: ${brand.tone || "(none)"}
Brand colours: ${[brand.primaryColor, brand.secondaryColor, ...brand.extraColors].join(", ")}
Visual guidelines: ${brand.guidelines.visual || "(none)"}
Approved facts (do not depict claims beyond these): ${brand.guidelines.facts.join("; ") || "(none)"}

CREATIVE REQUEST: ${request}
Objective: ${plan.objective}
What the image should show (planner's note): ${plan.visualSubject || "(decide from the request)"}
${hasLayoutImage ? "\nATTACHED IMAGE 1 is the designed layout. The hatched box labelled PRODUCT PHOTO PLACEHOLDER is where your photo goes; the text and logo shown on top of it will stay." : ""}${hasReference ? `\nATTACHED IMAGE ${hasLayoutImage ? 2 : 1} is the user's reference: capture its photographic style, light and mood — never copy its content, people, text or logos.` : ""}${hasReference || refScene ? `\n\nORIGINALITY (mandatory): the reference is inspiration for quality, mood and design language only. ${refScene ? `Its photograph shows: "${refScene}". ` : ""}Your photograph must be a NEW, clearly different scene: a different setting or viewpoint of the place, different people (if any) doing something different, different poses and a different camera angle. Do not recreate the reference's building front, room layout, group arrangement or action. Say what you changed in "differentFrom".` : ""}

LAYOUT FACTS (measured by the app)
- Photo area: ${geo ? `${geo.coverage}% of the creative, shape ${geo.aspect.label}` : "full frame"}
- Main subject must sit ${geo ? geo.subjectWhere : "where it reads best"}.
- ${geo && geo.region ? "A single measured subject-safe area is authoritative; do not propose a different subject position." : "Leave breathing room around the subject."}

RULES: realistic, premium commercial photography; nothing that invents product features, prices, awards or statistics; no text, logos or brand marks inside the photo; people only if the request implies them, diverse and natural.
${categoryStandards(brand).text}
The photo is generated by an image model with a strict safety system: plan a scene that is clearly appropriate for any audience.

JSON: {"subject":"precise description of the main subject","setting":"location / background","props":"supporting details (or empty)","lighting":"light quality and direction","mood":"feeling","camera":"shot type, angle, lens, depth of field","style":"photographic style and finish","colour":"how the palette should relate to the brand colours","referenceStyle":"what to take from the reference (or empty)","differentFrom":"how this scene differs from the reference's photograph (or empty)","avoid":["things that must not appear"]}`;
}

export function buildChatGPTPrompt({ brand, plan, brief, geo, fallback }) {
  const b = brief || {};
  const s = (v) => (typeof v === "string" ? v.trim() : "");
  const clear = geo && geo.region ? "Keep all important subjects within the single clear region specified below; outside it use quiet background." : geo && geo.clearAreas.length ? `Keep the ${joinWords(geo.clearAreas)} of the frame calm, simple and free of important detail — headline text and the logo will be placed there later.` : "Leave comfortable breathing room around the subject; the photo will be cropped slightly at the edges.";
  const lines = [
    `Create one photorealistic advertising photograph for the brand "${brand.name}"${brand.tagline ? ` (${brand.tagline})` : ""}.`,
    `Purpose: ${plan.objective}${plan.audience || brand.audience ? ` — for ${plan.audience || brand.audience}` : ""}.`,
    "",
    `IMAGE FORMAT: ${geo ? geo.aspect.label : "square 1:1"} (${geo ? `${geo.aspect.w}×${geo.aspect.h}` : "1024×1024"}). Fill the entire frame — no borders or frames.`,
    `SUBJECT: ${s(b.subject) || s(plan.visualSubject) || s(fallback) || plan.objective}`,
    s(b.setting) && `SETTING: ${s(b.setting)}${s(b.props) ? `. Details: ${s(b.props)}` : ""}`,
    `COMPOSITION: ${geo && geo.region ? `Place all important subjects fully within ${Math.ceil(geo.region.x*100)}–${Math.floor((geo.region.x+geo.region.w)*100)}% across and ${Math.ceil(geo.region.y*100)}–${Math.floor((geo.region.y+geo.region.h)*100)}% down in the generated image frame.` : `Place the main subject ${geo ? geo.subjectWhere : "where it reads strongest"}.`} ${clear}`,
    geo && geo.region && `IN PLAIN WORDS: ${placeInWords(geo.region)}`,
    s(b.differentFrom) && `ORIGINALITY: ${s(b.differentFrom)}`,
    (s(b.lighting) || s(b.mood)) && `LIGHTING & MOOD: ${[s(b.lighting), s(b.mood)].filter(Boolean).join("; ")}`,
    (s(b.camera) || s(b.style)) && `CAMERA & STYLE: ${[s(b.camera), s(b.style)].filter(Boolean).join("; ")}`,
    `BRAND COLOURS: ${s(b.colour) || "let the scene harmonise naturally with"} ${[brand.primaryColor, brand.secondaryColor, ...brand.extraColors].join(", ")} — natural, not oversaturated.`,
    s(b.referenceStyle) && `REFERENCE STYLE: ${s(b.referenceStyle)}`,
    brand.guidelines.visual && `BRAND VISUAL GUIDELINES: ${brand.guidelines.visual}`,
    categoryStandards(brand).text,
    `STRICTLY AVOID: any text, letters, numbers, logos, brand marks, watermarks, signage with words, borders or UI elements${Array.isArray(b.avoid) && b.avoid.length ? `; ${b.avoid.map(s).filter(Boolean).join("; ")}` : ""}.`,
  ].filter((x) => x !== false && x !== "" && x != null);
  return lines.join("\n").replace(/\n{3,}/g, "\n\n");
}
/* the measured clear region described the way a photographer would brief it (image models follow this far better
   than percentages alone) */
export function placeInWords(r) {
  const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
  const hz = r.w > 0.7 ? "across the full width" : cx < 0.4 ? "on the left side" : cx > 0.6 ? "on the right side" : "in the centre";
  const vt = r.h > 0.7 ? "from top to bottom" : cy < 0.4 ? "in the upper part" : cy > 0.6 ? "in the lower part" : "in the middle band";
  const free = [];
  if (r.y > 0.15) free.push(`the top ${Math.round(r.y * 100)}%`);
  if (r.y + r.h < 0.85) free.push(`the bottom ${Math.round((1 - r.y - r.h) * 100)}%`);
  if (r.x > 0.15) free.push(`the left ${Math.round(r.x * 100)}%`);
  if (r.x + r.w < 0.85) free.push(`the right ${Math.round((1 - r.x - r.w) * 100)}%`);
  return `people's heads and faces, hands and the key objects appear ${hz}, ${vt} of the picture.${free.length ? ` In ${free.join(", ")} of the picture show only background (sky, wall, foliage, floor, softly blurred surroundings) — no faces or key objects there, because the advertisement's panels and text will cover it.` : ""}`;
}
const joinWords = (a) => (a.length <= 1 ? (a[0] || "") + " area" : a.slice(0, -1).join(", ") + " and " + a[a.length - 1] + " areas");

/* the official ChatGPT web address; ?q= pre-fills the composer (undocumented, so the prompt is also copied) */
export const chatgptUrl = (prompt) => { const u = "https://chatgpt.com/?q=" + encodeURIComponent(prompt); return u.length < 7500 ? u : "https://chatgpt.com/"; };

/* put an imported image into every photo placeholder of a design (independent, editable image layer) */
export function fillPlaceholders(doc, img, focus, assetId) {
  let n = 0;
  const elements = doc.elements.map((e) => {
    if (!e.placeholder) return e; n++;
    return { ...e, placeholder: false, type: "image", src: img.data, iw: img.w, ih: img.h, fit: "cover", focusX: focus ? focus.x : 0.5, focusY: focus ? focus.y : 0.5, zoom: 1, assetId, name: "Generated visual", lockRatio: false };
  });
  return { doc: { ...doc, elements }, filled: n };
}
export const hasPlaceholder = (doc) => !!(doc && doc.elements.some((e) => e.placeholder && !e.hidden));
