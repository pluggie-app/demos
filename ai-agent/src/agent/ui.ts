const STYLE = `
:root{--ink:#14213d;--mut:#5c677d;--line:#e3e8ef;--acc:#0b7a75;--bg:#f6f8fb}
*{box-sizing:border-box}body{margin:0;font:15px/1.5 system-ui,sans-serif;color:var(--ink);background:var(--bg)}
header{background:var(--ink);color:#fff;padding:12px 20px;display:flex;gap:16px;align-items:center}
header b{font-size:17px}header a{color:#9ad9d4;text-decoration:none;margin-left:auto}
main{max-width:860px;margin:0 auto;padding:20px}
button{font:inherit;background:var(--acc);color:#fff;border:0;border-radius:8px;padding:8px 14px;cursor:pointer}
button.ghost{background:#fff;color:var(--ink);border:1px solid var(--line)}button:focus-visible,input:focus-visible,textarea:focus-visible,select:focus-visible{outline:2px solid var(--acc);outline-offset:2px}
input,textarea,select{font:inherit;border:1px solid var(--line);border-radius:8px;padding:8px 10px;width:100%;background:#fff}
.card{background:#fff;border:1px solid var(--line);border-radius:12px;padding:16px;margin-bottom:16px}
.row{display:flex;gap:8px}.row>*{flex:1}.row>button{flex:none}
.log{height:420px;overflow:auto;display:flex;flex-direction:column;gap:10px}
.msg{max-width:80%;padding:9px 12px;border-radius:12px;white-space:pre-wrap}
.customer{align-self:flex-end;background:var(--acc);color:#fff}.bot{background:#eef2f7}.agent{background:#fff4d6;border:1px solid #f1d98a}
.chips{display:flex;gap:6px;flex-wrap:wrap;margin-top:6px}.chip{font-size:12px;background:#fff;border:1px solid var(--line);border-radius:99px;padding:1px 9px;color:var(--mut)}
.muted{color:var(--mut);font-size:13px}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px}
.stat{background:#fff;border:1px solid var(--line);border-radius:12px;padding:14px}.stat b{display:block;font-size:26px}
table{width:100%;border-collapse:collapse}td,th{text-align:left;padding:8px;border-bottom:1px solid var(--line);vertical-align:top}
nav{display:flex;gap:6px;margin-bottom:16px;flex-wrap:wrap}nav button.on{background:var(--ink)}
.err{color:#b00020}
`;

const page = (
  title: string,
  headerLink: string,
  body: string,
  script: string,
): string => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title><style>${STYLE}</style></head>
<body><header><b>Beacon Support</b><span class="muted" style="color:#9aa7bd">${title}</span>${headerLink}</header>
<main>${body}</main><script>${script}</script></body></html>`;

export function chatPage(): string {
  return page(
    "Help",
    '<a href="/admin">Agent console</a>',
    `<div class="card" id="start"><h2 style="margin-top:0">How can we help?</h2>
<p class="muted">Ask about orders, shipping or returns. Try “Where is order BX-1042?”, “Call me back tomorrow at 10:00” or “Open a ticket: my parcel arrived damaged”. Demo customers: ada@example.com, grace@example.com.</p>
<form id="startForm" class="row"><label class="muted" style="flex:none;align-self:center" for="email">Your email</label><input id="email" type="email" required value="ada@example.com"><button>Start chat</button></form></div>
<div class="card" id="chat" hidden><div class="log" id="log" role="log" aria-live="polite"></div>
<form id="msgForm" class="row" style="margin-top:12px"><input id="text" autocomplete="off" required maxlength="2000" aria-label="Your message" placeholder="Type your question"><button>Send</button></form>
<p class="err" id="err" role="alert"></p></div>`,
    `
const $=(i)=>document.getElementById(i);let cid=null,seen=new Set();
function add(m){if(seen.has(m.id))return;seen.add(m.id);const d=document.createElement('div');d.className='msg '+m.role;d.textContent=m.body;
 const chips=[];if(m.tool)chips.push('tool: '+m.tool);for(const s of m.sources||[])chips.push('source: '+s);
 if(chips.length){const c=document.createElement('div');c.className='chips';for(const t of chips){const s=document.createElement('span');s.className='chip';s.textContent=t;c.append(s)}d.append(c)}
 $('log').append(d);$('log').scrollTop=1e9}
