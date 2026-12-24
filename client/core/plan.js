/* The design plan: ONE set of decisions for a creative, made by the AI art director from the brief, the reference and the
   photograph. It has no list of layouts: every area is placed freely, and the builder follows it. */
import { F } from "./aireply.js";
import { briefText } from "./brief.js";
import { ICON_NAMES } from "./icons.js";

export const paletteOf = (brief) => { const c = brief.brand.colours.map((x) => x.hex.toLowerCase()); return [...new Set([...c, "#ffffff", "#111111"])]; };

export function planFormat(brief) {
  const pal = paletteOf(brief), col = () => F.one(pal), ids = brief.message.blocks.map((b) => b.id), usps = brief.message.blocks.filter((b) => b.kind === "usp").length;
  return F.obj({
    ideas: F.list(F.text("a different design idea in one sentence", { max: 260 }), { min: 2, max: 3 }), idea: F.text("the strongest idea, chosen, in one sentence", { max: 260 }), why: F.text("why it suits this message, brand and photograph", { max: 400 }),
    background: col(),
    photo: F.obj({ place: F.box("where the photograph sits on the canvas"), corner: F.one(["square", "soft"]), subject: F.box("the main subject inside the photograph", { frame: "photo", optional: true }), face: F.box("all faces inside the photograph", { frame: "photo", optional: true }) }),
    fades: F.list(F.obj({ side: F.one(["left", "right", "top", "bottom"]), colour: col(), reach: F.num("share of the photograph", 0.1, 1), strength: F.num("strength", 0.2, 1) }), { max: 3 }),
    panels: F.list(F.obj({ place: F.box("panel"), colour: col(), opacity: F.num("opacity", 0.4, 1), corner: F.one(["square", "soft", "round"]), shadow: F.yes("shadow") }), { max: 4 }),
    groups: F.list(F.obj({ place: F.box("area for this group"), blocks: F.list(F.one(ids), { min: 1, max: 12 }), direction: F.one(["down", "across"]), align: F.one(["left", "center", "right"]), valign: F.one(["top", "middle", "bottom"]), size: F.one(["big", "normal", "quiet"]), ink: col(), accent: col(),
      highlight: F.text("up to 3 words of the headline to colour", { max: 60, optional: true }), benefits: F.one(["icons", "ticks", "columns", "cards", "lines", "plain"], { optional: true }), icons: F.list(F.one(ICON_NAMES, { optional: true }), { max: Math.max(1, usps), optional: true }), button: F.one(["pill", "soft", "square"], { optional: true }), buttonColour: { ...col(), optional: true } }), { min: 1, max: 6 }),
    logo: F.obj({ place: F.box("logo area") }, { optional: !brief.brand.logos.length }),
    lines: F.list(F.obj({ kind: F.one(["rule", "frame"]), place: F.box("line or frame", { thin: true }), colour: col() }), { max: 3 }),
  });
}

/* what only the whole plan can show. `built` adds what the builder measured */
export function planProblems(brief, plan) {
  const out = [], used = plan.groups.flatMap((g) => g.blocks);
  for (const b of brief.message.blocks) { const n = used.filter((x) => x === b.id).length; if (n !== 1) out.push(n ? `block ${b.id} is used ${n} times; use it once` : `block ${b.id} is not in any group`); }
  const h = brief.message.blocks.find((b) => b.kind === "headline"); const hg = h && plan.groups.find((g) => g.blocks.includes(h.id));
  if (hg && hg.highlight && !h.text.toLowerCase().replace(/\s+/g, " ").includes(hg.highlight.toLowerCase().replace(/\s+/g, " "))) hg.highlight = null;
  return out;
}

const shape = (w, h) => { const r = w / h; return r > 1.5 ? "wide" : r > 1.1 ? "slightly wide" : r > 0.9 ? "square" : r > 0.7 ? "portrait" : "tall"; };
export function planPrompt({ brief, W, H, photo, calm = [], avoid = [], images }) {
  const pct = (v) => (Math.round(v * 100) / 100).toString();
  const story = H / W > 1.7;
  return `You are the art director of a leading advertising agency. Design ONE finished advertisement, ${W}x${H} pixels (${shape(W, H)}), that a demanding client would publish with only tiny changes. Think of several different ideas first, then commit to the strongest and give its exact plan. A builder will construct it as separate editable layers.

${briefText(brief)}

PHOTOGRAPH: ${photo.w}x${photo.h} (${shape(photo.w, photo.h)}). ${calm.length ? `Calm areas of the photograph, measured, as x,y,w,h: ${calm.slice(0, 4).map((c) => `${pct(c.x)},${pct(c.y)},${pct(c.w)},${pct(c.h)} (${c.lum > 0.6 ? "light" : c.lum < 0.35 ? "dark" : "mid-tone"})`).join("; ")}.` : ""}
IMAGES ATTACHED, in order: ${images.join("; ")}.

HOW TO DECIDE
1. Message first. What must be seen first, second, third? The headline leads. Related blocks belong in one group: headline with its supporting line; benefits together; button last in the reading path.
2. The photograph is part of the design, not decoration behind text. Look at where its people, products and light are. Keep every face and the main subject clear. Put words in calm areas, or give them a panel or a fade that grows out of the photograph's own light and dark. The photograph may fill the canvas, bleed off one or more edges, or sit as a strong shape. Never a thin strip.
3. Composition. Choose a clear structure that this message and photograph ask for: use contrast of scale, overlap, alignment and generous empty space. Uneven splits look better than equal halves. Two or three groups are usually enough. Do not stack everything in one box, and do not repeat an earlier design.
4. Type. One dominant headline. Quiet supporting text. Use "big" for one group only.
5. Colour. Use the brand colours with purpose: one main ground, one text colour, one accent for the button and at most one highlight. Text must contrast strongly with what is behind it.
6. Benefits. Pick the treatment that suits their number and the space; choose an icon by meaning for each when it is "icons" or "columns".
7. Logo: on a ground where all of its artwork is visible, with clear space, in a corner or at the head of the design, about ${W >= H ? "10 to 16" : "18 to 26"}% of the width.
8. Lines and frames only when they add refinement. Fewer elements, better placed.
${brief.reference ? `9. The reference shows the standard and character to reach: its hierarchy, spacing, grouping and finish. ${brief.reference.mode === "close" ? "Follow its structure closely." : brief.reference.mode === "inspired" ? "Take its spirit, not its arrangement." : "Follow its approach where it suits this message."} Never copy its words, photograph or brand.\n` : ""}
RULES OF PLACEMENT
- The canvas is 1 wide and 1 high; x and y start at the top left. Keep text and logo at least 0.05 from the edges${story ? ", and out of the top 0.12 and bottom 0.14 where the app's own buttons sit" : ""}. Photograph, panels and fades may touch or fill the edges.
- Groups, the logo and faces must not overlap each other. A group on a panel lies fully inside it.
- Give a headline group at least 0.38 of the width${W > H ? "" : " and 0.2 of the height"}. "across" sets blocks side by side, for wide and low areas.
- "subject" and "face" are measured inside the photograph itself, not on the canvas.
- Every block id is used exactly once.${avoid.length ? `\n\nALREADY MADE FOR THIS BRAND (do something clearly different):\n${avoid.map((a) => "- " + a).join("\n")}` : ""}`;
}
