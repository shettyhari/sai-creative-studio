/* Phase 1 of the design core: content reader, brief, strict AI answers. No AI calls, no brand names in the code under test. */
import test from "node:test"; import assert from "node:assert/strict"; import fs from "node:fs";
import { readContent, parseContent } from "../client/content.js";
import { buildBrief, briefText, figuresIn } from "../client/core/brief.js";
import { F, formatText, readReply, askAI } from "../client/core/aireply.js";
const kinds = (c) => c.blocks.map((b) => b.kind).join(" ");
const COPY = "Headline: Grow With Us!\nSubline: A simple model.\nUSPs:\n25 Years of Experience\nFull Support\nREQUEST DETAILS\nAPPLY TODAY";
const brand = { id: "x", name: "Any Brand", industry: "Food", primaryColor: "#112233", secondaryColor: "#445566", extraColors: ["#112233", "bad"], primaryFont: "Poppins", secondaryFont: "House Font", logos: { primary: "l" },
  guidelines: { visual: "V".repeat(3000) + " END", logoUsage: "Keep clear space.", instructions: "No clip art.", restricted: ["Cheapest", "Risk-Free"], facts: ["Capital starts from ₹90 Lakhs*", "25 years of experience"], headlines: [] } };
const base = { brand, logos: [{ slot: "primary", w: 200, h: 100 }], knownFonts: ["Poppins"] };

test("the same copy is read the same wherever it is typed", () => {
  const box = readContent({ copy: COPY }), section = readContent({ prompt: `Make a post.\nCONTENT:\n${COPY}` }), inline = readContent({ prompt: `Make a warm post.\n\n${COPY}\n\nUse soft light.` });
  assert.equal(kinds(box.content), "headline subhead usp usp support cta");
  for (const r of [section, inline]) assert.deepEqual(r.content.blocks.map((b) => [b.kind, b.text]), box.content.blocks.map((b) => [b.kind, b.text]));
  assert.equal(inline.request, "Make a warm post.\n\nUse soft light.");
});
test("list headings are never printed, for any list wording", () => { for (const h of ["USPs:", "USPs", "Key Benefits:", "**Features:**", "Highlights:"]) { const c = parseContent(`Big Idea\n${h}\nOne thing\nAnother thing\nCTA: Book now`); assert.equal(kinds(c), "headline usp usp cta", h); assert.ok(!c.blocks.some((b) => /usps|benefits|features|highlights/i.test(b.text))); } });
test("instructions without copy stay instructions", () => { const r = readContent({ prompt: "Create a calm spa poster with a headline about rest." }); assert.equal(r.content, null); assert.match(r.request, /calm spa/); });
test("every brand rule reaches the brief, uncut", () => { const t = briefText(buildBrief({ ...base, copy: COPY })); for (const x of [brand.guidelines.visual, "Keep clear space.", "No clip art.", "₹90 Lakhs", "Cheapest, Risk-Free", "#112233", "House Font", "b1 [headline]"]) assert.ok(t.includes(x)); });
test("copy is carried character for character", () => { const copy = "RUN  IT!\n\n🛡️ ₹1.05 Lakhs Monthly* — “Yes”\n\nCTA: Go"; const b = buildBrief({ ...base, copy }); for (const x of b.message.blocks) assert.ok(copy.includes(x.text)); });
test("what must be checked is flagged", () => {
  const c = (copy, b = base) => buildBrief({ ...b, copy }).checks.filter((x) => x.level === "fix").map((x) => x.about);
  assert.ok(c("Cheapest Plan\nCTA: Buy").includes("restricted")); assert.ok(!c("Risky Freedom\nCTA: Buy").includes("restricted"));
  assert.ok(c("Big News\nFrom ₹70 Lakhs\nCTA: Buy").includes("facts")); assert.ok(!c("Big News\nFrom ₹90 lakhs with 25 Years\nCTA: Buy").includes("facts"));
  assert.ok(c("Big News\nNOW ONBOARDING PARTNERSEnd-to-End help\nCTA: Buy").includes("copy")); assert.ok(c("Big News\nCTA: Buy", { ...base, logos: [] }).includes("logo")); assert.ok(c("Big News\nCTA: Buy").includes("font"));
});
test("figures", () => assert.deepEqual(figuresIn("₹1.05 Lakhs, 40+ centres, 24/7 help, 100% yours, 3 easy steps"), ["₹1.05 Lakhs", "40+ centres", "100%"]));

