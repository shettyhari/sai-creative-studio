/* Small server-rendered pages: sign in, first-time setup, account, admin. No user data is
   inserted into HTML here; pages fetch JSON and write it with textContent. */

const CSS = `
:root{--bg:#f6f5f2;--card:#fff;--ink:#16161a;--muted:#6b6b76;--line:#e4e2dc;--acc:#ff5a36;--acc2:#e2441f;--ok:#0f8a5f;--bad:#c62828}
*{box-sizing:border-box}body{margin:0;font:15px/1.5 Inter,system-ui,-apple-system,Segoe UI,sans-serif;background:var(--bg);color:var(--ink)}
.wrap{max-width:420px;margin:9vh auto;padding:0 20px}.wide{max-width:980px;margin:32px auto;padding:0 20px}
.brand{display:flex;align-items:center;gap:10px;font-weight:700;font-size:18px;margin-bottom:22px}.logo{width:30px;height:30px;border-radius:9px;background:var(--acc);display:grid;place-items:center;color:#fff;font-weight:800}
.card{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:26px;box-shadow:0 1px 2px rgba(0,0,0,.03);margin-bottom:18px}
h1{font-size:22px;margin:0 0 6px}h2{font-size:17px;margin:0 0 14px}p{margin:0 0 14px}.muted{color:var(--muted)}small{color:var(--muted)}
label{display:block;font-weight:600;font-size:13px;margin:14px 0 6px}input,select{width:100%;padding:10px 12px;border:1px solid var(--line);border-radius:10px;font:inherit;background:#fff}
input:focus,select:focus{outline:2px solid var(--acc);outline-offset:-1px;border-color:transparent}
button{font:inherit;font-weight:600;border:0;border-radius:10px;padding:10px 16px;background:var(--acc);color:#fff;cursor:pointer}button:hover{background:var(--acc2)}
button.ghost{background:#fff;color:var(--ink);border:1px solid var(--line)}button.ghost:hover{background:#f1efe9}button:disabled{opacity:.55;cursor:default}
.full{width:100%;margin-top:20px}.err{color:var(--bad);font-size:14px;margin-top:12px;min-height:1px}.okm{color:var(--ok);font-size:14px;margin-top:12px}
table{width:100%;border-collapse:collapse;font-size:14px}th,td{text-align:left;padding:9px 8px;border-bottom:1px solid var(--line);vertical-align:middle}th{font-size:12px;color:var(--muted);font-weight:600;text-transform:uppercase;letter-spacing:.04em}
.row{display:flex;gap:12px;flex-wrap:wrap}.row>*{flex:1;min-width:180px}.pill{display:inline-block;padding:2px 9px;border-radius:99px;font-size:12px;font-weight:600;background:#eee}.pill.ok{background:#e3f5ec;color:var(--ok)}.pill.bad{background:#fdeaea;color:var(--bad)}
.top{display:flex;justify-content:space-between;align-items:center;margin-bottom:20px}.top a{color:var(--ink)}code{background:#f1efe9;padding:2px 6px;border-radius:6px}
.secret{white-space:pre-wrap;font-family:ui-monospace,Menlo,monospace;background:#fff8e6;border:1px dashed #e6b300;padding:10px;border-radius:10px;margin-top:10px;word-break:break-all}
.actions button{padding:6px 10px;font-size:13px;margin-right:6px}.keyrow{display:grid;grid-template-columns:170px 1fr auto auto;gap:10px;align-items:center;margin:8px 0}
.modes{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:12px}.modes button{text-align:left;background:#fff;color:var(--ink);border:2px solid var(--line);padding:14px 16px}.modes button:hover{background:#faf9f6}.modes button[aria-checked=true]{border-color:var(--acc);background:#fff6f3}.modes span{display:block;font-weight:400;font-size:13.5px;color:var(--muted);margin-top:3px}.bar{height:10px;border-radius:99px;background:#eceae4;overflow:hidden;margin:6px 0}.bar i{display:block;height:100%;background:var(--ok)}.bar i.hi{background:var(--bad)}.warnbox{background:#fff8e6;border:1px solid #ecd38a;border-radius:12px;padding:12px 14px;margin:14px 0;font-size:14px}
.utop{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:14px}.scroll{overflow-x:auto}.scroll td,.scroll th{white-space:nowrap}.scroll td:first-child{white-space:normal;min-width:200px}.scroll td.num,.scroll th.num{text-align:right;font-variant-numeric:tabular-nums}
.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:10px;margin-bottom:12px}.tile{border:1px solid var(--line);border-radius:12px;padding:12px}.tile b{display:block;font-size:21px;font-variant-numeric:tabular-nums}.tile>span{font-size:12.5px;color:var(--muted)}
.prob{border:1px solid #f0b8b8;background:#fdeaea;border-radius:12px;padding:14px;margin-bottom:14px}.prob b{color:var(--bad)}.prob p{margin:6px 0 0}.utabs{display:flex;gap:6px;flex-wrap:wrap;margin:14px 0 8px}.utabs button{background:#fff;color:var(--ink);border:1px solid var(--line);padding:7px 13px}.utabs button[aria-selected=true]{background:var(--ink);color:#fff}
.nr{color:var(--muted);font-size:13px}#uprices input{width:92px;padding:6px 8px}.scroll td.why{white-space:normal;min-width:230px;overflow-wrap:anywhere}#utable{max-height:620px;overflow-y:auto}#utable th{position:sticky;top:0;background:#fff}#ucard details{margin-top:18px}details>summary{cursor:pointer}
img.test{max-width:220px;border-radius:10px;margin-top:10px;display:block}
`;
const SCRIPT_API = `
async function api(method,url,body){const r=await fetch(url,{method,headers:{'content-type':'application/json','x-studio':'1'},body:body===undefined?undefined:JSON.stringify(body)});let j={};try{j=await r.json()}catch(_){}if(!r.ok){const e=new Error(j.message||('Error '+r.status));e.code=j.code;throw e}return j}
const $=(s)=>document.querySelector(s);function el(t,a={},...kids){const e=document.createElement(t);for(const[k,v]of Object.entries(a)){if(k==='on')for(const[ev,fn]of Object.entries(v))e.addEventListener(ev,fn);else if(k==='text')e.textContent=v;else e.setAttribute(k,v)}for(const k of kids)if(k!=null)e.append(k);return e}
`;
const shell = (title, body, script = "", wide = false) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} · EBG AI Creative Studio</title><style>${CSS}</style></head><body><div class="${wide ? "wide" : "wrap"}">${body}</div><script>${SCRIPT_API}${script}</script></body></html>`;
const brand = `<div class="brand"><div class="logo">E</div>EBG AI Creative Studio</div>`;

export const login = () => shell("Sign in", `${brand}<div class="card"><h1>Sign in</h1><p class="muted">Use the account your studio admin created for you.</p>
<form id="f"><label for="e">Work email</label><input id="e" type="email" autocomplete="username" required autofocus>
<label for="p">Password</label><input id="p" type="password" autocomplete="current-password" required>
<button class="full" id="b">Sign in</button><div class="err" id="m" role="alert"></div></form></div>
<p class="muted" style="font-size:13px">Forgotten your password? Ask a studio admin to reset it.</p>`,
`$('#f').addEventListener('submit',async(ev)=>{ev.preventDefault();$('#b').disabled=true;$('#m').textContent='';
try{const r=await api('POST','/api/auth/login',{email:$('#e').value,password:$('#p').value});const n=new URLSearchParams(location.search).get('next');location.href=r.mustChange?'/account?first=1':(n&&n.startsWith('/')&&!n.startsWith('//')?n:'/')}
catch(e){$('#m').textContent=e.message;$('#b').disabled=false}})`);

export const setup = () => shell("Set up", `${brand}<div class="card"><h1>Set up the studio</h1><p class="muted">Create the first admin account. You'll add colleagues from the Admin page afterwards.</p>
<form id="f"><label for="c">Setup code</label><input id="c" required autocomplete="off" placeholder="Shown in the server window"><small>It's printed where the server was started, and saved in <code>data/setup-code.txt</code>.</small>
<label for="n">Your name</label><input id="n" required autocomplete="name">
<label for="e">Work email</label><input id="e" type="email" required autocomplete="username">
<label for="p">Password (at least 10 characters)</label><input id="p" type="password" required minlength="10" autocomplete="new-password">
<button class="full" id="b">Create admin account</button><div class="err" id="m" role="alert"></div></form></div>`,
`$('#f').addEventListener('submit',async(ev)=>{ev.preventDefault();$('#b').disabled=true;$('#m').textContent='';
try{await api('POST','/api/auth/setup',{code:$('#c').value,name:$('#n').value,email:$('#e').value,password:$('#p').value});location.href='/admin?welcome=1'}
catch(e){$('#m').textContent=e.message;$('#b').disabled=false}})`);

export const account = (u) => shell("Your account", `${brand}<div class="card"><h1>Your password</h1><p class="muted" id="intro">Change the password for your studio account.</p>
<form id="f"><label for="c">Current password</label><input id="c" type="password" required autocomplete="current-password">
<label for="n">New password (at least 10 characters)</label><input id="n" type="password" required minlength="10" autocomplete="new-password">
<button class="full" id="b">Save new password</button><div class="err" id="m" role="alert"></div></form></div><p><a href="/">← Back to the studio</a></p>`,
`if(new URLSearchParams(location.search).get('first'))$('#intro').textContent='Welcome! You signed in with a temporary password. Choose your own to continue — the temporary one is your "current password".';
$('#f').addEventListener('submit',async(ev)=>{ev.preventDefault();$('#b').disabled=true;$('#m').textContent='';
try{await api('POST','/api/auth/password',{current:$('#c').value,next:$('#n').value});location.href='/'}catch(e){$('#m').textContent=e.message;$('#b').disabled=false}})`);

export const message = (title, bodyHtml) => shell(title, `${brand}<div class="card"><h1>${title}</h1><p>${bodyHtml}</p></div><p><a href="/">← Back to the studio</a></p>`);

export const admin = (u) => shell("Admin", `
<div class="top">${brand.replace('class="brand"', 'class="brand" style="margin:0"')}<div><a href="/">← Back to the studio</a></div></div>
<div class="card" id="welcome" hidden><h2>Welcome — two things to do</h2><p>1. Add the company AI keys under <b>AI settings</b> (the studio can't generate anything until then).<br>2. Add your colleagues under <b>People</b>.</p></div>
<div class="card" id="fcard"><h2>Which AI should the studio use?</h2>
<div class="modes" role="radiogroup" aria-label="AI provider"><button type="button" role="radio" id="mstd" aria-checked="false"><b>OpenAI</b><span>Uses your OpenAI credit. Your saved settings and key.</span></button><button type="button" role="radio" id="mfree" aria-checked="false"><b>Free AI (Cloudflare)</b><span>No cost. Limited each day. For drafts and testing.</span></button></div>
<div id="fmode"></div><div id="fmeter"></div>
<div class="warnbox"><b>Free AI is for drafts until the image licence is confirmed.</b> Before you publish an advert made with it, get written confirmation that advertising use is allowed.</div>
<details id="fsetup"><summary>Cloudflare connection</summary><p class="muted" style="margin-top:10px">Use a Cloudflare account on the <b>Free plan</b>, made only for this studio. The token is stored encrypted and is never sent to anyone's browser.</p>
<div class="row"><div><label for="facc">Account ID</label><input id="facc" autocomplete="off" spellcheck="false"></div><div><label for="ftok">API token</label><input id="ftok" type="password" autocomplete="off"></div></div>
<p style="margin-top:14px"><button type="button" id="fsave">Save connection</button> <button type="button" class="ghost" id="ftt">Test free brain</button> <button type="button" class="ghost" id="fti">Test free image</button></p></details><div id="fmsg"></div></div>
<div class="card"><h2>AI settings <small>(OpenAI and other paid providers)</small></h2>
<p class="muted">The studio calls AI providers from this server with the company's API keys. Keys are stored encrypted and never sent to anyone's browser.</p>
<div id="aistatus"></div>
<div class="row"><div><label for="tp">Creative brain (planning, layouts, review)</label><select id="tp"></select></div><div><label for="tm">Model <small>(blank = default)</small></label><input id="tm"></div><div><label for="tq">Quick model <small>(blank = default)</small></label><input id="tq"></div></div>
<div class="row"><div><label for="ip">Image generation</label><select id="ip"></select></div><div><label for="im">Image model <small>(blank = default)</small></label><input id="im"></div><div><label for="iq">Image quality</label><select id="iq"><option value="low">Low (cheapest)</option><option value="medium">Medium</option><option value="high">High (best, costs most)</option></select></div></div>
<div class="row"><div><label for="li">Images per person per day</label><input id="li" type="number" min="0"></div><div><label for="lt">AI requests per person per day</label><input id="lt" type="number" min="0"></div><div></div></div>
<p style="margin-top:16px"><button id="savecfg">Save AI settings</button> <button class="ghost" id="testt">Test creative brain</button> <button class="ghost" id="testi">Test image generation</button> <button class="ghost" id="findm" title="Google Gemini: list the models your key can use and pick working ones with small real test calls">Find available models</button></p>
<div id="cfgmsg"></div>
<h2 style="margin-top:26px">Company API keys</h2><div id="keys"></div>
<details style="margin-top:22px"><summary class="muted">Older usage view (counts requests only)</summary>
<h2 style="margin-top:18px">Usage in the last 30 days</h2><div id="usage"></div>
<h2 style="margin-top:26px">Usage by person and estimated spend</h2>
<p class="muted">AI providers don't show the remaining credit balance to an API key, so the studio counts every successful request. Enter your provider's prices to see an estimate, and check the exact balance in the provider's billing dashboard (OpenAI: platform.openai.com → Usage).</p>
<div class="row"><div><label for="ci">Price per generated image</label><input id="ci" type="number" min="0" step="0.001"></div><div><label for="ct">Price per AI text request <small>(average)</small></label><input id="ct" type="number" min="0" step="0.0001"></div><div style="max-width:120px"><label for="cc">Currency</label><input id="cc" maxlength="3"></div><div><label for="cb">Monthly budget <small>(0 = none)</small></label><input id="cb" type="number" min="0"></div></div>
<p><button class="ghost" id="savecost" type="button">Save prices</button> <span id="queue" class="muted"></span></p>
<div id="byperson"></div></details></div>
<div class="card" id="ucard"><div class="utop"><h2 style="margin:0">AI usage and cost</h2><select id="uper" aria-label="Period" style="width:auto"><option value="today">Today</option><option value="month" selected>This month</option><option value="30">Last 30 days</option><option value="all">All time</option></select></div>
<div id="uprob"></div><div id="utot" class="tiles"></div><div id="unote"></div>
<div class="utabs" role="tablist" id="utabs"></div><div id="utable" class="scroll"></div>
<details><summary>Prices used to work out cost</summary><p class="muted" style="margin-top:10px">US dollars per 1 million tokens. A new price applies to calls made after you save it. Earlier costs stay as they were.</p><div id="uprices" class="scroll"></div></details></div>
<div class="card"><h2>People</h2>
<form id="add" class="row" style="align-items:end"><div><label for="an">Name</label><input id="an" required></div><div><label for="ae">Work email</label><input id="ae" type="email" required></div><div style="max-width:150px"><label for="ar">Role</label><select id="ar"><option value="member">Member</option><option value="admin">Admin</option></select></div><div style="max-width:120px"><button>Add</button></div></form>
<div id="addmsg"></div><div id="users" style="margin-top:16px"></div></div>
<div class="card"><h2>Backup & activity</h2><p class="muted">The server automatically saves a complete copy of the database every day (brand kits, assets, fonts, history, accounts, settings) and keeps the most recent ones. You can also download a copy to store elsewhere. To restore, see DEPLOYMENT.md.</p><p><a href="/api/admin/backup"><button class="ghost" type="button">Download backup</button></a> <button class="ghost" type="button" id="backupnow">Back up now</button></p><div id="backups"></div><div id="audit"></div></div>`,
`
if(new URLSearchParams(location.search).get('welcome'))$('#welcome').hidden=false;
let view=null;const fmt=(t)=>t?new Date(t).toLocaleString():'—';
function msg(target,text,ok){target.replaceChildren(el('div',{class:ok?'okm':'err',text}))}
async function loadAI(){view=await api('GET','/api/admin/ai');const c=view.config;
 const fill=(s,list,v)=>{s.replaceChildren(el('option',{value:'',text:'— not set —'}),...list.map(p=>el('option',{value:p.id,text:p.name})));s.value=v||''};
 fill($('#tp'),view.providers.text,c.text.provider);fill($('#ip'),view.providers.image,c.image.provider);
 $('#tm').value=c.text.model||'';$('#tq').value=c.text.quickModel||'';$('#im').value=c.image.model||'';$('#iq').value=c.image.quality||'medium';$('#li').value=c.limits.imagesPerUserPerDay;$('#lt').value=c.limits.textPerUserPerDay;
 const ph=(sel,list,f)=>{const p=list.find(x=>x.id===sel.value);return p?p[f]:''};$('#tm').placeholder=ph($('#tp'),view.providers.text,'defaultModel');$('#tq').placeholder=ph($('#tp'),view.providers.text,'defaultQuickModel');$('#im').placeholder=ph($('#ip'),view.providers.image,'defaultModel');
 const st=view.status;const imgWarn=(c.image.provider==='gemini'&&c.image.model&&!/image|imagen/i.test(c.image.model))?[el('p',{class:'err',text:'"'+c.image.model+'" is a text model and cannot create images. Click "Find available models" to choose an image model.'})]:[];
 $('#aistatus').replaceChildren(...imgWarn,el('p',{},el('span',{class:'pill '+(st.text.ready?'ok':'bad'),text:st.text.ready?'Creative brain ready':'Creative brain not ready'}),' ',el('span',{class:'pill '+(st.image.ready?'ok':'bad'),text:st.image.ready?'Image generation ready':'Image generation not ready'})),...[st.text,st.image].filter(x=>!x.ready).map(x=>el('p',{class:'muted',text:x.reason})));
 const names={anthropic:'Anthropic (Claude)',openai:'OpenAI',gemini:'Google Gemini'};
 $('#keys').replaceChildren(...Object.entries(view.keys).map(([id,k])=>{const inp=el('input',{type:'password',placeholder:k.set?('Saved ('+k.hint+(k.source==='environment'?', from server environment':'')+') — paste to replace'):'Paste API key',autocomplete:'off'});
  return el('div',{class:'keyrow'},el('b',{text:names[id]||id}),inp,el('button',{type:'button',on:{click:async()=>{try{await api('PUT','/api/admin/ai/key/'+id,{key:inp.value});inp.value='';await loadAI();msg($('#cfgmsg'),'Key saved.',true)}catch(e){msg($('#cfgmsg'),e.message)}}}},'Save'),
   k.source==='admin'?el('button',{type:'button',class:'ghost',on:{click:async()=>{if(!confirm('Remove the saved '+(names[id]||id)+' key?'))return;await api('PUT','/api/admin/ai/key/'+id,{key:''});await loadAI()}}},'Remove'):el('span'))}));
 const u=view.usage30d;$('#usage').replaceChildren(u.length?el('table',{},el('tr',{},...['Kind','Provider','Model','Succeeded','Failed'].map(h=>el('th',{text:h}))),...u.map(r=>el('tr',{},...[r.kind==='image'?'Images':'Text',r.provider||'',r.model||'',r.ok,r.failed].map(v=>el('td',{text:String(v)}))))):el('p',{class:'muted',text:'No AI calls yet.'}));}
$('#tp').addEventListener('change',()=>{$('#tm').value='';$('#tq').value='';});$('#ip').addEventListener('change',()=>{$('#im').value=''});
$('#savecfg').addEventListener('click',async()=>{try{await api('PUT','/api/admin/ai',{text:{provider:$('#tp').value,model:$('#tm').value,quickModel:$('#tq').value},image:{provider:$('#ip').value,model:$('#im').value,quality:$('#iq').value},limits:{imagesPerUserPerDay:$('#li').value,textPerUserPerDay:$('#lt').value}});await loadAI();msg($('#cfgmsg'),'Saved.',true)}catch(e){msg($('#cfgmsg'),e.message)}});
async function test(kind,btn){btn.disabled=true;msg($('#cfgmsg'),kind==='image'?'Generating a test image — this can take up to a minute…':'Testing…',true);
 try{const r=await api('POST','/api/admin/ai/test',{kind});const box=el('div',{class:'okm',text:(r.ok?'Working: ':'Answered, but unexpectedly: ')+r.provider+' · '+r.model});if(r.image)box.append(el('img',{class:'test',src:r.image,alt:'Test image'}));$('#cfgmsg').replaceChildren(box)}catch(e){msg($('#cfgmsg'),'Not working: '+e.message)}btn.disabled=false;loadAI();loadDetails()}
$('#testt').addEventListener('click',e=>test('text',e.target));
$('#findm').addEventListener('click',async(e)=>{const btn=e.target;btn.disabled=true;msg($('#cfgmsg'),'Asking Google which models this key can use, then testing the best ones with small real requests. This can take a minute or two…',true);
 try{const r=await api('POST','/api/admin/ai/auto',{provider:'gemini'});const c=r.chosen;
  const box=el('div',{class:'okm'},el('div',{text:'Google lists '+r.listed+' models for this key.'}),
   el('div',{text:'Creative brain: '+(c.brain||'none worked')+(c.quick&&c.quick!==c.brain?'  ·  quick: '+c.quick:'')}),
   el('div',{text:'Image generation: '+(c.image||'none worked')}));
  if(!c.brain||!c.image)box.className='err';
  box.append(el('details',{},el('summary',{text:'What was tried ('+r.tried.length+')'}),el('table',{},...r.tried.map(t=>el('tr',{},el('td',{text:t.kind}),el('td',{text:t.model}),el('td',{text:t.ok?'worked':'failed'}),el('td',{text:t.error||''}))))));
  box.append(el('details',{},el('summary',{text:'All candidate models'}),el('p',{class:'muted',text:'Text: '+r.available.brain.join(', ')}),el('p',{class:'muted',text:'Image: '+(r.available.image.join(', ')||'none listed')})));
  if(r.imageSample)box.append(el('img',{class:'test',src:r.imageSample,alt:'Test image'}));
  $('#cfgmsg').replaceChildren(box);await loadAI()}
 catch(err){msg($('#cfgmsg'),'Could not find models: '+err.message)}btn.disabled=false});$('#testi').addEventListener('click',e=>test('image',e.target));
async function loadUsers(){const r=await api('GET','/api/admin/users');if(r.allowedDomains.length)$('#ae').placeholder='name@'+r.allowedDomains[0];
 $('#users').replaceChildren(el('table',{},el('tr',{},...['Name','Email','Role','Status','Last sign-in',''].map(h=>el('th',{text:h}))),...r.users.map(u=>el('tr',{},el('td',{text:u.name}),el('td',{text:u.email}),el('td',{text:u.role}),el('td',{},el('span',{class:'pill '+(u.disabled?'bad':'ok'),text:u.disabled?'Disabled':(u.must_change?'Invited':'Active')})),el('td',{text:fmt(u.last_login)}),
  el('td',{class:'actions'},el('button',{class:'ghost',type:'button',on:{click:()=>change(u.id,{role:u.role==='admin'?'member':'admin'})}},u.role==='admin'?'Make member':'Make admin'),el('button',{class:'ghost',type:'button',on:{click:()=>change(u.id,{disabled:!u.disabled})}},u.disabled?'Enable':'Disable'),el('button',{class:'ghost',type:'button',on:{click:()=>{if(confirm('Reset '+u.name+"'s password?"))change(u.id,{resetPassword:true},u)}}},'Reset password'))))))}
async function change(id,body,u){try{const r=await api('PATCH','/api/admin/users/'+id,body);if(r.tempPassword)showTemp(u.name,u.email,r.tempPassword);await loadUsers()}catch(e){msg($('#addmsg'),e.message)}}
function showTemp(name,email,pw){$('#addmsg').replaceChildren(el('div',{class:'okm',text:'Send '+name+' these sign-in details privately. They will choose their own password when they first sign in. This password is shown only once.'}),el('div',{class:'secret',text:'Studio: '+location.origin+'\\nEmail: '+email+'\\nTemporary password: '+pw}))}
$('#add').addEventListener('submit',async(ev)=>{ev.preventDefault();try{const name=$('#an').value,email=$('#ae').value;const r=await api('POST','/api/admin/users',{name,email,role:$('#ar').value});showTemp(name,email,r.tempPassword);$('#add').reset();await loadUsers()}catch(e){msg($('#addmsg'),e.message)}});
async function loadAudit(){const r=await api('GET','/api/admin/audit');$('#audit').replaceChildren(el('details',{},el('summary',{text:'Recent activity ('+r.items.length+')'}),el('table',{},...r.items.map(a=>el('tr',{},el('td',{text:fmt(a.ts)}),el('td',{text:a.email||''}),el('td',{text:a.action}),el('td',{text:a.target||''}))))))}
async function loadUsage(){try{const u=await api('GET','/api/admin/usage');const c=u.costs;$('#ci').value=c.image||'';$('#ct').value=c.text||'';$('#cc').value=c.currency||'USD';$('#cb').value=c.monthlyBudget||'';
 const q=u.queue;$('#queue').textContent='Right now: '+q.image.active+' image and '+q.text.active+' text requests running, '+(q.image.waiting+q.text.waiting)+' waiting.';
 const money=(v)=>(c.image||c.text)?(c.currency+' '+Number(v).toFixed(2)):'—';
 const over=c.monthlyBudget&&u.total.estMonth>c.monthlyBudget;
 $('#byperson').replaceChildren(el('table',{},el('tr',{},...['Person','Images today','Text today','Images this month','Text this month','Failed this month','Est. spend this month'].map(h=>el('th',{text:h}))),
  ...u.people.map(r=>el('tr',{},...[r.name+' ('+r.email+')',r.imgToday||0,r.txtToday||0,r.imgMonth||0,r.txtMonth||0,r.failedMonth||0,money(r.estMonth)].map(v=>el('td',{text:String(v)})))),
  el('tr',{},...['Total',u.total.imgToday,u.total.txtToday,u.total.imgMonth,u.total.txtMonth,'',money(u.total.estMonth)+(c.monthlyBudget?(' of '+c.currency+' '+c.monthlyBudget+' budget'):'')].map(v=>el('td',{text:String(v),style:'font-weight:600'})))),
  over?el('div',{class:'err',text:'Estimated spend this month is over the budget. Consider lowering the daily limits or image quality.'}):el('span'));}catch(e){$('#byperson').replaceChildren(el('div',{class:'err',text:e.message}))}}
let fv=null;
async function loadFree(){try{fv=await api('GET','/api/admin/free');drawFree()}catch(e){msg($('#fmode'),e.message)}}
function drawFree(){const a=fv.allowance,on=fv.mode==='free',pc=Math.min(100,Math.round(a.used/a.allowance*100));$('#mstd').setAttribute('aria-checked',String(!on));$('#mfree').setAttribute('aria-checked',String(on));
 $('#fmode').replaceChildren(el('p',{class:'muted',style:'margin:12px 0 0',text:on?'Free AI is on for everyone, in the main studio and the Lab. OpenAI is not used at all.':'OpenAI is on for everyone, in the main studio and the Lab. Free AI is not used.'}));
 $('#fmeter').replaceChildren(fv.connected?el('div',{style:'margin-top:12px'},el('div',{text:'Free allowance used today: '+num(a.used)+' of '+num(a.allowance)+' units'}),el('div',{class:'bar',role:'img','aria-label':pc+'% used'},el('i',{class:a.left<250?'hi':'',style:'width:'+pc+'%'})),el('div',{class:'muted',style:'font-size:13.5px',text:a.left<250?(a.stoppedByCloudflare?'Cloudflare says the allowance for today is used up. ':'Stopped for today. ')+'Starts again '+fmt(a.resetsAt)+'.':'The studio stops at '+num(a.limit)+' to stay inside the free limit. Starts again '+fmt(a.resetsAt)+'.'})):'');
 $('#facc').placeholder=fv.connected?'Saved ('+fv.accountHint+')':'32 letters and numbers';$('#ftok').placeholder=fv.connected?'Saved ('+fv.tokenHint+')':'Paste the token';if(!fv.connected)$('#fsetup').open=true}
async function pickMode(m){if(!fv||fv.mode===m)return;if(!confirm(m==='free'?'Use Free AI for everyone? OpenAI will not be used until you switch back.':'Use OpenAI for everyone? This can use your OpenAI credit.'))return;try{fv=await api('PUT','/api/admin/free/mode',{mode:m});drawFree();msg($('#fmsg'),'Saved. Anyone with the studio open should reload the page.',true);loadAI();loadDetails()}catch(e){msg($('#fmsg'),e.message)}}
$('#mstd').addEventListener('click',()=>pickMode('standard'));$('#mfree').addEventListener('click',()=>pickMode('free'));
$('#fsave').addEventListener('click',async()=>{try{if(!$('#facc').value.trim()||!$('#ftok').value.trim())throw new Error('Enter both the account ID and the token.');fv=await api('PUT','/api/admin/free',{account:$('#facc').value,token:$('#ftok').value});$('#facc').value='';$('#ftok').value='';drawFree();msg($('#fmsg'),'Connection saved. Now click "Test free brain".',true)}catch(e){msg($('#fmsg'),e.message)}});
async function testFree(kind,b){b.disabled=true;msg($('#fmsg'),'Testing…',true);try{const r=await api('POST','/api/admin/free/test',{kind});const x=el('div',{class:r.ok?'okm':'err',text:(r.ok?'Working: ':'It answered, but not as expected: ')+r.model});if(r.image)x.append(el('img',{class:'test',src:r.image,alt:'Test image'}));$('#fmsg').replaceChildren(x)}catch(e){msg($('#fmsg'),'Not working: '+e.message)}b.disabled=false;loadFree();loadDetails()}
$('#ftt').addEventListener('click',e=>testFree('text',e.target));$('#fti').addEventListener('click',e=>testFree('image',e.target));
let ud=null,utab='creative';const num=(v)=>Number(v||0).toLocaleString(),usd=(v)=>'$'+(v>0&&v<0.01?Number(v).toFixed(4):Number(v||0).toFixed(2)),dur=(s)=>s<90?Math.round(s)+' s':(s/60).toFixed(1)+' min';
const nr=()=>el('span',{class:'nr',text:'not recorded'});
const dash=()=>el('span',{class:'nr',title:'Not recorded',text:'—'});const costCell=(g)=>g.withCost?el('span',{title:g.noCost?(g.noCost+' successful calls have no cost recorded'):'',text:usd(g.cost)+(g.noCost?' +':'')}):g.noCost?nr():usd(0);
const tokCell=(g,k)=>g.withTokens?num(g[k])+(g.noTokens?' +':''):g.noTokens?nr():'0';
function period(){const v=$('#uper').value,d=new Date();d.setHours(0,0,0,0);if(v==='today')return+d;if(v==='month'){d.setDate(1);return+d}if(v==='30')return Date.now()-30*864e5;return 0}
async function loadDetails(){try{ud=await api('GET','/api/admin/usage/details?from='+period());drawDetails()}catch(e){$('#utable').replaceChildren(el('div',{class:'err',text:'Usage could not be loaded: '+e.message}))}}
function drawDetails(){const t=ud.total,p=ud.problem;
 $('#uprob').replaceChildren(p?el('div',{class:'prob',role:'alert'},el('b',{text:'AI connection problem: '+p.title}),el('p',{text:p.advice}),el('p',{class:'muted',text:'Last seen '+fmt(p.ts)+(p.exact?'. Exact message: '+p.message:'. This was recorded before exact errors were kept. The next failed try will show the exact cause.')})):'');
 $('#utot').replaceChildren(...[[costCell(t),'Calculated cost'],[num(t.textCalls),'Text calls'],[num(t.images),'Images'],[tokCell(t,'input'),'Input tokens'],[tokCell(t,'cached'),'Cached tokens'],[tokCell(t,'output'),'Output tokens'],[dur(t.seconds),'AI time'],[t.metered?num(t.retries):nr(),'Retries'],[num(t.failed),'Failed calls']].map(([v,l])=>el('div',{class:'tile'},el('b',{},v),el('span',{text:l}))));
 $('#unote').replaceChildren(el('p',{class:'muted',style:'font-size:13px',text:'Tokens are the numbers the AI provider reports. Cost is those tokens times the list price, so your OpenAI bill is the final figure. Free AI calls cost $0.'+(t.noTokens?' '+num(t.noTokens)+' successful calls in this period have no token numbers, mostly because they were made before recording began. A dash means not recorded. A "+" means the real total is higher.':'')}));
 const tabs=[['creative','By creative'],['brand','By brand'],['employee','By employee'],['model','By model'],['errors','Recent errors']];
 $('#utabs').replaceChildren(...tabs.map(([k,l])=>el('button',{type:'button',role:'tab','aria-selected':String(k===utab),text:l,on:{click:()=>{utab=k;drawDetails()}}})));
 const head=(hs)=>el('tr',{},...hs.map((h,i)=>el('th',{class:i?'num':'',text:h})));
 if(utab==='errors'){$('#utable').replaceChildren(ud.errors.length?el('table',{},el('tr',{},...['When','Problem','Exact message','Model','Person'].map(h=>el('th',{text:h}))),...ud.errors.map(e=>el('tr',{},el('td',{text:fmt(e.ts),style:'min-width:140px'}),el('td',{class:'why'},el('b',{text:e.title}),el('div',{class:'muted',text:e.advice})),el('td',{class:'why',text:[e.message,e.providerCode?'code '+e.providerCode:'',e.httpStatus?'HTTP '+e.httpStatus:'',e.requestId?'request '+e.requestId:''].filter(Boolean).join(' · ')}),el('td',{text:e.model||'',style:'white-space:normal;overflow-wrap:anywhere;min-width:110px'}),el('td',{text:e.person,style:'white-space:normal'})))):el('p',{class:'muted',text:'No errors in this period.'}));}
 else{const rows=ud[utab],name=(g)=>utab==='creative'&&g.at?el('td',{},el('b',{text:g.label}),el('div',{class:'muted',text:[g.brand,g.person,fmt(g.at)].filter(Boolean).join(' · ')})):el('td',{},el('b',{text:g.label}),g.email?el('div',{class:'muted',text:g.email}):null);
  $('#utable').replaceChildren(rows.length?el('table',{},head([{creative:'Creative',brand:'Brand',employee:'Employee',model:'Model'}[utab],'Cost','Text','Images','Tokens in','Cached','Tokens out','Time','Retries','Failed']),...rows.map(g=>el('tr',{},name(g),...[g.withCost||!g.noCost?costCell(g):dash(),num(g.textCalls),num(g.images),...['input','cached','output'].map(k=>g.withTokens||!g.noTokens?tokCell(g,k):dash()),dur(g.seconds),g.metered?num(g.retries):dash(),num(g.failed)].map(v=>el('td',{class:'num'},v))))):el('p',{class:'muted',text:'No AI calls in this period.'}),
   utab==='creative'&&rows.length?el('p',{class:'muted',style:'font-size:13px;margin-top:10px',text:'Calls are matched to a creative by person and time. If one person makes two creatives at the same moment, a call can land on the wrong one.'}):'');}
 const L={input:'Input',cached:'Cached input',cacheWrite:'Cache write',imageInput:'Image input',output:'Output'},P=ud.prices;
 $('#uprices').replaceChildren(el('table',{},head(['Model',...P.fields.map(f=>L[f])]),...[...P.models].sort((a,b)=>!!b.price-!!a.price||a.model.localeCompare(b.model)).map(m=>el('tr',{'data-model':m.model},el('td',{},el('b',{text:m.model}),el('div',{class:'muted',text:P.custom[m.model]?'Your own price':m.listed?'OpenAI list price, checked '+P.checked:'No price yet, so no cost is shown'})),...P.fields.map(f=>el('td',{class:'num'},el('input',{type:'number',min:'0',step:'any','data-f':f,'aria-label':m.model+' '+L[f],value:m.price&&m.price[f]!==undefined?m.price[f]:''})))))),el('p',{style:'margin-top:12px'},el('button',{type:'button',class:'ghost',text:'Save prices',on:{click:savePrices}})));}
async function savePrices(){const out={...ud.prices.custom};for(const m of ud.prices.models){const tr=[...document.querySelectorAll('#uprices tr')].find(r=>r.dataset.model===m.model),q={};let changed=false;for(const i of tr.querySelectorAll('input')){const f=i.dataset.f,was=m.price&&m.price[f]!==undefined?String(m.price[f]):'';if(i.value!==was)changed=true;if(i.value!=='')q[f]=Number(i.value)}if(changed){if(q.input===undefined||q.output===undefined)delete out[m.model];else out[m.model]=q}}
 try{await api('PUT','/api/admin/prices',{prices:out});await loadDetails()}catch(e){alert(e.message)}}
$('#uper').addEventListener('change',loadDetails);
async function loadBackups(){try{const b=await api('GET','/api/admin/backups');$('#backups').replaceChildren(el('p',{class:'muted',text:b.items.length?('Saved on the server in '+b.dir+' (latest '+b.keep+' daily copies kept):'):'No automatic backup yet — the first one is written a minute after the server starts.'}),...b.items.slice(0,8).map(i=>el('div',{class:'muted',text:i.file+' · '+(i.bytes/1048576).toFixed(1)+' MB · '+fmt(i.at)})))}catch(e){}}
$('#savecost').addEventListener('click',async()=>{try{const c=view.config;await api('PUT','/api/admin/ai',{text:c.text,image:c.image,limits:c.limits,costs:{image:$('#ci').value,text:$('#ct').value,currency:($('#cc').value||'USD').toUpperCase(),monthlyBudget:$('#cb').value}});await loadAI();await loadUsage()}catch(e){$('#byperson').prepend(el('div',{class:'err',text:e.message}))}});
$('#backupnow').addEventListener('click',async()=>{try{await api('POST','/api/admin/backups');await loadBackups()}catch(e){alert(e.message)}});
loadAI();loadUsers();loadAudit();loadUsage();loadDetails();loadFree();loadBackups();`, true);