async function api(path,opt){const r=await fetch(path,opt);const j=await r.json();if(!r.ok)throw new Error(j.error||r.statusText);return j}
$('startForm').onsubmit=async(e)=>{e.preventDefault();try{const j=await api('/api/conversations',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:$('email').value})});cid=j.id;$('start').hidden=true;$('chat').hidden=false;$('text').focus();setInterval(poll,3000)}catch(x){alert(x.message)}};
$('msgForm').onsubmit=async(e)=>{e.preventDefault();const text=$('text').value;$('text').value='';$('err').textContent='';
 try{await api('/api/conversations/'+cid+'/messages',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({text})});await poll()}catch(x){$('err').textContent=x.message}};
async function poll(){if(!cid)return;try{const j=await api('/api/conversations/'+cid+'/messages');j.messages.forEach(add)}catch(x){$('err').textContent=x.message}}
`,
  );
}

export function adminPage(): string {
  return page(
    "Agent console",
    '<a href="/">Customer chat</a>',
    `<div class="card" id="gate"><form id="keyForm" class="row"><input id="key" type="password" autocomplete="off" aria-label="Admin key" placeholder="Admin key" required><button>Open console</button></form><p class="err" id="gateErr" role="alert"></p></div>
<div id="app" hidden><nav id="tabs"></nav><div id="view"></div></div>`,
    `
const $=(i)=>document.getElementById(i);let KEY=sessionStorage.getItem('beacon-key')||'';
async function api(path,opt={}){const r=await fetch(path,{...opt,headers:{'x-admin-key':KEY,'content-type':'application/json'}});const j=await r.json();if(!r.ok)throw new Error(j.error||r.statusText);return j}
const el=(t,a={},...kids)=>{const e=document.createElement(t);Object.assign(e,a);e.append(...kids);return e};
const tabs={Analytics,Conversations,Tickets,Knowledge,Notifications};let cur='Analytics';
function nav(){$('tabs').replaceChildren(...Object.keys(tabs).map(k=>el('button',{className:k===cur?'on':'ghost',onclick:()=>{cur=k;show()}},k)))}
async function show(){nav();const v=$('view');v.replaceChildren(el('p',{className:'muted'},'Loading'));try{v.replaceChildren(await tabs[cur]())}catch(x){v.replaceChildren(el('p',{className:'err'},x.message))}}
function stat(label,val){const s=el('div',{className:'stat'});s.append(el('b',{},String(val)),label);return s}
async function Analytics(){const s=await api('/api/admin/stats');const g=el('div',{className:'grid'});
 const sum=(o)=>Object.values(o).reduce((a,b)=>a+b,0);
 g.append(stat('Conversations',sum(s.conversations)),stat('Handed to a person',s.conversations.handoff||0),stat('Self-serve rate',Math.round(s.selfServeRate*100)+'%'),stat('Open tickets',s.tickets.open||0),stat('KB articles',s.articles),stat('Bot replies',s.messages.bot||0));
 const t=el('table');t.append(el('tr',{},el('th',{},'Tool'),el('th',{},'Calls')));
 for(const [k,v] of Object.entries(s.tools).filter(([k])=>k!=='none'&&k!==''))t.append(el('tr',{},el('td',{},k),el('td',{},String(v))));
 return el('div',{},g,el('h3',{},'Tool calls'),t)}
async function Conversations(){const j=await api('/api/admin/conversations');const box=el('div');const list=el('table');list.append(el('tr',{},el('th',{},'Customer'),el('th',{},'Status'),el('th',{},'Last message'),el('th')));
 for(const c of j.items)list.append(el('tr',{},el('td',{},c.customerEmail),el('td',{},c.status+(c.assignedTo?' ('+c.assignedTo+')':'')),el('td',{},c.lastMessage),el('td',{},el('button',{className:'ghost',onclick:()=>thread(c,box)},'Open'))));
 box.append(list);return box}