const FMT = F.obj({ idea: F.text("the idea"), align: F.one(["left", "center"]), size: F.num("size", 10, 200), subject: F.box("subject", { optional: true }), items: F.list(F.obj({ id: F.text("id"), box: F.box("place") }), { min: 1 }) });
const good = { idea: "A", align: "Left", size: "40", subject: null, items: [{ id: "b1", box: { x: 100, y: 200, w: 500, h: 300 } }, { id: "b2", box: { x: 600, y: 700, w: 300, h: 200 } }] };
test("a usable answer is accepted in any provider's number style", () => { const r = readReply(FMT, good); assert.ok(r.ok, r.problems.join()); assert.equal(r.value.align, "left"); assert.equal(r.value.size, 40); assert.deepEqual(r.value.items[0].box, { x: .1, y: .2, w: .5, h: .3 }); });
test("an unusable answer says exactly what is wrong", () => { const r = readReply(FMT, { align: "up", size: 900, items: [{ id: "b1", box: { x: 1, y: 1, w: 0, h: 0 } }] }); assert.equal(r.value, null); assert.equal(r.problems.length, 4); assert.match(r.problems.join("|"), /idea is missing.*align must be one of.*size must be between.*items\[1\]\.box/); });
test("the format written for the AI is the one that is checked", () => { assert.match(formatText(FMT), /"align":"left"\|"center"/); });
const fake = (...replies) => { const s = { asked: [], json: async (p) => { s.asked.push(p); const r = replies.shift(); if (r && r.code) throw r; return r; } }; return s; };
test("one correction round, then stop: never a silent stand-in", async () => {
  const s = fake({ align: "up" }, good); const r = await askAI({ sample: s, step: "design plan", prompt: "P", format: FMT }); assert.equal(r.calls, 2); assert.match(s.asked[1], /idea is missing/);
  const t = fake({ code: "invalid_json" }, {}); await assert.rejects(askAI({ sample: t, step: "design plan", prompt: "P", format: FMT }), (e) => e.code === "ai_reply_unusable" && e.problems.length > 0); assert.equal(t.asked.length, 2);
});
test("no credit or a limit is passed on at once, without asking again", async () => { const s = fake({ code: "no_credit" }); await assert.rejects(askAI({ sample: s, step: "x", prompt: "P", format: FMT }), (e) => e.code === "no_credit"); assert.equal(s.asked.length, 1); });
test("no brand name is written into the design core", () => { for (const f of fs.readdirSync("client/core")) assert.doesNotMatch(fs.readFileSync("client/core/" + f, "utf8"), /carlton|govintham|adhira|bheem/i, f); });
import { planFormat, planProblems, planPrompt } from "../client/core/plan.js";
test("the plan format offers no layouts, only free placement, and every block must be used once", () => {
  const brief = buildBrief({ ...base, copy: COPY, sizes: [{ w: 1080, h: 1350 }] }); const f = formatText(planFormat(brief)); assert.doesNotMatch(f, /template|layout/i); assert.match(f, /"place":\{"x"/); assert.doesNotMatch(f, /#bad/);
  const plan = { groups: [{ blocks: ["b1", "b2", "b3"], highlight: "not in it" }, { blocks: ["b3", "b4", "b6"] }] }; const p = planProblems(brief, plan).join("|"); assert.match(p, /b3 is used 2 times/); assert.match(p, /b5 is not in any group/); assert.equal(plan.groups[0].highlight, null);
  const t = planPrompt({ brief, W: 1080, H: 1920, photo: { w: 100, h: 150 }, images: ["x"] }); assert.ok(t.includes(brand.guidelines.visual)); assert.match(t, /top 0\.12/);
});
