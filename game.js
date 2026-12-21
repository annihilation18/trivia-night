{
const $=id=>document.getElementById(id);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const MAX=10, REVEAL_SECS=10, PREFIX='trivianight-v1-';
const SHAPES=[
 '<svg width="30" height="30" viewBox="0 0 30 30"><path d="M15 3 28 26H2z" fill="#fff"/></svg>',
 '<svg width="30" height="30" viewBox="0 0 30 30"><path d="M15 2 28 15 15 28 2 15z" fill="#fff"/></svg>',
 '<svg width="30" height="30" viewBox="0 0 30 30"><circle cx="15" cy="15" r="12.5" fill="#fff"/></svg>',
 '<svg width="30" height="30" viewBox="0 0 30 30"><rect x="3.5" y="3.5" width="23" height="23" rx="3" fill="#fff"/></svg>'];
const AV=['#ff5b4f','#f29e00','#14b3c7','#ff6fb5','#18c98a','#3d5afe','#e8612c','#0f9bd7','#c1477d','#6c8a12'];
const CATS={general_knowledge:'General knowledge',music:'Music',sport_and_leisure:'Sport & leisure',film_and_tv:'Film & TV',arts_and_literature:'Arts & literature',history:'History',society_and_culture:'Society & culture',science:'Science',geography:'Geography',food_and_drink:'Food & drink'};
const ls={get:k=>{try{return localStorage.getItem(k)}catch{return null}},set:(k,v)=>{try{v==null?localStorage.removeItem(k):localStorage.setItem(k,v)}catch{}}};
const ss={get:k=>{try{return sessionStorage.getItem(k)}catch{return null}},set:(k,v)=>{try{v==null?sessionStorage.removeItem(k):sessionStorage.setItem(k,v)}catch{}}};
const rid=()=>Math.random().toString(36).slice(2,10);
const SITE=location.origin+location.pathname;

const opt={n:10,t:20,d:'mixed',c:[]};
let bank=[], view=null, pid=null, code=null, peer=null;
let H=null;                 // host-only authoritative game
const conns=new Map();      // host: peerConnId -> {conn,pid}
let hostConn=null;          // player: connection to host
let deadline=0, seenQi=-1, sending=false, revealSeen=0;

/* ---------- home controls ---------- */
function chips(el,vals,key,label,multi){
 const draw=()=>{el.innerHTML=vals.map(v=>{const on=multi?opt[key].includes(v):opt[key]===v;return `<button class="chip" data-v="${v}" aria-pressed="${on}">${esc(label(v))}</button>`}).join('')};
 el.onclick=e=>{const b=e.target.closest('button');if(!b)return;let v=b.dataset.v;if(typeof vals[0]==='number')v=+v;
  if(multi){const a=opt[key];opt[key]=a.includes(v)?a.filter(x=>x!==v):[...a,v]}else opt[key]=v;draw()};
 draw();
}
chips($('cN'),[5,10,15,20],'n',v=>v);
chips($('cT'),[10,15,20,30],'t',v=>v+'s');
chips($('cD'),['mixed','e','m','h'],'d',v=>({mixed:'Mixed',e:'Easy',m:'Medium',h:'Hard'})[v]);
chips($('cC'),Object.keys(CATS),'c',v=>CATS[v],true);
const tab=h=>{$('tHost').setAttribute('aria-selected',h);$('tJoin').setAttribute('aria-selected',!h);$('hostBox').hidden=!h;$('joinBox').hidden=h;$('homeErr').textContent=''};
$('tHost').onclick=()=>tab(true);$('tJoin').onclick=()=>tab(false);
$('nameIn').value=ls.get('tn_name')||'';
$('nameIn').oninput=()=>ls.set('tn_name',$('nameIn').value.trim());
$('codeIn').oninput=()=>{$('codeIn').value=$('codeIn').value.toUpperCase().replace(/[^A-Z0-9]/g,'')};
const hashCode=location.hash.replace('#','').toUpperCase();
if(/^[A-Z0-9]{5}$/.test(hashCode)){$('codeIn').value=hashCode;tab(false)}
const status=t=>{$('who').textContent=t};

/* ---------- shared rendering (from a view) ---------- */
function show(id){for(const s of ['home','lobby','play','reveal','final'])$(s).hidden=s!==id}
const avatar=(p)=>`<div class="av" style="background:${AV[p.seat%AV.length]}">${esc((p.name||'?').trim()[0]?.toUpperCase()||'?')}</div>`;
const amHost=()=>!!H;

function render(){
 const v=view;if(!v){show('home');return}
 if(v.status==='lobby')renderLobby();
 else if(v.status==='question')renderQuestion();
 else if(v.status==='reveal')renderReveal();
 else renderFinal();
}
function renderLobby(){
 show('lobby');const v=view;
 $('lobCode').textContent=v.code;
 $('lobInfo').textContent=`${v.n} questions · ${v.limit}s each · ${v.diff} · ${v.cats}`;
 $('lobCount').textContent=`${v.players.length} / ${MAX}`;
 $('lobPlayers').innerHTML=v.players.map(p=>`<div class="pl">${avatar(p)}<span>${esc(p.name)}<small class="tag">${p.host?'Host':p.id===pid?'You':p.online?'Ready':'Reconnecting…'}</small></span></div>`).join('')+
  Array.from({length:Math.max(0,Math.min(3,MAX-v.players.length))},()=>'<div class="pl empty">Open seat</div>').join('');
 $('startBtn').hidden=!amHost();$('lobWait').hidden=amHost();
 $('startBtn').textContent=v.players.length<2?'Start match (solo)':`Start match with ${v.players.length} players`;
}
let raf=0;
function renderQuestion(){
 show('play');const v=view,q=v.q;
 if(seenQi!==v.qi){seenQi=v.qi;deadline=performance.now()+v.left;sending=false}
 $('qNum').textContent=`Question ${v.qi+1} of ${v.n}`;
 $('qCat').textContent=CATS[q.cat]||q.cat;
 $('qText').textContent=q.t;
 const mine=v.mine;
 const html=q.c.map((c,i)=>`<button class="ans${mine!=null||sending!==false?(mine===i||sending===i?' pick':' dim'):''}" data-i="${i}" style="background:var(--a${i})" ${mine!=null||sending!==false?'disabled':''}>${SHAPES[i]}<span>${esc(c)}</span></button>`).join('');
 if($('answers').dataset.k!==v.qi+':'+mine+':'+sending){$('answers').innerHTML=html;$('answers').dataset.k=v.qi+':'+mine+':'+sending}
 $('pStatus').textContent=(mine!=null?'Locked in · ':'')+`${v.answered} of ${v.players.length} answered`;
 cancelAnimationFrame(raf);tick();
}
const points=(ms,limit)=>Math.round(1000-500*Math.min(1,ms/(limit*1000)));
function tick(){
 const v=view;if(!v||v.status!=='question')return;
 const left=Math.max(0,deadline-performance.now())/1000,frac=left/v.limit,el=v.limit-left;
 $('ring').style.strokeDashoffset=263.9*(1-frac);
 $('ring').style.stroke=frac<.25?'var(--no)':'var(--hi)';
 $('tNum').textContent=Math.ceil(left);
 const locked=v.mine!=null||sending!==false;
 $('worth').textContent=locked?'Answer locked':left>0?`Worth up to ${points(el*1000,v.limit)}`:'Time’s up';
 if(left<=0&&!locked){for(const b of $('answers').children){b.disabled=true;b.classList.add('dim')}$('pStatus').textContent='Time’s up — waiting for the others'}
 raf=requestAnimationFrame(tick);
}
$('answers').onclick=e=>{
 const b=e.target.closest('.ans'),v=view;if(!b||!v||v.status!=='question'||v.mine!=null||sending!==false)return;
 const ms=Math.round(v.limit*1000-(deadline-performance.now()));if(ms>v.limit*1000)return;
 const i=+b.dataset.i;sending=i;
 for(const x of $('answers').children){x.disabled=true;x.classList.add(x===b?'pick':'dim')}
 $('pStatus').textContent='Locked in!';
 send({t:'ans',qi:v.qi,c:i,ms});
};
function renderReveal(){
 show('reveal');cancelAnimationFrame(raf);const v=view,r=v.reveal;
 $('rNum').textContent=`Question ${v.qi+1} of ${v.n}`;
 $('rCount').textContent=`${r.right} of ${v.players.length} got it`;
 $('rResult').textContent=r.mine==null?'Too slow!':r.mine===r.a?'Correct!':'Not quite';
 $('rResult').style.color=r.mine===r.a?'var(--ok)':'var(--no)';
 $('rGain').innerHTML=r.gain?`<span class="gain">+${r.gain}</span>`:'';
 $('rQ').textContent=v.q.t;$('rA').textContent=v.q.c[r.a];$('rX').textContent=r.x||'';
 board($('rBoard'),true);
 const last=v.qi>=v.n-1;
 $('nextBtn').hidden=!amHost();$('nextBtn').textContent=last?'Show final results':'Next question';
 if(revealSeen!==v.qi+1){revealSeen=v.qi+1;S_revEnd=performance.now()+v.left}
 updAuto();
}
let S_revEnd=0;
function updAuto(){
 const v=view;if(!v||v.status!=='reveal')return;const last=v.qi>=v.n-1;
 const left=Math.max(0,Math.ceil((S_revEnd-performance.now())/1000));
 $('rAuto').textContent=`${last?'Final results':'Next question'} in ${left}s`;
}
setInterval(updAuto,250);
function board(el,deltas){
 const ps=view.players,top=Math.max(1,ps[0]?.score||1);
 el.innerHTML=ps.map((p,i)=>`<div class="row${p.id===pid?' me':''}"><div class="bar" style="width:${p.score/top*100}%"></div><div class="rk">${i+1}</div>${avatar(p)}<div class="nm">${esc(p.name)}${deltas&&p.mv>0?` <small style="color:var(--ok)">▲${p.mv}</small>`:''}</div><div class="pts">${p.score}${deltas&&p.gain?`<small>+${p.gain}</small>`:''}</div></div>`).join('');
}
function renderFinal(){
 show('final');cancelAnimationFrame(raf);const ps=view.players;
 $('fTitle').textContent=ps[0]?`${ps[0].name} wins!`:'Final results';
 const order=[1,0,2],h=[170,120,90];
 $('podium').innerHTML=order.map(k=>ps[k]?`<div class="pod">${avatar(ps[k])}<div class="n">${esc(ps[k].name)}</div><div class="s">${ps[k].score} pts</div><div class="blk" style="height:${h[k]}px;background:${['#ffbe1a','#b9c3e6','#e8915a'][k]}">${k+1}</div></div>`:'<div></div>').join('');
 board($('fBoard'),false);
 $('againBtn').hidden=!amHost();
}

/* ---------- host: authoritative game ---------- */
const shuffle=a=>{for(let i=a.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[a[i],a[j]]=[a[j],a[i]]}return a};
function pickQuestions(o){
 let pool=bank.filter(q=>(!o.c.length||o.c.includes(q[0]))&&(o.d==='mixed'||q[1]===o.d));
 if(pool.length<o.n)pool=bank.filter(q=>!o.c.length||o.c.includes(q[0]));
 return shuffle([...pool]).slice(0,o.n).map(q=>{const c=shuffle([q[3],...q[4]]);return{cat:q[0],t:q[2],c,a:c.indexOf(q[3]),x:q[5]||''}});
}
const now=()=>Date.now();
function scoreOf(p,upto){let s=0,ms=0;for(const[k,a]of Object.entries(p.ans))if(+k<=upto){s+=a.p;ms+=a.ms}return{s,ms}}
function ranked(upto){return Object.values(H.players).map(p=>({p,...scoreOf(p,upto)})).sort((a,b)=>b.s-a.s||a.ms-b.ms||a.p.seat-b.p.seat)}
function viewFor(id){
 const g=H,me=g.players[id],upto=g.status==='lobby'?-1:g.status==='over'?g.qs.length:g.qi;
 const before=ranked(g.qi-1).map(r=>r.p.id);
 const ps=ranked(upto).map((r,i)=>({id:r.p.id,name:r.p.name,seat:r.p.seat,host:r.p.id===g.hostId,online:r.p.online,score:r.s,
  gain:g.status==='reveal'?(r.p.ans[g.qi]?.p||0):0,mv:g.status==='reveal'&&g.qi>0?before.indexOf(r.p.id)-i:0}));
 const lobbyOrder=g.status==='lobby'?Object.values(g.players).sort((a,b)=>a.seat-b.seat).map(p=>ps.find(x=>x.id===p.id)):ps;
 const v={code:g.code,status:g.status,qi:g.qi,n:g.qs.length,limit:g.limit,diff:g.diff,cats:g.cats,players:lobbyOrder};
 if(g.status==='question'||g.status==='reveal'){
  const q=g.qs[g.qi];v.q={t:q.t,c:q.c,cat:q.cat};v.mine=me?.ans[g.qi]?.c??null;
  v.answered=Object.values(g.players).filter(p=>p.ans[g.qi]).length;
  v.left=g.status==='question'?Math.max(0,g.qAt+g.limit*1000-now()):Math.max(0,g.revAt+REVEAL_SECS*1000-now());
  if(g.status==='reveal')v.reveal={a:q.a,x:q.x,mine:v.mine,gain:me?.ans[g.qi]?.p||0,right:Object.values(g.players).filter(p=>p.ans[g.qi]?.c===q.a).length};
 }
 return v;
}
function broadcast(){
 if(!H)return;
 try{ss.set('tn_host',JSON.stringify(H))}catch{}
 for(const {conn,pid:p} of conns.values())if(p&&conn.open){try{conn.send({t:'view',v:viewFor(p)})}catch{}}
 view=viewFor(pid);render();
}
function hostLoop(){
 const g=H;if(!g)return;
 if(g.status==='question'){
  const all=Object.values(g.players).every(p=>p.ans[g.qi]||!p.online);
  if(now()>g.qAt+g.limit*1000+1200||(all&&Object.values(g.players).some(p=>p.ans[g.qi]))){g.status='reveal';g.revAt=now();broadcast()}
 }else if(g.status==='reveal'&&now()>g.revAt+REVEAL_SECS*1000)advance();
}
function advance(){
 const g=H;if(g.status!=='reveal')return;
 if(g.qi>=g.qs.length-1)g.status='over';else{g.qi++;g.status='question';g.qAt=now()}
 broadcast();
}
function onHostMessage(cid,m){
 const g=H,c=conns.get(cid);if(!g||!c||!m)return;
 if(m.t==='join'){
  const name=String(m.name||'Player').slice(0,18).trim()||'Player';let id=String(m.pid||'').slice(0,20);
  if(id&&g.players[id]){g.players[id].online=true;g.players[id].name=name;c.pid=id;broadcast();return}
  if(g.status!=='lobby'){c.conn.send({t:'err',msg:'That match has already started.'});return}
  if(Object.keys(g.players).length>=MAX){c.conn.send({t:'err',msg:'That match is full (10 players).'});return}
  id=id||rid();g.players[id]={id,name,seat:g.seats++,ans:{},online:true};c.pid=id;
  c.conn.send({t:'welcome',pid:id});broadcast();
 }else if(m.t==='ans'&&c.pid)answer(c.pid,m);
}
function answer(id,m){
 const g=H,p=g.players[id];if(!p||g.status!=='question'||m.qi!==g.qi||p.ans[g.qi])return;
 if(now()>g.qAt+g.limit*1000+1500)return;
 const q=g.qs[g.qi],c=+m.c,ms=Math.max(0,Math.min(g.limit*1000,+m.ms||0));
 p.ans[g.qi]={c,ms,p:c===q.a?points(ms,g.limit):0};
 broadcast();hostLoop();
}
function send(m){ if(H){if(m.t==='ans')answer(pid,m)} else if(hostConn?.open)hostConn.send(m) }

function startHosting(game,restored){
 H=game;pid=game.hostId;code=game.code;
 setHash(code);status('Starting match…');
 peer=new Peer(PREFIX+code,{debug:0});
 peer.on('open',()=>{status('You are hosting · keep this page open');broadcast()});
 peer.on('connection',conn=>{
  const cid=conn.connectionId;conns.set(cid,{conn,pid:null});
  conn.on('data',m=>onHostMessage(cid,m));
  conn.on('close',()=>{const c=conns.get(cid);conns.delete(cid);if(c?.pid&&H.players[c.pid]&&![...conns.values()].some(x=>x.pid===c.pid)){H.players[c.pid].online=false;broadcast()}});
 });
 peer.on('error',e=>{
  if(e.type==='unavailable-id'){status(restored?'Reclaiming your match…':'Code clash, retrying…');peer.destroy();
   if(restored)setTimeout(()=>startHosting(H,true),3000);else{H.code=newCode();startHosting(H,false)}}
  else if(e.type==='network'||e.type==='server-error'||e.type==='socket-error'){status('Connection lost — reconnecting…');setTimeout(()=>{try{peer.reconnect()}catch{}},2000)}
 });
 peer.on('disconnected',()=>setTimeout(()=>{try{if(!peer.destroyed)peer.reconnect()}catch{}},1500));
 broadcast();
}
setInterval(hostLoop,250);
setInterval(()=>{if(H&&(H.status==='question'||H.status==='reveal'))broadcast()},3000);   // keep timers in step

const newCode=()=>Array.from({length:5},()=>'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[Math.floor(Math.random()*32)]).join('');
function needName(){const n=$('nameIn').value.trim();if(!n){$('homeErr').textContent='Pick a name first.';$('nameIn').focus()}return n}
function createMatch(o,name){
 if(!bank.length){$('homeErr').textContent='Questions are still loading — try again in a second.';return}
 const hostId=rid();
 return{code:newCode(),hostId,status:'lobby',qi:-1,qAt:0,revAt:0,limit:o.t,qs:pickQuestions(o),seats:1,opts:o,
  diff:{mixed:'Mixed difficulty',e:'Easy',m:'Medium',h:'Hard'}[o.d],cats:o.c.length?o.c.map(c=>CATS[c]).join(', '):'All categories',
  players:{[hostId]:{id:hostId,name,seat:0,ans:{},online:true}}};
}
$('createBtn').onclick=()=>{const name=needName();if(!name)return;const g=createMatch({...opt},name);if(g)startHosting(g,false)};
$('againBtn').onclick=()=>{ // rematch: same code, same players, fresh questions
 const g=H;for(const p of Object.values(g.players))p.ans={};
 Object.assign(g,{status:'lobby',qi:-1,qAt:0,revAt:0,qs:pickQuestions(g.opts)});seenQi=-1;revealSeen=0;broadcast();
};

/* ---------- player ---------- */
function joinMatch(c,name){
 code=c;pid=ls.get('tn_pid_'+c);setHash(c);status('Connecting to the host…');
 $('joinBtn').disabled=true;
 let gotView=false;
 const fail=msg=>{if(!gotView){$('homeErr').textContent=msg;$('joinBtn').disabled=false;status('Not connected')}};
 const timer=setTimeout(()=>fail('Couldn’t reach that match. Check the code, and make sure the host still has the page open.'),15000);
 peer=new Peer({debug:0});
 peer.on('open',()=>connect());
 peer.on('error',e=>{if(e.type==='peer-unavailable'){clearTimeout(timer);fail('No match with that code is running right now.');if(gotView)retry()}});
 function connect(){
  hostConn=peer.connect(PREFIX+c,{reliable:true});
  hostConn.on('open',()=>{hostConn.send({t:'join',name,pid});status('Connected')});
  hostConn.on('data',m=>{
   if(m.t==='welcome'){pid=m.pid;ls.set('tn_pid_'+c,pid)}
   else if(m.t==='err'){clearTimeout(timer);fail(m.msg);hostConn.close()}
   else if(m.t==='view'){if(!gotView){gotView=true;clearTimeout(timer);$('joinBtn').disabled=false}
    if(view&&m.v.qi!==view.qi)sending=false;if(m.v.status==='lobby'&&view?.status==='over'){seenQi=-1;revealSeen=0}
    if(m.v.status==='question'&&seenQi===m.v.qi)deadline=Math.min(deadline,performance.now()+m.v.left);
    view=m.v;render()}
  });
  hostConn.on('close',()=>{if(gotView)retry()});
 }
 function retry(){status('Lost the host — reconnecting…');setTimeout(()=>{if(peer.destroyed)return;if(peer.disconnected)try{peer.reconnect()}catch{};connect()},2500)}
}
$('joinBtn').onclick=()=>{const name=needName();if(!name)return;const c=$('codeIn').value.trim();
 if(c.length!==5){$('homeErr').textContent='Codes are 5 characters.';return}
 $('homeErr').textContent='';joinMatch(c,name)};

/* ---------- lobby buttons ---------- */
$('startBtn').onclick=()=>{if(!H||H.status!=='lobby')return;H.status='question';H.qi=0;H.qAt=now();broadcast()};
$('nextBtn').onclick=()=>{if(H)advance()};
function leave(){
 if(H){ss.set('tn_host',null);for(const {conn} of conns.values())try{conn.close()}catch{};conns.clear();H=null}
 try{peer?.destroy()}catch{};peer=null;hostConn=null;view=null;code=null;seenQi=-1;revealSeen=0;
 try{history.replaceState(null,'',location.pathname+location.search)}catch{}
 status('Ready');$('joinBtn').disabled=false;show('home');
}
$('leaveBtn').onclick=leave;$('homeBtn').onclick=leave;
$('copyBtn').onclick=async()=>{
 const url=SITE+'#'+view.code,txt=`Join my trivia match! ${url}  (code ${view.code})`;
 try{if(navigator.share){await navigator.share({title:'Trivia night',text:'Join my trivia match!',url});return}}catch{}
 try{await navigator.clipboard.writeText(txt);$('copyMsg').textContent='Invite link copied — paste it to your friends.'}
 catch{$('copyMsg').textContent=txt}
};
function setHash(c){try{history.replaceState(null,'','#'+c)}catch{location.hash=c}}

/* ---------- boot ---------- */
window.addEventListener('beforeunload',e=>{if(H&&H.status!=='over'){e.preventDefault();e.returnValue=''}});
fetch('questions.json').then(r=>r.json()).then(b=>{bank=b;
 const saved=ss.get('tn_host');           // host refreshed mid-game: pick the match back up
 if(saved){try{const g=JSON.parse(saved);if(g.status!=='over'&&(!hashCode||hashCode===g.code)){for(const p of Object.values(g.players))p.online=p.id===g.hostId;startHosting(g,true);return}}catch{}ss.set('tn_host',null)}
 if(hashCode&&ls.get('tn_pid_'+hashCode)&&$('nameIn').value.trim())joinMatch(hashCode,$('nameIn').value.trim());
}).catch(()=>{$('homeErr').textContent='Could not load the questions — refresh the page.'});
status('Ready');
}
