/* Finished-advertisement generation: the image model designs the WHOLE advertisement (photography, typography,
   graphics, cards, hierarchy, CTA) from one internally built brief, with the reference, the original logo and an
   optional product photo attached as input images. Brand-agnostic: everything brand-specific is read from the kit.
   The result is a single flattened image; it is checked against the approved copy, logo and canvas after generation. */

const ROLE = { headline: "HEADLINE (largest, dominant)", subhead: "SUBHEADLINE (second level)", support: "SUPPORTING LINE", usp: "FEATURE / USP (one per card or bullet)", finance: "FINANCIAL HIGHLIGHT (prominent figure)", offer: "OFFER (prominent)", cta: "CALL-TO-ACTION BUTTON", disclaimer: "DISCLAIMER (small print)", date: "DATE / VENUE", contact: "CONTACT" };

/* the generated frame vs the requested canvas: the outer bands are trimmed afterwards, so nothing important may go there */
export function frameFor(W, H, gen) {
  const r = W / H, g = gen.w / gen.h;
  if (Math.abs(r - g) < 0.01) return { trimX: 0, trimY: 0 };
  return r < g ? { trimX: (1 - r / g) / 2, trimY: 0 } : { trimX: 0, trimY: (1 - g / r) / 2 };
}
const pct = (v) => Math.round(v * 100);
const shapeName = (W, H) => { const r = W / H; return Math.abs(r - 1) < 0.03 ? "square" : r < 0.62 ? "tall story" : r < 0.9 ? "portrait" : r > 1.6 ? "wide landscape" : "landscape"; };

export function adPrompt({ brand, content, W, H, gen, attach = {}, refStyle, objective, standards, corrections = [] }) {
  const g = brand.guidelines || {};
  const colours = [brand.primaryColor, brand.secondaryColor, ...(brand.extraColors || [])].filter(Boolean);
  const f = frameFor(W, H, gen);
  const lines = content.blocks.map((b, i) => `${i + 1}. ${ROLE[b.kind] || b.kind.toUpperCase()}: «${b.text.replace(/\n/g, " / ")}»`);
  const numbers = (content.blocks.map((b) => b.text).join(" ").match(/[₹$€£]?\s?\d[\d,.]*\s?(%|lakhs?|crores?|cr|k|l)?/gi) || []).map((s) => s.trim());
  const imgs = [];
  let n = 0;
  if (attach.reference) imgs.push(`Image ${++n} is the DESIGN REFERENCE.`);
  if (attach.logo) imgs.push(`Image ${++n} is the brand's ORIGINAL LOGO.`);
  if (attach.product) imgs.push(`Image ${++n} is the PRODUCT to feature.`);
  const rs = refStyle || {};
  return [
    `Design a complete, finished, professional ${shapeName(W, H)} social-media advertisement for ${brand.name}${brand.industry ? ` (${brand.industry})` : ""}. Deliver the whole advertisement as one image: photography, typography, graphic elements, information cards, visual hierarchy and the call-to-action button — not a background photo.`,
    imgs.length ? `ATTACHED IMAGES: ${imgs.join(" ")}` : "",
    attach.reference ? `REFERENCE: follow the reference's overall design language — its layout structure, how photography and text share the space, the card/panel treatment, typographic hierarchy, decorative graphics and CTA styling${rs.mode === "close" ? ", staying close to its composition" : ", adapted freely to this copy"}. Create new, original photography for this brand. NEVER copy any words, names, logos, characters, prices, numbers, offers, phone numbers or claims from the reference.` : "",
    attach.logo ? `LOGO: reproduce the attached original logo exactly once, unaltered (same artwork, colours and proportions — do not redraw, restyle, re-letter or invent a logo), clearly visible on a clean area, at a prominent but tasteful size.` : `LOGO: no logo artwork is supplied — do not invent one.`,
    attach.product ? `PRODUCT: show the attached product faithfully as the hero (same shape, colours and details).` : "",
    `EXACT COPY — render ONLY these texts, each exactly once, spelled exactly as written (same words, numbers, currency symbols, punctuation and capitalisation; « » are delimiters, not text; "/" marks a preferred line break):`,
    ...lines,
    `Do not add ANY other text: no extra slogans, labels such as "USP" or "CTA", prices, figures, dates, phone numbers, web addresses, hashtags or claims.${numbers.length ? ` The only numbers allowed are: ${[...new Set(numbers)].join(", ")}.` : " The copy contains no numbers — show none."}`,
    `TYPOGRAPHY: crisp, perfectly legible, correctly spelled lettering; strong hierarchy (headline clearly dominant, CTA as a button). Brand typefaces: ${[brand.primaryFont, brand.secondaryFont].filter(Boolean).join(" for headlines, ") || "clean modern sans-serif"}${brand.secondaryFont ? " for body text" : ""} — or the closest visual equivalent.`,
    colours.length ? `BRAND COLOURS: ${colours.join(", ")} — use them for panels, cards, headline accents and the CTA.` : "",
    g.visual ? `BRAND VISUAL GUIDELINES: ${g.visual}` : "",
    g.restricted && g.restricted.length ? `RESTRICTED: ${g.restricted.join("; ")}` : "",
    g.instructions ? `BRAND INSTRUCTIONS: ${g.instructions}` : "",
    objective ? `CAMPAIGN OBJECTIVE: ${objective}` : "",
    standards || "",
    f.trimX || f.trimY ? `FINAL FORMAT ${W}×${H}: this image will be trimmed to that shape — ${f.trimY ? `the top ${pct(f.trimY)}% and bottom ${pct(f.trimY)}%` : `the left ${pct(f.trimX)}% and right ${pct(f.trimX)}%`} will be cut off. Put ALL text, the logo, the CTA and every face fully inside the central area, with a comfortable margin; fill the outer bands only with continuing background.` : `FINAL FORMAT ${W}×${H}. Keep all text, the logo and the CTA at least 4% away from every edge.`,
    `People must look natural and be fully visible where it matters (no text over faces). No watermarks, borders, mock-up frames or device screens.`,
    corrections.length ? `CORRECTIONS FROM THE PREVIOUS ATTEMPT (fix all of these): ${corrections.join(" ")}` : "",
  ].filter(Boolean).join("\n");
}

