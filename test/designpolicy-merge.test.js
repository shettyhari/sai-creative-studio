/* Merged design policy: the architecture patch's validity gates plus the behaviours that already worked. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { selectDesign, canReplace, repairable, newCriticals, referenceSubjectBrief } from '../client/designpolicy.js';
const k = (composition, score, issues = [], fits = true) => ({ composition, score, fits, notes: [], validation: { issues } });
const critical = (msg) => ({ level: 'critical', msg });
const soft = critical("The photo's main subject (man) is cropped — only 57% is visible.");
const hard = critical('Missing approved copy: "ENQUIRE TODAY."');
for (const brand of ['food', 'wellness', 'healthcare', 'furniture', 'toys', 'corporate']) {
  test(`${brand}: Close keeps a reference design whose only problems are repairable`, () => {
    const ref = k('reference', 40, [soft]), generic = k('split-left', 99);
    const r = selectDesign([generic, ref], { mode: 'close', referenceExpected: true });
    assert.equal(r.best, ref); assert.equal(r.issue, null); assert.ok(repairable(ref));
  });
  test(`${brand}: Close never keeps a reference design with a hard defect`, () => {
    const ref = k('reference', 99, [hard]), generic = k('split-left', 50);
    const r = selectDesign([generic, ref], { mode: 'close', referenceExpected: true });
    assert.equal(r.best, generic); assert.ok(r.issue);
  });
}
test('Balanced prefers a valid reference design over a higher-scoring generic one', () => {
  const ref = k('reference', 60), generic = k('split-left', 99);
  assert.equal(selectDesign([generic, ref], { mode: 'balanced', referenceExpected: true }).best, ref);
});
test('Balanced keeps a repairable reference design when nothing is fully valid', () => {
  const ref = k('reference', 40, [soft]), generic = k('split-left', 99, [critical('The logo is hard to see against its background.')]);
  assert.equal(selectDesign([generic, ref], { mode: 'balanced', referenceExpected: true }).best, ref);
});
test('Balanced uses a valid generic layout only when no reference design is usable', () => {
  const ref = k('reference', 99, [hard]), generic = k('split-left', 50);
  assert.equal(selectDesign([generic, ref], { mode: 'balanced', referenceExpected: true }).best, generic);
});
test('a correction that removes a problem without adding one is accepted', () => {
  const cur = k('reference', 50, [soft, critical('Text or graphics cover the photo\'s main subject (man, 35% covered).')]);
  const next = k('reference', 60, [soft]);
  assert.equal(newCriticals(cur, next).length, 0);
  assert.equal(canReplace(cur, next, { score: 62, verdict: 'fix', critical: [] }, { score: 70, verdict: 'fix', critical: [] }), true);
});
test('a correction that introduces a new critical problem is rejected, however well it reviews', () => {
  const cur = k('reference', 50, [soft]);
  const next = k('reference', 90, [critical('The call-to-action button doesn\'t stand out from the background around it (1.2:1).')]);
  assert.equal(canReplace(cur, next, { score: 60 }, { score: 95, verdict: 'ship', critical: [] }), false);
});
test('a valid design is never replaced by an invalid one', () => {
  assert.equal(canReplace(k('reference', 50), k('reference', 99, [soft]), { score: 80, verdict: 'ship', critical: [] }, { score: 99, verdict: 'ship', critical: [] }), false);
});
test('composition brief: one placement, taken from the measured clear region', () => {
  const bp = { photo: { subject: { desc: 'a couple at a café table' } } };
  const t = referenceSubjectBrief(bp, { region: { x: 0.5, y: 0.2, w: 0.45, h: 0.6 } });
  assert.match(t, /50–95% across and 20–80% down/); assert.doesNotMatch(t, /a couple at a café table/, 'originality: the reference\'s own scene is never reused as the subject');
  assert.equal((t.match(/% across/g) || []).length, 1, 'exactly one placement instruction');
  assert.equal(referenceSubjectBrief(bp, { region: null }), '', 'no region → no competing instruction');
});
