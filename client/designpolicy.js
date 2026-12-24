/* Shared acceptance policy: validity is a gate, never a weighted preference. */
export const criticalIssues = k => (k?.validation?.issues || []).filter(i => i.level === 'critical');
export const eligible = k => !!k && k.fits === true && !!k.validation && !criticalIssues(k).length && !(k.notes || []).length;
/* Hard defects make a layout unusable whatever its design: copy changed, text clipped or overlapping, unreadable text,
   a broken CTA, a missing or hidden photograph, a covered face, or content that doesn't fit. */
export const HARD = /Missing approved copy|Approved copy appears|isn't in the approved copy|clipped|overlaps "|low contrast|doesn't fit inside its button|split across lines|\bfaces? (is |are )?(in the photo )?(is )?cover|face in the photo|Required photograph|photograph remains visible|No clear image area|could not be verified/i;
export const hardIssues = k => criticalIssues(k).filter(i => HARD.test(i.msg));
/* A reference-derived layout that only has soft problems (e.g. a subject partly behind a panel) is kept and repaired,
   not swapped for a generic template. */
export const repairable = k => !!k && k.fits === true && !!k.validation && !hardIssues(k).length && !(k.notes || []).length;
export function selectDesign(candidates, {mode, referenceExpected = false} = {}) {
  if (!candidates.length) throw new Error('No layout candidates could be constructed.');
  const sorted = [...candidates].sort((a,b)=>b.score-a.score);
  const refs = sorted.filter(k=>k.composition==='reference');
  const valid = sorted.filter(eligible);
  const validRef = refs.find(eligible);
  if (referenceExpected && mode==='close') {
    if(validRef) return {best:validRef, reason:'Close adaptation: validated reference design', issue:null};
    /* keep the reference design when its remaining problems are repairable: the problems stay visible as critical issues */
    const fixRef = refs.find(repairable);
    if(fixRef) return {best:fixRef, reason:'Close adaptation: reference design kept; its remaining problems are shown for repair', issue:null};
    return {best:valid[0] || refs[0] || sorted[0], reason:'Close adaptation could not be validated; draft only', issue:'Close reference adaptation could not be validated. The result is a draft, not a completed reference adaptation.'};
  }
  if (referenceExpected && mode==='balanced' && !validRef) {
    /* Balanced: a repairable reference design is preferred when no layout is fully valid, or when it has no more problems than the best valid alternative has none */
    const fixRef = refs.find(repairable);
    if (fixRef && !valid.length) return {best:fixRef, reason:'Balanced: reference design kept; no layout passed every check', issue:null};
  }
  const best = (referenceExpected && mode==='balanced' && validRef) || valid[0] || sorted[0];
  return {best, reason:eligible(best)?'Selected a technically valid candidate':'No technically valid candidate; draft only', issue:eligible(best)?null:'No layout satisfies all mandatory checks. Review the draft before use.'};
}
export function reviewAccepted(r) { return !!r && !r.error && r.verdict==='ship' && Number.isFinite(r.score) && r.score>=75 && !r.generic && !(r.critical || []).length && r.rechecked!==false; }
const key = m => String(m).replace(/\d+(\.\d+)?%?/g,'#').slice(0,60);
/* Critical problems that `next` has and `current` didn't: a correction must never introduce these. */
export const newCriticals = (current, next) => { const had = new Set(criticalIssues(current).map(i=>key(i.msg))); return criticalIssues(next).filter(i=>!had.has(key(i.msg))); };
export function canReplace(current, next, before, after) {
  if(!next || !after || !Number.isFinite(after.score)) return false;
  if(!eligible(next)) {
    /* a repair of a not-yet-valid design may be accepted when it introduces no new critical problem, removes at least one, and reviews better */
    if(!current || eligible(current) || !repairable(next) || newCriticals(current,next).length) return false;
    return criticalIssues(next).length < criticalIssues(current).length || after.score > (before?.score ?? -1);
  }
  if(current && !eligible(current)) return true;
  if(reviewAccepted(before) && !reviewAccepted(after)) return false;
  return reviewAccepted(after) && !reviewAccepted(before) || after.score > (before?.score ?? -1);
}

/* Find the largest truly clear rectangle, not the average of disjoint clear cells.
   Coordinates are canvas pixels. Map into the image frame only after choosing a region. */
export function clearPhotoRegion(photo, obstacles, image) {
  const clip = o => { const x=Math.max(photo.x,o.x),y=Math.max(photo.y,o.y),r=Math.min(photo.x+photo.w,o.x+o.w),b=Math.min(photo.y+photo.h,o.y+o.h);return r>x&&b>y?{x,y,w:r-x,h:b-y}:null; };
  const blocked=obstacles.map(clip).filter(Boolean);
  // Use a bounded grid of 24 cells per side: conservative occupancy, deterministic cost.
  const n=24, dx=photo.w/n,dy=photo.h/n;
  const hits=(a,b)=>Math.min(a.x+a.w,b.x+b.w)-Math.max(a.x,b.x)>0 && Math.min(a.y+a.h,b.y+b.h)-Math.max(a.y,b.y)>0;
  const rows=Array.from({length:n},(_,y)=>Array.from({length:n},(_,x)=>blocked.some(b=>hits({x:photo.x+x*dx,y:photo.y+y*dy,w:dx,h:dy},b))));
  let best=null,score=-1;
  for(let y=0;y<n;y++) { const bad=Array(n).fill(false); for(let end=y;end<n;end++) { for(let x=0;x<n;x++)bad[x] ||= rows[end][x]; for(let x=0;x<n;) { if(bad[x]){x++;continue;}let r=x;while(r<n&&!bad[r])r++;const w=(r-x)*dx,h=(end-y+1)*dy; const v=w*h*Math.min(1,w/(photo.w*.28),h/(photo.h*.28)); if(v>score){score=v;best={x:photo.x+x*dx,y:photo.y+y*dy,w,h};}x=r; } } }
  if(!best || best.w<photo.w*.15 || best.h<photo.h*.15)return null;
  const scale=Math.max(photo.w/image.w,photo.h/image.h), cw=photo.w/(image.w*scale), ch=photo.h/(image.h*scale);
  return {x:(1-cw)/2+(best.x-photo.x)/photo.w*cw,y:(1-ch)/2+(best.y-photo.y)/photo.h*ch,w:best.w/photo.w*cw,h:best.h/photo.h*ch};
}

/* The reference's subject for the photo brief, tied to the SAME measured clear region the layout reports (no second,
   competing placement): what the subject is, where it goes, and that everything outside stays calm for the panels. */
export function referenceSubjectBrief(bp, geo) {
  if (!bp || !geo || !geo.region) return "";
  const pct = (v) => Math.round(Math.max(0, Math.min(1, v)) * 100);
  const r = geo.region; const s = bp.photo && bp.photo.subject;
  /* the reference's composition, not its content: its subject description is never reused (originality) */
  const desc = "the photograph's people and key objects";
  return `\nCOMPOSITION FOR THIS LAYOUT (from the reference design): ${desc} — with every face, hand and key object — sits fully inside ${pct(r.x)}–${pct(r.x + r.w)}% across and ${pct(r.y)}–${pct(r.y + r.h)}% down of this image (the same area as above). Everything outside that area will carry the design's panels and text: keep it a calm, soft continuation of the scene with no faces, hands, products or key objects.`;
}