/* centre-crop the generated frame to the requested shape and scale to the exact canvas */
export async function fitToCanvas(data, W, H) {
  const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error("The generated advertisement could not be read.")); i.src = data; });
  const iw = img.naturalWidth, ih = img.naturalHeight, k = Math.max(W / iw, H / ih), sw = W / k, sh = H / k;
  const cv = document.createElement("canvas"); cv.width = W; cv.height = H;
  const x = cv.getContext("2d"); x.imageSmoothingQuality = "high";
  x.drawImage(img, (iw - sw) / 2, (ih - sh) / 2, sw, sh, 0, 0, W, H);
  return { data: cv.toDataURL("image/png"), w: W, h: H, source: { w: iw, h: ih } };
}

export function checkPrompt(content, brand) {
  return `ADVERTISEMENT CHECK. You are proofreading a finished advertisement image for ${brand.name}. Report exactly what is visible; do not correct anything.
1. "texts": every piece of readable text in the image, in reading order, transcribed EXACTLY character by character (keep spelling mistakes, capitalisation, punctuation, currency symbols). Do not include text that is only inside the logo artwork or on incidental background signage.
2. "logo": is a brand logo visible? Does it look like the original logo (attached as the second image), unaltered? Is it fully inside the frame?
3. "cut": list any text, logo or button that is cut off by the image edge.
4. "overFaces": true if any text or panel covers a person's face.
5. "signage": texts that appear only on background signs, shopfronts or products (not part of the advertisement layout).
Reply with ONLY JSON: {"texts":["..."],"logo":{"visible":true,"matchesOriginal":true,"inFrame":true},"cut":["..."],"overFaces":false,"signage":["..."]}`;
}

