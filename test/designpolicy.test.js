import test from 'node:test';
import assert from 'node:assert/strict';
import {eligible,selectDesign,reviewAccepted,canReplace} from '../client/designpolicy.js';
const k=(composition,score,issues=[],fits=true)=>({composition,score,fits,notes:[],validation:{issues}});
const critical=msg=>({level:'critical',msg});
for(const brand of ['food','wellness','healthcare','furniture','toys','corporate']) {
 test(`${brand}: invalid high-score reference cannot pass Close`,()=>{
 const ref=k('reference',99,[critical('A face is covered')]), generic=k('split',70);
 const r=selectDesign([generic,ref],{mode:'close',referenceExpected:true}); assert.ok(r.issue); assert.equal(r.best,generic); assert.equal(eligible(ref),false);
 });
 test(`${brand}: valid reference wins over higher scoring generic`,()=>{
 const ref=k('reference',70), generic=k('split',99);
 assert.equal(selectDesign([generic,ref],{mode:'close',referenceExpected:true}).best,ref);
 });
}
test('missing blueprint does not pass Close',()=>assert.ok(selectDesign([k('split',99)],{mode:'close',referenceExpected:true}).issue));
test('corrected but still flagged is not complete',()=>assert.equal(reviewAccepted({score:82,verdict:'fix',corrected:true}),false));
test('unreviewed correction is not complete',()=>assert.equal(reviewAccepted({score:90,verdict:'ship',rechecked:false}),false));
test('critical review findings block completion',()=>assert.equal(reviewAccepted({score:95,verdict:'ship',critical:['missing logo']}),false));
test('higher score cannot replace valid candidate with invalid one',()=>assert.equal(canReplace(k('reference',50),k('reference',99,[critical('CTA hidden')]),{score:50},{score:99,verdict:'ship'}),false));
test('valid reviewed repair may replace invalid candidate',()=>assert.equal(canReplace(k('reference',99,[critical('missing photo')]),k('reference',80),{score:99},{score:80,verdict:'ship'}),true));
import {clearPhotoRegion} from '../client/designpolicy.js';
test('subject placement avoids panel, uses photo rather than canvas coordinates',()=>{
 const r=clearPhotoRegion({x:100,y:100,w:800,h:1200},[{x:100,y:100,w:400,h:1200}],{w:1024,h:1536});
 assert.ok(r.x>=.5); assert.ok(r.x+r.w<=1.000001); assert.ok(r.h>.9);
});
test('subject placement does not average across a blocking middle panel',()=>{
 const r=clearPhotoRegion({x:0,y:0,w:1000,h:1000},[{x:400,y:0,w:200,h:1000}],{w:1000,h:1000});
 assert.ok(r.x+r.w<=.4 || r.x>=.6);
});
test('fully blocked photo reports no clear region',()=>assert.equal(clearPhotoRegion({x:0,y:0,w:100,h:100},[{x:0,y:0,w:100,h:100}],{w:100,h:100}),null));
import {parseContent} from '../client/content.js';
test('pre-headline approved content is not silently dropped',()=>{const r=parseContent('Open daily.\nHEADLINE: Take a break.\nCTA: BOOK TODAY.'); assert.ok(r.blocks.some(b=>b.text==='Open daily.'));});
test('explicit document title is not rendered as copy',()=>{const r=parseContent('Creative 1 — Ownership Opportunity\nHEADLINE: Open your café.\nCTA: ENQUIRE TODAY.');assert.equal(r.ignored.length,1);assert.equal(r.blocks[0].text,'Open your café.');});
