import { layoutBlueprint, mirrorBlueprint, protectZone, clearSubject } from "./blueprint.js";
/* Structured design patterns for every brand and every size.
   The approved copy is split into meaningful groups (headline group, information group, figures, call to action) and
   each pattern places those groups in different areas of the creative — a headline card over the photograph, an
   information rail, a figures band, an inset photo window with an overlapping title card, editorial columns.
   Patterns are blueprints for the existing blueprint layout engine (no separate engine): fonts, colours, contrast,
   subject protection, exact copy and editable layers all come from it. Nothing here is specific to any brand.
   The campaign objective (read from the prompt and the copy) and the reference's look decide the treatment of the
   benefits (cards, icons, chips, list), the CTA shape and the panel style; the canvas shape decides the geometry. */

const has = (content, ...kinds) => content.blocks.some((b) => kinds.includes(b.kind));
const count = (content, ...kinds) => content.blocks.filter((b) => kinds.includes(b.kind)).length;
const words = (content, ...kinds) => content.blocks.filter((b) => kinds.includes(b.kind)).reduce((n, b) => n + String(b.text).split(/\s+/).filter(Boolean).length, 0);

/* what the campaign is trying to do — decides the graphic treatment, never the words */
export function campaignObjective(prompt, content) {
  const t = `${prompt || ""}\n${content.blocks.map((b) => b.text).join("\n")}`.toLowerCase();
  if (has(content, "finance") || /\b(franchise|invest(ment|or)?|roi|returns?|payout|capital|business opportunit|partner with us|own a)\b/.test(t)) return "investment";
  if (has(content, "offer") || /(\d+\s?%\s?off|\bsale\b|discount|buy \d+ get|\bdeal\b|flat ₹|cashback|free (week|trial|delivery))/.test(t)) return "offer";
  if (/\b(register|summit|webinar|conference|event|launch|expo|workshop)\b/.test(t) || /\b\d{1,2}\s(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/.test(t)) return "event";
  if (count(content, "usp") >= 2) return "benefits";
  return "awareness";
}

/* benefit / CTA / panel treatment: the reference's own look when there is one, otherwise the objective's */
export function treatmentFor(objective, look, content) {
  const n = count(content, "usp", "offer");
  const ref = look && look.styles;
  const byObjective = { investment: "cards", offer: "chips", event: "cards", benefits: "icons", awareness: "icons" }[objective] || "cards";
  let uspStyle = ref && ref.uspStyle && ref.uspStyle !== "list" ? ref.uspStyle : byObjective;
  if (n < 2) uspStyle = "list";
  const ctaShape = (ref && ref.ctaShape) || (objective === "offer" || objective === "awareness" ? "pill" : "rounded");
  const lp = look && look.panel;
  const panel = { tone: lp && ["light", "dark"].includes(lp.tone) ? lp.tone : null, opacity: lp && lp.opacity ? Math.max(0.84, lp.opacity) : 0.9, radius: lp && lp.radius != null ? Math.min(0.06, lp.radius) : 0.025, shadow: lp ? !!lp.shadow : true };
  return { uspStyle, ctaShape, headlineCase: (ref && ref.headlineCase) || "as-is", financeStyle: "bar", panel };
}

const WEIGHT = { kicker: 0.5, headline: 2.6, subhead: 0.9, body: 1.0, usps: 1.0, urgency: 0.45, finance: 1.4, cta: 0.75, disclaimer: 0.3 };
const KINDS = { kicker: ["kicker"], headline: ["headline"], subhead: ["subhead"], body: ["support"], usps: ["usp", "offer"], urgency: ["urgency"], finance: ["finance"], cta: ["cta"], disclaimer: ["disclaimer"] };

/* slots for the given roles stacked in a zone, each getting height in proportion to how much it has to say */
function stack(zone, roles, content, { align = "left", tone = null, uspCols = 1, gap = 0.018 } = {}) {
  const on = roles.filter((r) => r === "headline" || has(content, ...KINDS[r]));
  if (!on.length) return [];
  const w = (r) => {
    const n = words(content, ...KINDS[r]);
    if (r === "headline") return WEIGHT.headline * Math.min(1.6, Math.max(0.7, n / 6));
    if (r === "usps") return WEIGHT.usps * Math.ceil(count(content, "usp", "offer") / uspCols) * (uspCols > 1 ? 1.15 : 0.8);
    if (r === "body" || r === "subhead") return WEIGHT[r] * Math.min(2.2, Math.max(0.8, n / 12));
    if (r === "finance") return WEIGHT.finance * Math.max(1, Math.ceil(count(content, "finance") / 2));
    return WEIGHT[r];
  };
  const tot = on.reduce((t, r) => t + w(r), 0); const avail = zone.h - gap * (on.length - 1);
  let y = zone.y; const out = [];
  for (const r of on) { const hh = (w(r) / tot) * avail; out.push({ role: r, x: zone.x, y, w: zone.w, h: hh, align, tone }); y += hh + gap; }
  return out;
}
const panelOf = (z, tone, t, extra = {}) => ({ x: z.x, y: z.y, w: z.w, h: z.h, tone, fixed: z.y <= 0.001 || z.y + z.h >= 0.999 || extra.radius === 0, opacity: extra.opacity ?? (tone === "light" || tone === "dark" ? t.panel.opacity : 1), radius: extra.radius ?? t.panel.radius, shadow: extra.shadow ?? t.panel.shadow, border: false, exact: true });
/* an invisible zone on the plain background: its blocks are laid out together, in order, never colliding */
const zone = (z) => ({ x: z.x, y: z.y, w: z.w, h: z.h, tone: "field", opacity: 0, radius: 0, shadow: false, border: false, exact: true });
const inset = (z, px, py) => ({ x: z.x + px, y: z.y + py, w: z.w - px * 2, h: z.h - py * 2 });

/* size class of the canvas */
export const shapeOf = (W, H) => { const a = H / W; return a >= 1.5 ? "story" : a >= 1.15 ? "portrait" : a >= 0.85 ? "square" : "wide"; };

/* ------- the patterns ------- */
/* 1. RAIL: full-bleed photograph, the headline group on a card, the information group on a rail across the bottom */
function rail(W, H, content, t, shape) {
  const info = has(content, "support", "usp", "offer", "urgency", "finance");
  const mx = shape === "wide" ? 0.04 : 0.06, my = mx * (W / H);
  const room = t.room || 1;
  const railH = !info ? 0 : Math.min(0.52, (shape === "story" ? 0.3 : shape === "portrait" ? 0.33 : shape === "square" ? 0.36 : 0.34) / room);
  const headW = shape === "wide" ? 0.46 : shape === "square" ? 0.66 : 0.78;
  const headH = Math.min(0.5, (shape === "wide" ? 0.5 : shape === "story" ? 0.3 : 0.32) / Math.sqrt(room));
  const logo = { role: "logo", x: mx, y: my, w: 0.22, h: shape === "wide" ? 0.12 : 0.065 };
  const hz = { x: mx, y: my + logo.h + 0.02, w: headW, h: headH };
  const headTone = t.panel.tone || "dark";
  const panels = [panelOf(hz, headTone, t)];
  const slots = [logo, ...stack(inset(hz, 0.035 * (shape === "wide" ? 0.6 : 1), 0.03 * (shape === "wide" ? 1.4 : 1)), ["kicker", "headline", "subhead", ...(info ? [] : ["cta"])], content)];
  if (info) {
    /* the rail is two touching panels (information | action) so each column is laid out on its own */
    const split = shape === "wide" ? 0.68 : 0.62; const railTone = headTone === "dark" ? "light" : "dark";
    const lz = { x: 0, y: 1 - railH, w: split, h: railH }, rz2 = { x: split, y: 1 - railH, w: 1 - split, h: railH };
    panels.push(panelOf(lz, railTone, t, { radius: 0, opacity: 0.96, shadow: false }), panelOf(rz2, "brand", t, { radius: 0, opacity: 1, shadow: false }));
    const left = inset(lz, mx, 0.028), right = inset({ ...rz2, x: rz2.x + 0.02, w: rz2.w - 0.02 }, mx * 0.7, 0.028);
    const cols = shape === "wide" ? 3 : 2;
    slots.push(...stack(left, ["body", "usps"], content, { uspCols: cols }), ...stack({ ...right, h: right.h * (has(content, "disclaimer") ? 0.84 : 1) }, ["finance", "urgency", "cta"], content));
    if (has(content, "disclaimer")) slots.push({ role: "disclaimer", x: right.x, y: right.y + right.h * 0.88, w: right.w, h: right.h * 0.12, align: "left" });
  } else if (has(content, "disclaimer")) slots.push({ role: "disclaimer", x: mx, y: 0.95, w: 1 - mx * 2, h: 0.035, align: "left" });
  return { name: "headline card + information rail", photo: { x: 0, y: 0, w: 1, h: 1, subject: null }, panels, slots };
}

/* 2. WINDOW: the photograph in an inset window, a title card overlapping its edge, the information group beside/below */
function windowed(W, H, content, t, shape) {
  const mx = shape === "wide" ? 0.04 : 0.06, my = mx * (W / H);
  const logo = { role: "logo", x: mx, y: my, w: 0.22, h: shape === "wide" ? 0.12 : 0.065 };
  const title = t.panel.tone === "dark" ? "dark" : "light";
  const slots = [logo]; const panels = [];
  if (shape === "story" || shape === "portrait") {
    /* the less there is to say below the title card, the more of the creative the photograph takes */
    const load = ["support", "usp", "finance", "urgency", "disclaimer"].filter((k) => has(content, k)).length + count(content, "usp", "offer") / 2;
    const extra = load <= 0.5 ? 0.16 : load <= 2 ? 0.08 : 0;
    let ph = ((shape === "story" ? 0.4 : 0.36) + extra) * (t.room || 1);
    /* the window is tall enough to show the photograph's whole subject (cover crop by width) */
    if (t.subject && t.img && (t.room || 1) >= 1) { const need = ((t.subject.h + 0.08) * (t.img.h / t.img.w) * (1 - mx * 2) * W) / H; ph = Math.min(0.6, Math.max(ph, need)); }
    const photo = { x: mx, y: my + logo.h + 0.02, w: 1 - mx * 2, h: ph };
    const card = { x: mx + 0.05, y: photo.y + photo.h - 0.07, w: 1 - (mx + 0.05) * 2, h: shape === "story" ? 0.2 : 0.21 };
    panels.push(panelOf(card, title, t, { opacity: 1 }));
    slots.push(...stack(inset(card, 0.04, 0.025), ["kicker", "headline", "subhead"], content, { align: "center" }));
    const below = { x: mx, y: card.y + card.h + 0.025, w: 1 - mx * 2, h: 1 - (card.y + card.h + 0.025) - my * 0.8 };
    panels.push(zone(below));
    slots.push(...stack(below, ["body", "usps", "finance", "urgency", "cta", "disclaimer"], content, { align: "center", uspCols: count(content, "usp", "offer") >= 3 ? 3 : 2 }));
    return { name: "photo window + overlapping title card", photo: { ...photo, subject: null }, panels, slots };
  }
  /* square and wide: photo window on one side, the title card overlapping its edge, information under the card */
  const pw = (shape === "wide" ? 0.46 : 0.5) * (t.room || 1);
  const photo = { x: 1 - mx - pw, y: my, w: pw, h: shape === "wide" ? 1 - my * 2 : 0.62 * (t.room || 1) };
  const card = { x: mx, y: logo.y + logo.h + 0.05, w: (1 - mx - pw) - mx + 0.08, h: shape === "wide" ? 0.42 : 0.3 };
  panels.push(panelOf(card, title, t, { opacity: 1 }));
  slots.push(...stack(inset(card, 0.03, 0.03), ["kicker", "headline", "subhead"], content));
  const below = shape === "wide"
    ? { x: mx, y: card.y + card.h + 0.04, w: card.w - 0.08, h: 1 - (card.y + card.h + 0.04) - my }
    : { x: mx, y: Math.max(card.y + card.h, photo.y + photo.h) + 0.03, w: 1 - mx * 2, h: 1 - (Math.max(card.y + card.h, photo.y + photo.h) + 0.03) - my };
  panels.push(zone(below));
  if (shape === "square" && card.y + card.h < photo.y + photo.h - 0.06) {
    /* the space under the title card, beside the photo, holds the supporting line */
    slots.push(...stack({ x: mx, y: card.y + card.h + 0.025, w: card.w - 0.08, h: photo.y + photo.h - (card.y + card.h + 0.025) }, ["body"], content));
    slots.push(...stack(below, ["usps", "finance", "urgency", "cta", "disclaimer"], content, { uspCols: Math.min(3, count(content, "usp", "offer")) }));
  } else slots.push(...stack(below, ["body", "usps", "finance", "urgency", "cta", "disclaimer"], content, { uspCols: shape === "wide" ? 2 : Math.min(3, count(content, "usp", "offer")) }));
  return { name: "photo window + overlapping title card", photo: { ...photo, subject: null }, panels, slots };
}

/* 3. COLUMNS (wide and square): headline column, a photographic column, an information column with cards */
function columns(W, H, content, t, shape) {
  if (shape !== "wide" && shape !== "square") return null;
  if (!has(content, "usp", "offer", "finance", "support", "urgency")) return null;
  const mx = 0.035, my = mx * (W / H);
  if (shape === "wide") {
    const logo = { role: "logo", x: mx, y: my, w: 0.16, h: 0.1 };
    const pw = 0.32 * (t.room || 1), side = (1 - pw - mx - 0.02) / 2;
    const lz = { x: mx, y: logo.y + logo.h + 0.04, w: side - 0.02, h: 1 - (logo.y + logo.h + 0.04) - my };
    const photo = { x: mx + side, y: 0, w: pw, h: 1 };
    const rz = { x: mx + side + pw + 0.01, y: 0, w: 1 - (mx + side + pw + 0.01), h: 1 };
    const panels = [panelOf(rz, t.panel.tone === "dark" ? "brand" : "light", t, { radius: 0, opacity: 1, shadow: false })];
    panels.push(zone(lz));
    const slots = [logo, ...stack(lz, ["kicker", "headline", "subhead", "body"], content), ...stack(inset(rz, 0.03, my * 1.4), ["usps", "finance", "urgency", "cta", "disclaimer"], content)];
    return { name: "editorial columns", photo: { ...photo, subject: null }, panels, slots };
  }
  const logo = { role: "logo", x: mx + 0.02, y: my + 0.01, w: 0.22, h: 0.06 };
  const top = { x: mx + 0.02, y: logo.y + logo.h + 0.02, w: 1 - (mx + 0.02) * 2, h: 0.22 };
  const cw = 0.56 * (t.room || 1);
  const photo = { x: 0, y: 0.34, w: cw, h: 0.66 };
  const rz = { x: cw, y: 0.34, w: 1 - cw, h: 0.66 };
  const panels = [panelOf(rz, t.panel.tone === "dark" ? "brand" : "light", t, { radius: 0, opacity: 1, shadow: false })];
  panels.push(zone(top));
  const slots = [logo, ...stack(top, ["kicker", "headline", "subhead"], content), ...stack(inset(rz, 0.035, 0.035), ["body", "usps", "finance", "urgency", "cta", "disclaimer"], content)];
  return { name: "editorial columns", photo: { ...photo, subject: null }, panels, slots };
}

/* 4. FIGURES BAND: for investment and price-led campaigns — the figures get their own band across the creative */
function figures(W, H, content, t, shape) {
  if (!has(content, "finance", "offer")) return null;
  const mx = shape === "wide" ? 0.04 : 0.06, my = mx * (W / H);
  const role = has(content, "finance") ? "finance" : "usps";
  if (shape === "wide") {
    const pw = 0.48 * (t.room || 1);
    const photo = { x: 0, y: 0, w: pw, h: 1 };
    const logo = { role: "logo", x: pw + 0.04, y: my, w: 0.16, h: 0.1 };
    const head = { x: pw + 0.04, y: logo.y + logo.h + 0.03, w: 1 - pw - 0.08, h: 0.36 };
    const band = { x: pw, y: head.y + head.h + 0.03, w: 1 - pw, h: 0.2 };
    const rest = { x: pw + 0.04, y: band.y + band.h + 0.03, w: 1 - pw - 0.08, h: 1 - (band.y + band.h + 0.03) - my };
    const panels = [panelOf(band, "brand", t, { radius: 0, shadow: false }), zone(head), zone(rest)];
    const slots = [logo, ...stack(head, ["kicker", "headline", "subhead", "body"], content), ...stack(inset(band, 0.03, 0.03), [role], content), ...stack(rest, [role === "finance" ? "usps" : "body", "urgency", "cta", "disclaimer"].filter((r, i, a) => a.indexOf(r) === i), content, { uspCols: 2 })];
    return { name: "figures band", photo: { ...photo, subject: null }, panels, slots };
  }
  const ph = (shape === "story" ? 0.46 : shape === "portrait" ? 0.44 : 0.4) * (t.room || 1);
  const photo = { x: 0, y: 0, w: 1, h: ph };
  const logo = { role: "logo", x: mx, y: my, w: 0.22, h: 0.06 };
  const card = { x: mx, y: ph - (shape === "square" ? 0.16 : 0.15), w: shape === "square" ? 0.7 : 0.8, h: shape === "square" ? 0.2 : 0.19 };
  const band = { x: 0, y: card.y + card.h + 0.02, w: 1, h: shape === "story" ? 0.13 : 0.15 };
  const rest = { x: mx, y: band.y + band.h + 0.025, w: 1 - mx * 2, h: 1 - (band.y + band.h + 0.025) - my * 0.7 };
  const panels = [panelOf(card, t.panel.tone || "dark", t), panelOf(band, "brand", t, { radius: 0, shadow: false }), zone(rest)];
  const slots = [logo, ...stack(inset(card, 0.035, 0.022), ["kicker", "headline", "subhead"], content), ...stack(inset(band, mx, 0.02), [role], content, { align: "center" }),
    ...stack(rest, ["body", role === "finance" ? "usps" : null, "urgency", "cta", "disclaimer"].filter(Boolean), content, { uspCols: Math.min(3, count(content, "usp", "offer")) })];
  return { name: "figures band", photo: { ...photo, subject: null }, panels, slots };
}

/* 5. PHOTO BAND + TWO INFORMATION COLUMNS (long messages on portrait, story and square): the photograph across the top,
   the title card on its lower edge, then the information in two columns — what it is | what to do */
function bandColumns(W, H, content, t, shape) {
  if (shape === "wide") return null;
  const n = content.blocks.length; if (n < 6) return null;
  const mx = 0.06, my = mx * (W / H);
  let ph = (shape === "story" ? 0.42 : shape === "portrait" ? 0.4 : 0.38) * (t.room || 1);
  if (t.subject && t.img && (t.room || 1) >= 1) { const need = ((t.subject.y + t.subject.h + 0.04) * (t.img.h / t.img.w) * W) / H; ph = Math.min(0.5, Math.max(ph, need)); }
  const photo = { x: 0, y: 0, w: 1, h: ph };
  const logo = { role: "logo", x: mx, y: my, w: 0.22, h: 0.065 };
  const cardH = shape === "story" ? 0.16 : 0.19;
  const card = { x: mx, y: ph - cardH * 0.55, w: shape === "square" ? 0.72 : 0.8, h: cardH };
  const top = card.y + card.h + 0.03, bot = 1 - my * 0.8;
  const split = has(content, "finance", "urgency", "cta") && has(content, "support", "usp", "offer") ? 0.56 : 1;
  const left = { x: mx, y: top, w: (1 - mx * 2) * split - (split < 1 ? 0.025 : 0), h: bot - top };
  const right = { x: mx + (1 - mx * 2) * split + 0.025, y: top, w: (1 - mx * 2) * (1 - split) - 0.025, h: bot - top };
  const panels = [panelOf(card, t.panel.tone || "dark", t), zone(left)];
  const slots = [logo, ...stack(inset(card, 0.035, 0.022), ["kicker", "headline", "subhead"], content)];
  if (split < 1) {
    panels.push(panelOf(right, t.panel.tone === "dark" ? "light" : "brand", t, { opacity: 1 }));
    slots.push(...stack(left, ["body", "usps"], content, { uspCols: 1 }), ...stack(inset(right, 0.03, 0.025), ["finance", "urgency", "cta", "disclaimer"], content));
  } else slots.push(...stack(left, ["body", "usps", "finance", "urgency", "cta", "disclaimer"], content, { uspCols: 2 }));
  return { name: "photo band + two information columns", photo: { ...photo, subject: null }, panels, slots };
}

/* 6. TYPE-LED (no photograph): a headline block, a grid of benefit cards, a CTA bar */
function typeLed(W, H, content, t, shape) {
  const mx = shape === "wide" ? 0.05 : 0.07, my = mx * (W / H);
  const logo = { role: "logo", x: mx, y: my, w: 0.22, h: shape === "wide" ? 0.12 : 0.065 };
  const accent = shape === "wide" ? { x: 0.58, y: 0, w: 0.42, h: 1 } : { x: 0, y: shape === "story" ? 0.56 : 0.54, w: 1, h: 1 - (shape === "story" ? 0.56 : 0.54) };
  const panels = has(content, "usp", "offer", "finance", "urgency") ? [panelOf(accent, t.panel.tone === "light" ? "dark" : "light", t, { radius: 0, opacity: 1, shadow: false })] : [];
  const hz = shape === "wide" ? { x: mx, y: logo.y + logo.h + 0.05, w: 0.48, h: 1 - (logo.y + logo.h + 0.05) - my } : { x: mx, y: logo.y + logo.h + 0.04, w: 1 - mx * 2, h: accent.y - (logo.y + logo.h + 0.04) - 0.03 };
  panels.push(zone(hz));
  const iz = panels.length > 1 ? inset(accent, shape === "wide" ? 0.04 : mx, shape === "wide" ? my : 0.035) : null;
  const slots = [logo, ...stack(hz, ["kicker", "headline", "subhead", "body", ...(panels.length > 1 ? [] : ["cta", "disclaimer"])], content), ...(iz ? stack(iz, ["usps", "finance", "urgency", "cta", "disclaimer"], content, { uspCols: shape === "wide" ? 1 : Math.min(2, count(content, "usp", "offer")) }) : [])];
  return { name: "type-led with benefit grid", photo: null, panels, slots };
}

/* the patterns that suit this campaign and canvas, best first (at most three: quality, not quantity) */
export function structuredBlueprints({ W, H, content, look = null, objective = "awareness", hasPhoto = true, product = false, subject = null, img = null, room = 1, arrangement = null }) {
  const shape = shapeOf(W, H); const t = { ...treatmentFor(objective, look, content), subject, img, room };
  const make = (f) => { const b = f(W, H, content, t, shape); if (!b) return null; return { pattern: f.name, room, aspect: H / W, photo: b.photo, overlay: { type: "none", strength: 0 }, panels: b.panels, slots: b.slots.filter(Boolean), styles: { uspStyle: t.uspStyle, financeStyle: t.financeStyle, financeSplit: "lines", ctaShape: t.ctaShape, headlineCase: t.headlineCase }, notes: b.name, structured: b.name }; };
  if (!hasPhoto) return [make(typeLed)].filter(Boolean);
  let order = objective === "investment" || objective === "offer" ? (shape === "wide" || shape === "square" ? [figures, columns, rail, windowed] : [figures, rail, windowed])
    : shape === "wide" || shape === "square" ? [columns, rail, windowed]
    : [rail, windowed, figures];
  /* long messages: the two-column information layout is tried first on portrait, story and square */
  if (content.blocks.length >= 6 && shape !== "wide") order.unshift(bandColumns);
  let made = [...new Set(order)].map(make).filter(Boolean);
  /* a reference that shows where the photograph sits (photo on top, beside the text…) keeps that arrangement */
  const where = { "photo-top": (p) => p.y + p.h / 2 < 0.45, "photo-bottom": (p) => p.y + p.h / 2 > 0.55, "split-left": (p) => p.x + p.w / 2 > 0.55, "split-right": (p) => p.x + p.w / 2 < 0.45 }[arrangement];
  if (where) { const keep = made.filter((b) => b.photo && where(b.photo)); if (keep.length) made = keep.map((b) => ({ ...b, keepSide: true })); }
  return made.slice(0, product ? 2 : 3);
}

/* lay each pattern out with the brand, the copy and the SAME photograph; validate the rendered result.
   Each pattern is also tried mirrored and with its text moved off the photograph's subject. */
export async function structuredCandidates(opts, validateOpts, scoreCandidate, validateCreative, { look = null, objective = "awareness", max = 3, arrangement = null } = {}) {
  const { W, H, content, photo } = opts;
  const args = { W, H, content, look, objective, hasPhoto: !!(photo && photo.data), product: !!(photo && photo.product), subject: opts.photoSubject || null, img: photo && photo.w ? { w: photo.w, h: photo.h } : null, arrangement };
  const out = [];
  for (const bp0 of structuredBlueprints(args).slice(0, max)) {
    /* a long message that doesn't fit at a readable size gets more room (a smaller photo area), not smaller type */
    for (const room of [1, 0.8, 0.64]) {
      const bp = room === 1 ? bp0 : structuredBlueprints({ ...args, room }).find((q) => q.pattern === bp0.pattern);
      if (!bp) break;
      const got = [];
      const vars = [bp];
      if (bp.photo && !(bp.keepSide && /split/.test(arrangement || ""))) { const m = mirrorBlueprint(bp); vars.push(m); for (const b of [bp, m]) { const c = clearSubject(b, protectZone(photo, opts.photoSubject, W, H, b)); if (c) vars.push(c); } }
      for (const b of vars) {
        try {
          const o = await layoutBlueprint({ ...opts, blueprint: b, mode: "close" });
          const v = await validateCreative(o.doc, validateOpts);
          o.doc.engine.composition = "structured"; o.doc.engine.variant = bp.structured + (b.mirrored ? ", mirrored" : "") + (b.repaired ? ", " + b.repaired : "") + (room < 1 ? ", more room for the copy" : "");
          o.doc.engine.objective = objective; o.doc.engine.pattern = bp.pattern;
          got.push({ ...o, composition: "structured", variant: o.doc.engine.variant, validation: v, score: scoreCandidate(o, v, {}) - (b.mirrored ? 1 : 0) - (room < 1 ? 2 : 0) });
        } catch (e) { console.warn("[structured] layout failed", e); }
      }
      out.push(...got);
      if (got.some((k) => k.fits && !(k.notes || []).length)) break;
    }
  }
  return out;
}