const norm = (s) => String(s || "").normalize("NFKC").replace(/[“”«»"]/g, "").replace(/[‘’]/g, "'").replace(/[–—]/g, "-").replace(/\s+/g, " ").trim().toLowerCase();
const words = (s) => norm(s).replace(/[^\p{L}\p{N}₹$€£%&.,'-]+/gu, " ").split(" ").filter(Boolean);
const NUM = /\d[\d,.]*/g;
/* 1 − normalised edit distance */
function similar(a, b) {
  if (a === b) return 1; if (!a || !b) return 0;
  const m = a.length, n = b.length; let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) { const cur = [i]; for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = cur; }
  return 1 - prev[n] / Math.max(m, n);
}

/* compare what the model rendered with the approved copy; capitalisation differences are tolerated (design choice),
   anything else — missing, misspelled, invented or copied text, a wrong figure — is reported */
export function compareAd(raw, content, brand) {
  const issues = [];
  const seen = (Array.isArray(raw && raw.texts) ? raw.texts : []).map(String).filter((t) => t.trim());
  const signage = new Set((Array.isArray(raw && raw.signage) ? raw.signage : []).map(norm));
  const layout = seen.filter((t) => !signage.has(norm(t)));
  const all = norm(layout.join(" "));
  const allW = words(layout.join(" "));
  for (const b of content.blocks) {
    const want = norm(b.text.replace(/\n/g, " "));
    if (all.includes(want)) continue;
    const ww = words(b.text); const hit = ww.filter((w) => allW.includes(w)).length;
    const close = layout.some((t) => similar(norm(t), want) >= 0.75);
    if (close || hit / Math.max(1, ww.length) >= 0.85) issues.push({ level: "critical", msg: `Copy not rendered exactly: "${b.text.replace(/\n/g, " ")}" appears with spelling or wording differences.` });
    else issues.push({ level: "critical", msg: `Missing approved copy: "${b.text.replace(/\n/g, " ")}".` });
  }
  /* text the copy doesn't contain (invented or copied from the reference) */
  const approvedW = new Set(words(content.blocks.map((b) => b.text).join(" ")).concat(words(brand.name || "")));
  const extra = layout.filter((t) => { const w = words(t); return w.length && w.filter((x) => !approvedW.has(x)).length / w.length > 0.5; });
  if (extra.length) issues.push({ level: "critical", msg: `Text that is not in the approved copy: ${extra.slice(0, 4).map((t) => `"${t}"`).join(", ")}.` });
  const approvedNums = new Set((content.blocks.map((b) => b.text).join(" ").match(NUM) || []).map((x) => x.replace(/[,.]$/, "")));
  const badNums = [...new Set((layout.join(" ").match(NUM) || []).map((x) => x.replace(/[,.]$/, "")).filter((x) => !approvedNums.has(x)))];
  if (badNums.length) issues.push({ level: "critical", msg: `Numbers or figures that are not in the approved copy: ${badNums.slice(0, 5).join(", ")}.` });
  const logo = (raw && raw.logo) || {};
  if (logo.visible === false) issues.push({ level: "critical", msg: "The brand logo is not visible." });
  else if (logo.matchesOriginal === false) issues.push({ level: "critical", msg: "The logo in the image doesn't match the original logo (it was redrawn or altered)." });
  else if (logo.inFrame === false) issues.push({ level: "critical", msg: "The logo is cut off by the edge." });
  if (Array.isArray(raw && raw.cut) && raw.cut.length) issues.push({ level: "critical", msg: `Cut off at the edge: ${raw.cut.slice(0, 3).join(", ")}.` });
  if (raw && raw.overFaces) issues.push({ level: "warn", msg: "Text or a panel covers a person's face." });
  return { issues, texts: seen };
}

export const FLAT_NOTE = "This is a finished advertisement generated as a single flattened image. The image itself can't be edited layer by layer; corrections to wording mean generating again, or using the editable layout option.";
export const MAX_AD_ATTEMPTS = 2; /* the first design + at most one automatic correction */