async function thread(c,box){const m=await api('/api/admin/conversations/'+c.id+'/messages');const log=el('div',{className:'log'});
 for(const x of m.messages){const d=el('div',{className:'msg '+x.role},x.body);log.append(d)}
 const text=el('input',{placeholder:'Reply as a person',maxLength:2000,ariaLabel:'Reply'}),agent=el('input',{value:'Sam',ariaLabel:'Your name',style:'max-width:120px'});
 const f=el('form',{className:'row',onsubmit:async(e)=>{e.preventDefault();await api('/api/admin/conversations/'+c.id+'/reply',{method:'POST',body:JSON.stringify({agent:agent.value,text:text.value})});show()}},agent,text,el('button',{},'Send'));
 box.replaceChildren(el('button',{className:'ghost',onclick:show},'Back'),el('h3',{},c.customerEmail),log,f)}
async function Tickets(){const j=await api('/api/admin/tickets');const t=el('table');t.append(el('tr',{},el('th',{},'Ticket'),el('th',{},'Customer'),el('th',{},'Subject'),el('th',{},'Status')));
 for(const x of j.items)t.append(el('tr',{},el('td',{},x.id.slice(0,8)),el('td',{},x.customerEmail),el('td',{},x.subject),el('td',{},x.status)));return t}
async function Notifications(){const j=await api('/api/admin/inbox');const box=el('div');box.append(el('p',{className:'muted'},j.unread+' unread, sent by notify to the support-agents inbox'));
 for(const n of j.items)box.append(el('div',{className:'card'},el('b',{},n.title),el('div',{className:'muted'},n.body)));return box}
async function Knowledge(){const box=el('div');const title=el('input',{placeholder:'Title',required:true,ariaLabel:'Title'}),cat=el('select',{ariaLabel:'Category'}),body=el('textarea',{rows:8,placeholder:'Paste the article, or choose a .md or .txt file',required:true,ariaLabel:'Article text'}),file=el('input',{type:'file',accept:'.md,.txt',ariaLabel:'File'}),msg=el('p',{className:'muted',role:'status'});
 for(const c of ['orders','shipping','returns','account','billing'])cat.append(el('option',{value:c},c));
 file.onchange=async()=>{const f=file.files[0];if(!f)return;body.value=await f.text();if(!title.value)title.value=f.name.replace(/\\.\\w+$/,'').replace(/[-_]/g,' ')};
 const f=el('form',{onsubmit:async(e)=>{e.preventDefault();msg.textContent='Saving';try{await api('/api/admin/kb',{method:'POST',body:JSON.stringify({title:title.value,category:cat.value,body:body.value,filename:file.files[0]?.name||''})});msg.textContent='Saved and indexed. Ask about it in the chat.';title.value='';body.value=''}catch(x){msg.textContent=x.message}}},title,cat,body,file,el('button',{},'Save to knowledge base'),msg);
 f.style.display='grid';f.style.gap='8px';
 const re=el('button',{className:'ghost',onclick:async()=>{msg.textContent='Re-indexing';try{const r=await api('/api/admin/reindex',{method:'POST'});msg.textContent='Indexed '+r.indexed+' articles at '+r.at}catch(x){msg.textContent=x.message}}},'Re-index now');
 box.append(el('div',{className:'card'},el('h3',{style:'margin-top:0'},'Add an article'),f),el('div',{className:'card'},el('p',{className:'muted'},'The nightly job also runs this at 03:00 UTC.'),re));return box}
$('keyForm').onsubmit=async(e)=>{e.preventDefault();KEY=$('key').value;try{await api('/api/admin/stats');sessionStorage.setItem('beacon-key',KEY);$('gate').hidden=true;$('app').hidden=false;show()}catch(x){$('gateErr').textContent=x.message}};
if(KEY){api('/api/admin/stats').then(()=>{$('gate').hidden=true;$('app').hidden=false;show()}).catch(()=>sessionStorage.removeItem('beacon-key'))}
`,
  );
}
