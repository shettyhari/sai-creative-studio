"""Offline rendered engine test. No app database, API requests or server required.
Usage: python test/e2e_policy_render.py [path-to-offline-harness.js]
If omitted, use the project's installed esbuild to create a temporary test bundle.
Requires Python Playwright/Chromium. CHROMIUM_EXECUTABLE can point to installed Chromium.
The six brands and images below are synthetic test fixtures, not actual brand artwork.
"""
import base64, json, os, subprocess, sys, tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright
root=Path(__file__).resolve().parents[1]
if len(sys.argv)>1: bundle=Path(sys.argv[1]).read_text()
else:
    cmd='''import {build} from 'esbuild';const out=await build({stdin:{contents:`import * as a from './client/autolayout.js';import * as b from './client/blueprint.js';import * as c from './client/content.js';import * as l from './client/layout.jsx';import * as v from './client/visual.js';import * as d from './client/designpolicy.js';window.__auditRequire=(id)=>({'./autolayout.js':a,'./blueprint.js':b,'./content.js':c,'./layout.jsx':l,'./visual.js':v,'./designpolicy.js':d}[id]);`,resolveDir:process.cwd()},bundle:true,format:'iife',write:false,jsxFactory:'React.createElement',jsxFragment:'React.Fragment'});console.log(out.outputFiles[0].text);'''
    bundle=subprocess.check_output(['node','--input-type=module','-e',cmd],cwd=root,text=True)
