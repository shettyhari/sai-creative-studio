window.__prompts=[]; window.__imgs=[]; window.__failNext=false;
const LONG='Your office, ready today — flexible desks, private cabins and meeting rooms across the city for founders who move fast and teams that keep growing every single quarter';
const ART={visualHook:'Hook',mainSubject:'Desk',headlineHierarchy:'Headline first',imageComposition:'Crop',typographyDirection:'Bold sans',colourBalance:'60/30/10',logoPlacement:'Top left',overall:'Campaign idea'};
function __plan(req){
  if(req.includes('BREAK')) throw {code:'invalid_json',message:'bad'};
  req=req.replace(/^"{3}|"{3}$/g,''); const q=(req.match(/"([^"]+)"/g)||[]).map(x=>x.slice(1,-1));
  if(/headline bigger/i.test(req)) return {task:'modify',brand:null,modifyInstruction:'Make the headline bigger',modifyTarget:'last',sizes:[],count:1,summary:'Make the headline bigger on the last creative.'};
  if(/1200x627/.test(req) && /Adhira/.test(req)) return {task:'adapt',brand:'Adhira & Appa',sizes:[{w:1200,h:627,label:'LinkedIn'}],modifyInstruction:'LinkedIn version',count:1,summary:'Adapt to LinkedIn.'};
  if(/Adhira/.test(req)) { const sizes=/two sizes/i.test(req)?[{w:1080,h:1350,label:'Portrait'},{w:1920,h:1080,label:'Landscape'}]:/square/i.test(req)?[{w:1080,h:1080,label:'Square'}]:[{w:1080,h:1350,label:'Instagram portrait'}];
    return {task:'reference',brand:'Adhira & Appa',objective:'Franchise enquiries',creativeType:'Instagram post',sizes,count:1,visual:'new-image',visualSubject:'premium cafe table with coffee and focaccia',copyMode:'exact',headline:'START A CAFE TODAY',subheadline:'Rewritten by the planner',cta:'Apply',style:'Premium / luxury',summary:'Adhira franchise post.'}; }
  if(/Zen Yoga Studio/.test(req)) return {task:'new',brandMentioned:'Zen Yoga Studio',brand:null,sizes:[{w:1080,h:1080}],count:1,visual:'none',summary:'Zen post'};
  if(/Carlton Wellness about detox/.test(req)) return {task:'new',brandMentioned:'Carlton Wellness',brand:null,sizes:[{w:1080,h:1080}],count:1,visual:'none',summary:'Detox post'};
  if(/carlton spa/.test(req)) return {task:'new',brandMentioned:'carlton spa',brand:null,sizes:[{w:1080,h:1920,label:'Story'}],count:1,visual:'none',summary:'Weekend story'};
  if(/Carlton Wellness Spa/.test(req)) return {task:'new',brandMentioned:'Carlton Wellness Spa',brand:'GoMill',objective:'Promote the new aromatherapy massage',sizes:[{w:1080,h:1080}],count:1,visual:'new-image',visualSubject:'calm aromatherapy massage room',summary:'Spa post'};
  if(/Chhota Bheem/.test(req)) return {task:'reference',brand:'Chhota Bheem Cafe',objective:'Franchise enquiries from prospective café owners',creativeType:'Instagram post',sizes:[{w:1080,h:1350,label:'Instagram portrait'}],count:1,visual:'new-image',visualSubject:'a family enjoying a character-themed café',copyMode:'exact',summary:'One reference-inspired franchise post.'};
  if(/GoMill/.test(req)) return {task:'new',brandMentioned:'GoMill',brand:'GoMill',objective:'Launch multigrain atta',sizes:[{w:1080,h:1080}],count:1,visual:'none',summary:'GoMill post'};
  if(/1200x627/.test(req)) return {task:'adapt',brand:null,sizes:[{w:1200,h:627,label:'LinkedIn'}],modifyInstruction:'LinkedIn version',count:1,summary:'Adapt the last creative to LinkedIn.'};
  if(/Nova Labs/.test(req)) return {task:'new',brand:'Nova Labs',objective:'Launch our headphones',creativeType:'Product ad',sizes:[{w:1080,h:1080,label:'Square'}],count:2,needsProductPhoto:true,visual:'new-image',visualSubject:'matte black over-ear headphones',copyMode:'suggest',summary:'Two product ads for the headphones.'};
  if(/story/i.test(req)) return {task:'variations',brand:'Acme Workspaces',objective:'Drive centre tours',headline:q[0]||'',cta:q[1]||'',audience:'Startup founders',creativeType:'Instagram story ad',sizes:[{w:1080,h:1920,label:'Story'}],count:2,style:'Premium / luxury',copyMode:'exact',needsProductPhoto:true,requiredAssets:['product photo','logo'],assumptions:['Used the brand audience'],summary:'Two premium story ads.'};
  if(/reference/i.test(req)) return {task:'new',brand:'Acme Workspaces',sizes:[{w:1080,h:1080,label:'Square'}],count:1,referenceNotes:'follow its composition',summary:'A reference-inspired post.'};
  return {task:'new',brand:null,objective:req,sizes:[],count:1,summary:'One post.'};
}
function __design(prompt){ const o=__design0(prompt); if(o && o.conceptName && prompt.includes('LAYOUT CONCEPT') && prompt.includes('BRAND: Carlton')) o.conceptName='GoMill Harvest Feast'; return o; }
function __design0(prompt){
  window.__prompts.push(prompt);
  if(prompt.startsWith('ORIGINALITY CHECK.')){ const q=window.__origScript; return Array.isArray(q)?(q.length>1?q.shift():q[0]):(q||{copied:12,sameSetting:false,samePeopleOrPoses:false,sameCameraAngle:false,sameArrangement:false,differences:'a different scene',avoid:''}); }
  if(prompt.startsWith('VISUAL CONCEPT.')) return (window.__conceptScript!==undefined?window.__conceptScript:{scene:'a calm premium interior',subject:{desc:'the main subject',x:0.55,y:0.25,w:0.4,h:0.55},copyAreas:[{for:'main',x:0.06,y:0.06,w:0.44,h:0.6,backdrop:'soft plain wall'},{for:'details',x:0.06,y:0.8,w:0.6,h:0.14,backdrop:'even floor'}],logoArea:{x:0.72,y:0.04,w:0.22,h:0.08},graphics:'a thin line frame in the brand gold',lighting:'warm window light',mood:'calm',camera:'eye level',align:'left'});
  if(prompt.includes('SAFE VISUAL CONCEPT')) return (window.__conceptScript||{subject:'a calm, candle-lit spa treatment room with rolled white towels, a ceramic tea set and natural stones on a wooden bench',setting:'premium wellness spa interior, warm wood and linen',props:'tea, towels, stones, a small plant',people:'no people',lighting:'warm window light',mood:'tranquil, premium',camera:'medium-wide, eye level',avoid:['people undressed'],why:'Shows the spa ritual through the environment instead of a person lying on a massage table.'});
  if(prompt.includes('VISUAL LIBRARY PICK')) return (window.__pickScript||{pick:1,why:'warm, premium treatment-room photo that fits the message'});
  if(prompt.includes('REFERENCE DESIGN BLUEPRINT')) return (window.__bpScript||{});
  if(prompt.includes('REFERENCE COMPARISON')) return (Array.isArray(window.__cmpScript)?(window.__cmpScript.length>1?window.__cmpScript.shift():window.__cmpScript[0]):window.__cmpScript||{scores:{composition:80,typography:80,imageIntegration:80,sophistication:80,subjectVisibility:80,information:80,graphics:80,logo:80,readability:80},overall:80,generic:false,critical:[]});
  if(prompt.includes('SUBJECT LOCATION')) return (window.__subjectScript||{label:'round subject',box:{x:0.38,y:0.22,w:0.44,h:0.36},faces:false});
  if(prompt.includes('REFERENCE LAYOUT ANALYSIS')) return (window.__refScript||{kind:'photo',composition:'split-left',textAlign:'left',theme:'dark',photoStyle:'Warm, moody cafe photography with soft window light and dark wood',notes:'Strong headline, generous spacing'});
  if(prompt.includes('planning brain')) return __plan(prompt.split('USER REQUEST:\n')[1].split('\n\nBRANDS IN THIS WORKSPACE')[0]);
  if(prompt.includes('commercial photo art director') && prompt.includes('BRAND: Carlton')) return {subject:'Massage stones and oils',setting:'Warm spa room next to a GoMill flour display',lighting:'Soft candle light',mood:'Calm',camera:'50mm',style:'Editorial',colour:'Use #e85d04 accents',avoid:[]};
  if(prompt.includes('commercial photo art director')) return {subject:'Matte black over-ear headphones resting on a smooth stone plinth',setting:'Minimal studio with a warm grey backdrop',props:'',lighting:'Soft key light from the left, gentle rim light',mood:'Calm, premium',camera:'Eye-level product shot, 85mm, shallow depth of field',style:'High-end commercial photography',colour:'Muted greys that let the brand colours pop',referenceStyle:'',avoid:['cables','packaging']};
  if(prompt.includes('strict senior creative director')){ const sc=(window.__reviewScript||[]).shift(); return sc || {score:80,verdict:'ship',critical:[],minor:['Tighten CTA spacing'],fixInstruction:''}; }
  if(prompt.includes('adapting an approved')){ const m=prompt.match(/Re-compose it for (\d+) x (\d+)px/); const W=+m[1],H=+m[2]; const src=JSON.parse(prompt.split(' elements bottom to top):\n')[1].split('\n')[0]); const sx=W/src.width, sy=H/src.height, k=Math.min(sx,sy);
    src.elements.forEach(e=>{e.x=Math.round(e.x*sx); e.y=Math.round(e.y*sy); if(e.w) e.w=Math.round(e.w*(e.type==='logo'?k:sx)); if(e.h) e.h=Math.round(e.h*sy); if(e.size) e.size=Math.round(e.size*k); if(e.width) e.width=Math.round(e.width*sx);});
    return {summary:'Re-laid out for LinkedIn.',background:src.background,elements:src.elements}; }
  if(prompt.includes('\nINSTRUCTION: ')){
    const cur=JSON.parse(prompt.split('CURRENT DESIGN (elements bottom to top):\n')[1].split('\n\nINSTRUCTION: ')[0]);
    const inst=prompt.split('\nINSTRUCTION: ')[1].split('\n\nREVISION RULES')[0];
    const fixAsset=(inst.match(/Use the product photo asset "([^"]+)"/)||[])[1];
    if(fixAsset) cur.elements.unshift({id:'fixphoto',type:'image',asset:fixAsset,x:540,y:0,w:540,h:cur.height,fit:'cover'});
    cur.elements.forEach(e=>{ if(inst.includes('headline bigger')&&e.role==='headline') e.size=Math.round(e.size*1.3);
      if(inst.includes('top-right')&&e.type==='logo'){e.x=cur.width-70-e.w; e.y=70;}
      if(e.locked){ e.x+=300; } });
    return {summary:'Changed: '+inst.slice(0,40), background:cur.background, elements:cur.elements, imagePrompt:''};
  }
  const m=prompt.match(/canvas (\d+) x (\d+)px/); const W=+m[1],H=+m[2];
  const c=prompt.split('LAYOUT CONCEPT FOR THIS VARIATION: ')[1].split('\n')[0];
  const A=(prompt.match(/id "([^"]+)": the PRODUCT PHOTO/)||[])[1];
  const exact=prompt.includes('COPY MODE: EXACT');
  if(c==='Full-bleed photo') return {artDirection:ART,conceptName:'Hero',rationale:'Photo leads.',background:'#111111',elements:[
    {id:'photo',type:'image',asset:A,x:0,y:0,w:W,h:H,fit:'cover',focus:{x:0.3,y:0.5},zoom:1},
    {id:'h',type:'text',role:'headline',text:exact?'WRONG':LONG,font:'Montserrat',weight:800,size:90,lineHeight:1,letterSpacing:-1,color:'#ffffff',align:'left',x:70,y:Math.round(H*0.4),width:W-140},
    {id:'cbg',type:'shape',shape:'rect',role:'cta-button',x:70,y:H-170,w:320,h:80,fill:'#ff5a36',radius:40},
    {id:'cta',type:'text',role:'cta',text:'Book a tour',font:'Montserrat',weight:700,size:30,color:'#ffffff',align:'center',x:70,y:H-150,width:320},
    {id:'logo',type:'logo',logo:'primary',x:70,y:70,w:200}],imagePrompt:''};
  if(c==='Split layout') return {artDirection:ART,conceptName:'Split',rationale:'Split.',background:'#0a7cff',elements:[
    {id:'h',type:'text',role:'headline',text:'Work, your way',font:'Montserrat',weight:700,size:40,color:'#ffffff',align:'left',x:70,y:Math.round(H*0.5),width:600},
    {id:'s',type:'text',role:'subheadline',text:'Flexible desks from\nday one, every day',font:'AcmeSerif',weight:400,size:64,color:'#ffffff',align:'left',x:70,y:Math.round(H*0.5)+10,width:700},
    {id:'photo',type:'image',asset:A,x:0,y:Math.round(H*0.42),w:W,h:Math.round(H*0.58),fit:'cover'}],imagePrompt:''};
  if(c==='Editorial') return {artDirection:ART,conceptName:'Editorial',rationale:'Editorial.',background:'#ffffff',elements:[
    {id:'ph',type:'photo-placeholder',x:540,y:0,w:540,h:H},
    ...[1,2,3,4,5].map(i=>({id:'c'+i,type:'shape',shape:'ellipse',x:i*60,y:i*40,w:80,h:80,fill:'#ff5a36'})),
    {id:'k',type:'text',role:'kicker',text:'New centre',font:'AcmeSerif',weight:600,size:26,caps:true,letterSpacing:5,color:'#111111',align:'left',x:70,y:200,width:400},
    {id:'h',type:'text',role:'headline',text:'Pneumonoultramicroscopicsilicovolcanoconiosis spaces',font:'Montserrat',weight:800,size:120,lineHeight:1,color:'#111111',align:'left',x:70,y:260,width:300},
    {id:'b',type:'text',role:'body',text:'Line one\nLine two\nLine three',font:'AcmeSerif',weight:400,size:30,color:'#111111',align:'left',x:70,y:Math.round(H*0.75),width:400},
    {id:'logo',type:'logo',logo:'primary',x:70,y:70,w:180}],imagePrompt:'Bright office, 4:5.'};
  if(c.startsWith('Photo-ready')) return {artDirection:ART,conceptName:'Photo-ready hero',rationale:'Waiting for a photo.',background:'#111111',elements:[
    {id:'ph',type:'photo-placeholder',x:0,y:0,w:W,h:H},
    {id:'h',type:'text',role:'headline',text:'Hear every detail',font:'Poppins',weight:700,size:90,color:'#ffffff',align:'left',x:70,y:Math.round(H*0.6),width:W-140}],imagePrompt:'Studio product photo of matte black over-ear headphones on a soft grey background, 1:1, empty space bottom-left for a headline.'};
  /* Type-led: ignores the selected photo -> triggers AI repair */
  return {artDirection:ART,conceptName:'Type-led',rationale:'Type.',background:'#ffd23f',elements:[
    {id:'h',type:'text',role:'headline',text:'Your office, ready today',font:'Montserrat',weight:800,size:110,lineHeight:1,color:'#111111',align:'left',x:70,y:300,width:420},
    {id:'logo',type:'logo',logo:'primary',x:70,y:70,w:180}],imagePrompt:''};
}
