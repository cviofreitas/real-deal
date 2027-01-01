/* Rooms on our own site. The start page asks this to open, make or find a game (RDHOST); the game asks it for `db`, `room` and `user`.
   One line to the room carries everything: the record of the game, and the live things nobody keeps (walking, the badminton court). */
(()=>{
  const LS=(k,v)=>{try{if(v===undefined)return localStorage.getItem(k);localStorage.setItem(k,v)}catch{}return null},wait=ms=>new Promise(r=>setTimeout(r,ms));
  // who this browser is. Only the room ever sees it; everybody else sees a fingerprint
  let who=LS('realdeal.who');if(!/^[\w-]{24,80}$/.test(who||'')){who=[...crypto.getRandomValues(new Uint8Array(24))].map(b=>b.toString(16).padStart(2,'0')).join('');LS('realdeal.who',who)}
  const err=(code,plain)=>Object.assign(new Error(code),{code,plain});
  function line(code){
    let ws=null,up=false,loaded=false,left=0,uid=null,host=false,ep=0,seq=0,tries=0,dead=false,n=0,pongT=0,retryT=0,openAt=0,goneMsg=null,peer='';
    const store=new Map(),subs=new Set(),asks=new Map(),on={},folk=new Map(),watch=new Set();let mine={},dirty=false,next=0,tellT=0,ready,fail;const first=new Promise((a,b)=>{ready=a;fail=b});
    /* ----- the record ----- */
    const snap=(path,v)=>({id:path.split('/').pop(),exists:v!=null,data:()=>v==null?undefined:structuredClone(v),metadata:{fromCache:false}});
    const inCol=c=>{const L=[];for(const[k,v]of store)if(k.startsWith(c+'/')&&!k.slice(c.length+1).includes('/'))L.push(snap(k,v));return L};
    const push=s=>{if(s.doc){const v=store.get(s.path)??null,k=JSON.stringify(v);if(k===s.k)return;s.k=k;s.f(snap(s.path,v))}else if(s.v!==s.seen){s.seen=s.v;s.f({docs:inCol(s.path),metadata:{fromCache:false}})}};
    const touch=p=>{for(const s of subs)if(!s.doc&&p.startsWith(s.path+'/'))s.v++};
    // a short wait, so the parts of one move arrive together
    const tell=()=>{clearTimeout(tellT);tellT=setTimeout(()=>{if(loaded)for(const s of[...subs])if(subs.has(s))push(s)},12)};
    const listen=s=>{s.v=1;s.seen=0;subs.add(s);if(loaded)setTimeout(()=>subs.has(s)&&push(s));return()=>subs.delete(s)};
    const put=L=>{for(const[p,d]of L){store.set(p,d);touch(p)}},cut=L=>{for(const p of L)if(store.delete(p))touch(p)};
    const send=o=>{if(ws&&ws.readyState===1)try{ws.send(JSON.stringify(o));return true}catch{}return false};
    // something that has to get there. It is sent again if the line drops, and the room ignores a move it already has
    const ask=(o,done)=>new Promise((yes,no)=>{const i=++n,a={o:{...o,i},yes,no,done,at:performance.now()};asks.set(i,a);if(up)send(a.o);setTimeout(()=>{if(asks.delete(i))no(err('slow'))},30000)});
    const save=L=>ask({k:'set',l:L},m=>{put(L);if(m.had&&m.had.length)put(m.had)});
    const db={doc:p=>({get:async()=>{await first;return snap(p,store.get(p)??null)},set:d=>save([[p,structuredClone(d)]]),delete:()=>ask({k:'del',l:[p]}),onSnapshot:f=>listen({doc:true,path:p,f})}),
      collection:c=>({get:async()=>{await first;return{docs:inCol(c)}},onSnapshot:f=>listen({path:c,f})}),setAll:L=>save(structuredClone(L)),wipe:g=>ask({k:'del',g})};
    /* ----- the live things ----- */
    const card=(id,v)=>({peer:id,sameTab:id===peer,isMe:id===peer,by:null,kind:'viewer',guest:false,...(v?{presence:v}:{})}),peers=()=>[card(peer,mine),...[...folk].map(([id,v])=>card(id,v))];
    const changed=()=>{const c={peers:peers(),joined:[],left:[],updated:[]};watch.forEach(f=>{try{f(c)}catch(e){console.error(e)}})},tellMe=()=>{dirty=false;next=Date.now()+100;if(up)send({k:'p',v:mine})};
    const room={peers,emit:async(t,d)=>{if(t==='tx'&&d&&(d.x||d.p||d.m||d.drop))return;send({k:'m',t,d})}, // moves reach everybody through the record, just as fast
      on:(t,f)=>{(on[t]=on[t]||new Set()).add(f);return()=>on[t].delete(f)},onPeers:f=>{watch.add(f);setTimeout(changed);return()=>watch.delete(f)},
      presence:async o=>{for(const k in o)if(o[k]===null)delete mine[k];else mine[k]=o[k];if(dirty)return;dirty=true;setTimeout(tellMe,Math.max(0,next-Date.now()))}};
    /* ----- the line itself ----- */
    const took=m=>{put(m.l);if(m.seq>seq)seq=m.seq;if(left>0){left-=m.l.length;if(left>0)return}settle();tell()};
    const settle=()=>{if(loaded)return;loaded=true;ready();tell()};
    const H={
      hi(m){peer=m.p;uid=m.uid;host=m.host;ep=m.ep;up=true;tries=0;openAt=performance.now();folk.clear();clock(m.now);if(m.all){cut([...store.keys()]);seq=0}left=m.n;if(!left){seq=Math.max(seq,m.seq);settle();tell()}for(const a of asks.values())send(a.o);tellMe();changed();banner(false)},
      d:took,
      x(m){ep=m.ep;cut(m.g?[...store.keys()].filter(k=>k.startsWith(`games/${m.g}/`)):m.l);tell()},
      ok(m){const a=asks.get(m.i);if(m.seq>seq)seq=m.seq;if(m.ep){if(m.g)H.x(m);else H.x({ep:m.ep,l:m.x})}if(!a)return;asks.delete(m.i);if(a.done)a.done(m);tell();a.yes()},
      no(m){const a=asks.get(m.i);if(!a)return;asks.delete(m.i);a.no(err(m.c))},
      p(m){folk.set(m.p,m.v);changed()},who(){tellMe()},bye(m){if(folk.delete(m.p))changed()},
      m(m){if(on[m.t])on[m.t].forEach(f=>{try{f({...card(m.p,folk.get(m.p)),topic:m.t,data:m.d})}catch(e){console.error(e)}})}};
    function open(){clearTimeout(retryT);if(dead||ws&&ws.readyState<2)return;const w=ws=new WebSocket(`${location.protocol==='https:'?'wss':'ws'}://${location.host}/api/rooms/${code}`);
      const slow=setTimeout(()=>{if(w.readyState===0)w.close()},9000);
      w.onopen=()=>{clearTimeout(slow);send({k:'hello',who,...(loaded?{ep,since:seq}:{})})};
      w.onmessage=e=>{pongT=0;if(e.data==='pong'||w!==ws)return;let m;try{m=JSON.parse(e.data)}catch{return}H[m.k]?.(m)};
      w.onclose=e=>{clearTimeout(slow);if(w!==ws)return;ws=null;up=false;left=0;if(e.code===4004){dead=true;fail(err('gone','That game is gone'));return}
        // a wait that grows, and is never quite the same on two phones
        retryT=setTimeout(open,Math.min(8000,350*1.7**tries++)*(.7+Math.random()*.6));setTimeout(()=>{if(!up&&loaded)banner(true)},2500)};
      w.onerror=()=>{}}
    // is anybody still at the other end? A phone that changed networks can't tell on its own
    const check=ms=>{if(!ws||ws.readyState!==1){clearTimeout(retryT);tries=0;open();return}if(pongT)return;const t=pongT=performance.now(),w=ws;try{w.send('ping')}catch{}setTimeout(()=>{if(pongT===t&&w===ws){pongT=0;const old=ws;ws=null;up=false;try{old.close()}catch{}tries=0;open();setTimeout(()=>{if(!up&&loaded)banner(true)},2000)}},ms)};
    setInterval(()=>{if(!document.hidden||up)check(9000)},22000);document.addEventListener('visibilitychange',()=>{if(!document.hidden)check(3500)});addEventListener('online',()=>check(2500));addEventListener('pageshow',e=>{if(e.persisted)check(2500)});
    open();
    return{first,get host(){return host},get uid(){return uid},stop(){dead=true;try{ws?.close()}catch{}},use:async k=>{await first;return k==='db'?db:k==='room'?room:k==='user'?{id:async()=>uid,can:async()=>true,isOwner:async()=>host}:null},_drop(){ws?.close()},_state:()=>({rs:ws?.readyState,up,left,loaded,tries,seq,ep,asks:[...asks.values()].map(a=>JSON.stringify(a.o).slice(0,90)),pongT})};
  }
  /* a phone with the wrong time would put its moves in the wrong order, so go by the room's clock */
  let fixed=0;const realNow=Date.now.bind(Date);function clock(t){const off=t-realNow();if(Math.abs(off-fixed)<1500)return;fixed=Math.abs(off)<1500?0:off;Date.now=fixed?()=>realNow()+fixed:realNow}
  let bar=null;function banner(v){if(!v){bar?.remove();bar=null;return}if(bar)return;bar=document.createElement('div');bar.setAttribute('role','status');bar.textContent='Reconnecting';bar.style.cssText='position:fixed;left:50%;top:calc(env(safe-area-inset-top,0px) + 84px);transform:translateX(-50%);z-index:9999;padding:8px 18px;border-radius:99px;background:#2a1633;color:#fff6df;font:600 15px/1.3 Rubik,system-ui,sans-serif;box-shadow:0 4px 18px rgba(0,0,0,.35);pointer-events:none';document.body.append(bar)}
  /* what the start page needs */
  const away='Couldn’t reach the game. Check your connection and try again.',many='That’s a lot of wrong codes. Wait ten minutes and try again.';
  const call=async(path,o)=>{for(let i=0;;i++){try{const c=new AbortController(),t=setTimeout(()=>c.abort(),9000),r=await fetch(path,{...o,signal:c.signal,cache:'no-store'});clearTimeout(t);if(r.status<500||r.status===503||i>1)return r}catch(e){if(i>1)throw err('away',away)}await wait(500*(i+1))}};
  let cur=null;
  async function enter(code){
    if(cur){cur.stop();cur=null}const l=cur=line(code);
    let t;try{await Promise.race([l.first,new Promise((_,no)=>t=setTimeout(()=>no(err('slow',away)),20000))])}catch(e){l.stop();if(cur===l)cur=null;throw e}finally{clearTimeout(t)}
    try{history.replaceState(null,'',`${location.pathname}?room=${code}`)}catch{}window.RDLINE=l;
    return{code,host:l.host,key:code,use:n=>l.use(n)}}
  async function find(code){if(!/^\d{6}$/.test(code))return null;const r=await call('/api/rooms/'+code);if(r.status===404)return null;if(r.status===429)throw err('tries',many);if(!r.ok)throw err('away',away);return enter(code)}
  const lastCode=()=>{try{const c=JSON.parse(LS('realdeal.last'))?.code;return/^\d{6}$/.test(c||'')?c:null}catch{return null}};
  window.RDHOST={open:find,
    async make(){const r=await call('/api/rooms',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({who})});if(r.status===429)throw err('busy','That’s a lot of new games from this network. Try again in a while.');if(!r.ok)throw err('away',away);return enter((await r.json()).code)},
    last:async()=>{const c=lastCode();return c?{code:c,go:()=>find(c)}:null},
    async invite(R){const url=`${location.origin}/${R.code}`,text=`Join my game of Real Deal. The code is ${R.code.replace(/^(\d{3})(\d{3})$/,'$1 $2')}.`;try{if(navigator.share&&matchMedia('(pointer:coarse)').matches){await navigator.share({title:'Real Deal',text,url});return''}await navigator.clipboard.writeText(`${text} ${url}`);return'Invite copied. Paste it to your friends'}catch(e){return e.name==='AbortError'?'':url.replace(/^https?:\/\//,'')}}};
})();

/* ---------- the start page: join with a code, host, or go back to the game you were in ----------
   Two places to run: your own site (room.js brings RDHOST) or a Claude artifact, where each game is a document of its own, found by its code. */
(()=>{
  const $=id=>document.getElementById(id),land=$('land'),root=document.documentElement,hero=$('lTop'),wait=ms=>new Promise(r=>setTimeout(r,ms)),digits=t=>String(t||'').replace(/\D/g,'').slice(0,6),pretty=c=>/^\d{6}$/.test(c||'')?c.slice(0,3)+' '+c.slice(3):c||'';
  const store=(s,k,v)=>{try{return v===undefined?JSON.parse(s().getItem(k)):v===null?s().removeItem(k):s().setItem(k,JSON.stringify(v))}catch{return null}},LS=()=>localStorage,SS=()=>sessionStorage;
  root.classList.add('landing');
  /* ----- the artifact's own rooms ----- */
  const inClaude=(()=>{let db,user,uid,owner=false,ok=null;
    const soon=(p,ms)=>Promise.race([p,wait(ms).then(()=>{throw Object.assign(new Error('slow'),{plain:'Couldn’t reach the game. Check your connection and try again.'})})]);
    const up=()=>ok=ok||(async()=>{const c=window.claude;if(!c||!c.use)return false;[db,user]=await Promise.all([c.use('db').catch(()=>null),c.use('user').catch(()=>null)]);if(!db)return false;try{uid=await user.id();owner=await user.isOwner()}catch{}
      // the game from before there were codes gets one too
      try{const s=await db.doc('meta/game').get(),d=s.exists&&s.data();if(d&&d.gid&&!d.code&&owner)await db.doc('meta/game').set({...d,code:await fresh()})}catch{}return true})();
    const fresh=async()=>{for(;;){const c=String(100000+Math.floor(Math.random()*900000)),s=await db.doc('meta/'+c).get();if(!s.exists)return c}};
    const old=async()=>{const s=await db.doc('meta/game').get(),d=s.exists&&s.data();return d&&d.gid?d:null};
    const room=(path,code,host,by)=>{const m=()=>db.doc(path),fix=s=>{const d=s.exists?s.data():null;return d&&d.gid?s:{id:'game',exists:false,data:()=>undefined,metadata:s.metadata||{fromCache:false}}},meta={get:()=>m().get().then(fix),set:v=>m().set({...v,...(code?{code}:{}),...(by?{host:by}:{})}),delete:()=>m().delete(),onSnapshot:(f,e)=>m().onSnapshot(s=>f(fix(s)),e)};
      return{code,host,key:path,use:async n=>{if(n==='db')return{doc:p=>p==='meta/game'?meta:db.doc(p),collection:p=>db.collection(p)};if(n==='user')return user&&{id:()=>user.id(),can:a=>user.can(a),isOwner:async()=>host};return window.claude.use(n)}}};
    return{up,
      async open(code){if(!await soon(up(),12000))throw Object.assign(new Error('none'),{plain:'Couldn’t reach the game. Check your connection and try again.'});const s=await soon(db.doc('meta/'+code).get(),9000),d=s.exists&&s.data();if(d&&d.host)return room('meta/'+code,code,d.host===uid,d.host);const o=await old();return o&&o.code===code?room('meta/game',code,owner):null},
      async make(){let y=false;try{y=await soon(up(),12000)}catch{}if(!y)return null;if(user&&!await user.can('data.write').catch(()=>true))throw Object.assign(new Error('view'),{plain:'You can join and watch here. To host, ask the owner for Editor access.'});const code=await fresh();await soon(db.doc('meta/'+code).set({host:uid,code,made:Date.now()}),9000);return room('meta/'+code,code,true,uid)},
      // where this person was last: a game with a code, or the one from before
      async last(){if(!await up())return null;const q=store(LS,'realdeal.last');if(q&&q.key==='meta/game'||!q){const o=await old();if(o&&(q||store(()=>({getItem:k=>JSON.stringify(localStorage.getItem(k))}),'realdeal.me.'+o.gid)))return room('meta/game',o.code||null,owner)}return q&&q.code?this.open(q.code).catch(()=>null):null},
      invite:async R=>{const t=`Join my game of Real Deal. The code is ${pretty(R.code)}.`;try{await navigator.clipboard.writeText(t);return'Copied. Send it with the link to this page'}catch{return`Your code is ${pretty(R.code)}`}}}})();
  const B=window.RDHOST||inClaude;
  /* ----- going in ----- */
  let busy=false,R=null;
  const load=t=>{let e=hero.querySelector('.lload');if(!t){e&&e.remove();return}if(!e){e=document.createElement('div');e.className='lload';e.setAttribute('role','status');e.append(document.createElement('i'),document.createElement('span'));hero.append(e)}e.lastChild.textContent=t};
  async function enter(r){R=r;if(r){store(LS,'realdeal.last',{code:r.code,key:r.key});store(SS,'rd.in',r.code||r.key);window.RDROOM={use:n=>r.use(n)};if(r.code)window.TBROOM={code:r.code,show:pretty(r.code),hosted:!!window.RDHOST,invite:()=>B.invite(r),leave}}
    scrollTo(0,0);load('Opening the town');await new Promise(q=>requestAnimationFrame(()=>requestAnimationFrame(q)));await wait(60);
    // on a refresh this can come up before the rest of the page has arrived, so wait for the town itself
    for(let n=0;typeof window.RDTOWN!=='function';n++){if(document.readyState==='complete'&&n>100){load('');note('The town didn’t finish loading. Refresh the page to try again.');return}await wait(80)}
    window.RDTOWN();await wait(40);land.classList.add('bye');root.classList.remove('landing');land.style.display='block';await wait(620);land.remove()}
  function leave(){store(SS,'rd.in',null);if(window.RDHOST)history.replaceState(null,'',location.pathname);location.reload()}
  /* ----- the code ----- */
  const inp=$('lCode'),cells=[...document.querySelectorAll('.lcells b')],msg=$('lMsg'),form=$('lForm'),go=$('lEnter'),ask='The host has it on their screen';
  const say=(t,bad)=>{msg.textContent=t;msg.className=bad?'bad':'';form.classList.remove('no');if(bad){void form.offsetWidth;form.classList.add('no')}};
  const draw=()=>{const v=digits(inp.value);if(inp.value!==v)inp.value=v;cells.forEach((c,i)=>{c.textContent=v[i]||'';c.className=(v[i]?'full':'')+(document.activeElement===inp&&i===Math.min(v.length,5)?' at':'')});go.disabled=busy||v.length<6};
  const show=on=>{hero.classList.toggle('on',on);document.querySelector('.lgoA').hidden=on;form.hidden=!on;if(on){say(ask);inp.focus({preventScroll:true});draw()}else{inp.value='';draw();$('lJoin').focus({preventScroll:true})}};
  const start=()=>{scrollTo({top:0,behavior:matchMedia('(prefers-reduced-motion:reduce)').matches?'auto':'smooth'});show(true)};
  async function join(){const c=digits(inp.value);if(busy||c.length<6)return;busy=true;go.textContent='Joining';draw();say('Looking for the game');let r=null,bad='';try{r=await B.open(c);if(!r)bad='No game has that code. Check it with the host.'}catch(e){console.warn("Real Deal:",e.message,window.__TEST?e.stack:"");bad=e.plain||'Couldn’t reach the game. Check your connection and try again.'}
    busy=false;go.textContent='Join';if(bad){say(bad,true);inp.focus({preventScroll:true});inp.select();draw();return}enter(r)}
  inp.addEventListener('input',()=>{if(msg.className==='bad')say(ask);draw();if(digits(inp.value).length===6)join()});for(const t of['focus','blur','keyup','select'])inp.addEventListener(t,draw);inp.addEventListener('focus',()=>{const n=inp.value.length;setTimeout(()=>{try{inp.setSelectionRange(n,n)}catch{}})});
  form.addEventListener('submit',e=>{e.preventDefault();join()});$('lJoin').onclick=$('lJoin2').onclick=start;$('lBack').onclick=()=>show(false);form.addEventListener('keydown',e=>{if(e.key==='Escape')show(false)});
  $('lHost').onclick=async()=>{if(busy)return;busy=true;load('Setting up your game');try{await enter(await B.make())}catch(e){console.warn("Real Deal:",e.message,window.__TEST?e.stack:"");load('');note(e.plain||'Couldn’t start a game. Check your connection and try again.')}busy=false};
  const note=t=>{const n=document.querySelector('.lnote');n.textContent=t;n.setAttribute('role','alert')};
  RDPIC(document.querySelector('.lend picture'),!root.classList.contains('snow'));
  /* ----- who is in town, and leaves ----- */
  const CAST=[['gus','Gus Pemberley','Town mayor','#ff6b4a'],['viv','Vivian Marlowe','Business woman','#4ab3ff'],['mack','Mack Doyle','Builder','#ffc94a'],['dot','Dot Finch','Landlady','#7ddf8c'],['silas','Silas Crane','Shady banker','#c78bff'],['june','June Park','Tech mastermind','#ff8fc0'],['grant','Grant Holloway','Finance bro','#5ce0d0']];
  $('lCast').innerHTML=CAST.map(([k,n,r,c])=>`<li><i class="pf pf-${k}" style="--c:${c}"></i><div><b>${n}</b><em>${r}</em></div></li>`).join('');
  document.querySelector('.lfall').innerHTML=[...Array((innerWidth<700?9:16)*(root.classList.contains('snow')?3:1))].map((_,i)=>{const r=n=>(Math.sin(i*n)*43758.5%1+1)%1;return`<i style="left:${(r(12.9)*112-6).toFixed(1)}%;--c:${['#e8a020','#d8562a','#b9361f','#f0c040'][i%4]};--d:${(11+r(4.1)*12).toFixed(1)}s;--w:-${(r(7.7)*22).toFixed(1)}s;--x:${(r(3.3)*220-140).toFixed(0)}px;--r:${(r(9.2)*900-300).toFixed(0)}deg;scale:${(.5+r(5.5)*.8).toFixed(2)}"></i>`}).join('');
  /* ----- on arrival ----- */
  (async()=>{const url=new URLSearchParams(location.search).get('room'),was=store(SS,'rd.in');
    // the page was only loaded again: straight back in
    if(was){load('Opening your game');try{const r=was==='meta/game'?await B.last():await B.open(was);if(r)return await enter(r)}catch(e){console.warn('Real Deal:',e&&e.message)}load('')}
    if(url){const c=url.toUpperCase().slice(0,6);if(/^\d{6}$/.test(c)){inp.value=c;show(true);inp.value=c;draw();say('This is the game you were invited to. Press Join')}else{load('Opening your game');try{const r=await B.open(c);if(r)return await enter(r)}catch(e){console.warn('Real Deal:',e&&e.message)}load('')}return}
    const r=await Promise.resolve(B.last?B.last():null).catch(()=>null);if(r&&!busy&&!R){const b=$('lResume');b.textContent=r.code?`Back to game ${pretty(r.code)}`:'Back to your game';b.hidden=false;b.onclick=async()=>{if(busy)return;busy=true;load('Opening your game');try{const q=r.go?await r.go():r;if(q)return enter(q);b.hidden=true;note('That game is gone')}catch(e){note(e.plain||'Couldn’t reach the game. Check your connection and try again.')}busy=false;load('')}}})();
  // tests, and pages without a game server, can go straight in
  if(window.__TEST)window.RDENTER=enter;
})();