with sync_playwright() as pw:
    launch={'args':['--no-sandbox']}
    if os.getenv('CHROMIUM_EXECUTABLE'): launch['executable_path']=os.environ['CHROMIUM_EXECUTABLE']
    browser=pw.chromium.launch(**launch);page=browser.new_page();page.set_content('<html><body></body></html>')
    page.add_script_tag(content=(root/'public/vendor/react.production.min.js').read_text());page.add_script_tag(content=bundle)
    results=page.evaluate('''async()=>{
      const A=__auditRequire('./autolayout.js'),B=__auditRequire('./blueprint.js'),C=__auditRequire('./content.js'),L=__auditRequire('./layout.jsx'),P=__auditRequire('./designpolicy.js');
      const data=(w,h,fn)=>{const c=document.createElement('canvas');c.width=w;c.height=h;fn(c.getContext('2d'));return c.toDataURL('image/png')};
      const fixtures=[
      ['Cafe','#163421','#ee923f','START YOUR OWN\\nCAFÉ BUSINESS.\\nPartner with us to build and grow.\\nUSP 1\\nProven Café Business Model\\nUSP 2\\nEnd-to-End Business Support\\n📍 Capital Commitment Starts from ₹70 Lakhs\\n🛡️ ₹1.05 Lakhs Monthly Minimum Payout Protection*\\nCTA: ENQUIRE TODAY.'],
      ['Spa','#372b28','#c8a477','YOUR BUSY LIFE.\\nYOUR QUIET ESCAPE.\\nStep away from the everyday and experience the luxury of relaxation.\\n• Personalised Spa Therapies\\n• Rejuvenating Wellness Experiences\\n• Luxurious & Serene Ambience\\nCTA: BOOK YOUR MOMENT OF RELAXATION.'],
      ['Clinic','#17466a','#a8d5c8','Move with confidence.\\nPersonalised physiotherapy and rehabilitation.\\nCTA: BOOK AN APPOINTMENT.'],
      ['Interiors','#39352f','#d2ba9a','Made for everyday living.\\nExplore thoughtfully crafted furniture.\\nCTA: VISIT OUR STUDIO.'],
      ['Toys','#24498c','#f6bd48','Play. Learn. Discover.\\nLittle moments of imagination.\\nCTA: EXPLORE TODAY.'],
      ['Corporate','#182942','#8bbde0','Build your next opportunity.\\nFlexible workspace for growing teams.\\nCTA: BOOK A TOUR.']];
      const bpRaw={photo:{x:0,y:0,w:1,h:1},overlay:{type:'none',strength:0},panels:[{x:.04,y:.05,w:.49,h:.65,tone:'dark',opacity:1,radius:.02}],slots:[{role:'headline',x:.07,y:.09,w:.43,h:.17},{role:'subhead',x:.07,y:.27,w:.43,h:.11},{role:'usps',x:.07,y:.39,w:.43,h:.16},{role:'finance',x:.07,y:.57,w:.43,h:.13},{role:'cta',x:.07,y:.72,w:.43,h:.09},{role:'logo',x:.74,y:.04,w:.2,h:.08}],styles:{uspStyle:'list',ctaShape:'rounded',financeStyle:'bar',headlineCase:'upper'}};
      const out=[];
      for(const [name,p,s,copy] of fixtures){
        const brand={id:'test-'+name,name,primaryColor:p,secondaryColor:s,extraColors:['#ffffff'],primaryFont:'Arial',secondaryFont:'Arial',guidelines:{restricted:[]}};
        const content=C.parseContent(copy);const photo={w:900,h:1200,data:data(900,1200,g=>{g.fillStyle='#d8d0c4';g.fillRect(0,0,900,1200);g.fillStyle=s;g.fillRect(610,260,230,560);g.fillStyle=p;g.fillRect(640,290,170,500);}),assetId:'test-photo-'+name};
        const logo={w:240,h:80,data:data(240,80,g=>{g.fillStyle='#fff';g.fillRect(0,0,240,80);g.fillStyle=p;g.font='bold 32px Arial';g.fillText(name,12,53);})};
        const W=1080,H=1350;const subject={x:.68,y:.22,w:.25,h:.45,label:'test subject'};
        const opts={W,H,brand,content,logo,photo,photoSubject:subject,photoFocus:{x:.8,y:.5}};const vo={W,H,brand,content,requireImage:true,logoData:logo.data,subject};
        const bp=B.normalizeBlueprint(bpRaw);const refs=await B.blueprintCandidates(opts,bp,'close',vo,A.scoreCandidate,A.validateCreative);
        const generic=await A.evaluateCandidates(opts,['split-left','photo-top','editorial'],vo);
        const choice=P.selectDesign([...refs,...generic],{mode:'close',referenceExpected:true});
        const doc=choice.best.doc;const final=await A.validateCreative(doc,vo);const png=document.createElement('canvas');png.width=540;png.height=675;await L.drawDoc(png.getContext('2d'),doc,{scale:.5});
        const svg=L.buildSVG(doc);const serialized=typeof svg==='string'?svg:'';
        out.push({name,layout:choice.best.composition,eligible:P.eligible(choice.best),draft:!!choice.issue,critical:final.critical,issues:final.issues.map(x=>x.msg),hasImage:doc.elements.some(e=>e.type==='image'&&!e.placeholder&&e.src===photo.data),dimensions:[doc.width,doc.height],noFalseApproval:!!choice.issue||P.eligible(choice.best),png:png.toDataURL('image/png'),svg:serialized.includes('<svg')});
      }return out;
    }''')
    browser.close()
output=Path(os.environ.get('AUDIT_RENDER_DIR',tempfile.mkdtemp(prefix='studio-render-')));output.mkdir(parents=True,exist_ok=True)
for r in results:
    (output/(r['name']+'.png')).write_bytes(base64.b64decode(r.pop('png').split(',')[1]))
    print(json.dumps(r,ensure_ascii=False))
assert all(r['hasImage'] and r['dimensions']==[1080,1350] and r['noFalseApproval'] and r['svg'] for r in results),results
print(f'{len(results)} offline rendered fixtures; {sum(r["eligible"] for r in results)} selected layouts pass mandatory checks; {sum(r["draft"] for r in results)} explicitly flagged drafts. Renders: {output}')
