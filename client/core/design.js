/* One creative, start to finish: brief + photograph + reference → AI design plan → built layers.
   At most two AI text calls. The AI sees what the builder measured and corrects its own plan once. */
import { buildBrief } from "./brief.js";
import { askAI } from "./aireply.js";
import { planFormat, planPrompt, planProblems } from "./plan.js";
import { buildDesign, CORE_VERSION } from "./build.js";
import { analyzeBase } from "../visualfirst.js";
import { dataToBlob } from "../aiimage.js";

export async function designCreative({ sample, brief, W, H, photo, reference, logos, avoid = [], change = null, signal, onStage = () => {} }) {
  if (!brief.message) throw { code: "no_copy", message: "Add your approved advertising content first. Writing new copy isn't part of this test version." };
  if (!photo) throw { code: "no_photo", message: "Choose a photograph first." };
  onStage("thinking");
  let calm = []; try { calm = (await analyzeBase(photo.data, photo.w, photo.h, {})).regions.filter((r) => !r.scrim); } catch (_) {}
  const lim = await sample.limits().catch(() => null), max = (lim && lim.images && lim.images.maxCount) || 0; const images = [], labels = [];
  if (max > 0) { images.push(dataToBlob(photo.data)); labels.push("the photograph to use"); } if (reference && max > 1) { images.push(dataToBlob(reference.data)); labels.push("the reference design"); }
  const prompt = planPrompt({ brief, W, H, photo, calm, avoid, images: labels.length ? labels : ["none"] }) + (change ? `\n\nTHIS IS A REVISION. The current plan:\n${JSON.stringify(change.plan)}\nCHANGE REQUESTED: ${change.text}\nMake this change well and keep the rest as it is.` : "");
  let best = null; const build = async (plan) => { onStage("checking"); const b = await buildDesign({ plan, brief, W, H, photo, logos }); if (!best || b.problems.length < best.problems.length) best = { ...b, plan }; return b.problems; };
  let calls = 0; const record = []; /* every AI plan exactly as it came, for an honest look at the AI's own work */
  try {
    const r = await askAI({ sample, step: "design plan", prompt, format: planFormat(brief), record, options: { signal, ...(images.length ? { images, imageLabels: labels } : {}) }, onRetry: () => { calls = 1; onStage("correcting"); },
      check: async (plan, turn) => { const p = planProblems(brief, plan); if (p.length) return p; const q = await build(plan); return turn ? [] : q; } });
    calls = r.calls;
  } catch (e) { if (!best || !e || e.code !== "ai_reply_unusable") throw e; calls = 2; } /* the first plan was usable: it is kept, with its open points shown */
  best.doc.core = { version: CORE_VERSION, plan: best.plan, source: "ai", calls, record, at: Date.now() };
  return { ...best, calls };
}
export { buildBrief };
