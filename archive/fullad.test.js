/* Finished-advertisement brief and proofreading: brand-agnostic, exact copy, no invented figures */
import test from "node:test"; import assert from "node:assert/strict";
import { frameFor, adPrompt, compareAd } from "../client/fullad.js";
import { parseContent } from "../client/content.js";
const content = parseContent("Own a Café Business in Gujarat.\nLet the Company Run It.\nUSP 1\nCompany-Operated Business Model\n📍 Capital from\n₹70 LAKHS\nCTA: Request Business Deck");
const brandA = { name: "Alpha Foods", industry: "Food", primaryColor: "#112233", secondaryColor: "#ffcc00", extraColors: [], primaryFont: "Poppins", secondaryFont: "Inter", guidelines: { visual: "warm, appetising", restricted: ["no alcohol"], instructions: "" } };
const brandB = { name: "Beta Motors", industry: "Mobility", primaryColor: "#000000", secondaryColor: "#22c55e", extraColors: ["#ffffff"], primaryFont: "Bebas Neue", guidelines: {} };
const ok = (texts, extra = {}) => ({ texts, logo: { visible: true, matchesOriginal: true, inFrame: true }, cut: [], overFaces: false, signage: [], ...extra });
const ALL = content.blocks.map((b) => b.text.replace(/\n/g, " "));
test("frame trims: 4:5 from 2:3, story from 2:3, landscape from 3:2, square none", () => {
  assert.equal(Math.round(frameFor(1080, 1350, { w: 1024, h: 1536 }).trimY * 1000), 83);
  assert.equal(Math.round(frameFor(1080, 1920, { w: 1024, h: 1536 }).trimX * 1000), 78);
  assert.equal(Math.round(frameFor(1920, 1080, { w: 1536, h: 1024 }).trimY * 1000), 78);
  assert.deepEqual(frameFor(1080, 1080, { w: 1024, h: 1024 }), { trimX: 0, trimY: 0 });
});
test("brief is built from whichever brand kit is selected, with every approved line verbatim", () => {
  for (const brand of [brandA, brandB]) {
    const p = adPrompt({ brand, content, W: 1080, H: 1350, gen: { w: 1024, h: 1536 }, attach: { reference: true, logo: true } });
    assert.ok(p.includes(brand.name) && p.includes(brand.primaryColor) && p.includes(brand.primaryFont));
    for (const t of ALL) assert.ok(p.includes("«" + t + "»"), t);
    assert.ok(p.includes("NEVER copy any words, names, logos, characters, prices, numbers"));
    assert.ok(p.includes("The only numbers allowed are: ₹70"));
    assert.ok(/top 8% and bottom 8% will be cut off/.test(p));
    for (const other of [brandA, brandB].filter((b) => b !== brand)) assert.ok(!p.includes(other.name));
  }
});
test("proofreading: exact copy passes; capitalisation is a design choice; signage ignored", () => {
  assert.equal(compareAd(ok(ALL.map((t) => t.toUpperCase()).concat(["CAFE OPEN"]), { signage: ["CAFE OPEN"] }), content, brandA).issues.length, 0);
});
test("proofreading: misspelling, missing line, invented figure, reference text, logo problems", () => {
  const t = ALL.slice(); t[0] = "Own a Cafe Busines in Gujarat."; t.splice(1, 1); t.push("Starting ₹1.5 Cr ROI 30%"); t.push("Visit chhotabheem.com today");
  const msgs = compareAd(ok(t, { logo: { visible: true, matchesOriginal: false, inFrame: true }, cut: ["CTA button"] }), content, brandA).issues.map((i) => i.msg).join(" | ");
  assert.match(msgs, /Copy not rendered exactly: "Own a Café Business in Gujarat\."/);
  assert.match(msgs, /Missing approved copy: "Let the Company Run It\."/);
  assert.match(msgs, /Numbers or figures that are not in the approved copy: 1\.5, 30/);
  assert.match(msgs, /Text that is not in the approved copy/);
  assert.match(msgs, /doesn't match the original logo/);
  assert.match(msgs, /Cut off at the edge: CTA button/);
});
