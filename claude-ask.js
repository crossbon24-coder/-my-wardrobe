/* claude-ask.js — 클로드에게 물어보기 (Claude Code, v7.4)
   추천 탭의 버튼을 누를 때만 후보 옷의 사진과 정보를 Claude API로 보내 코디 세 개와 이유를 받는다. 저절로 부르거나 다시 부르지 않는다.
   - 키·쓴 금액·월 한도·마지막 답은 이 기기의 localStorage에만 둔다. 백업(exportBackup)은 옷·코디·삭제 표시만 담으므로 들어가지 않는다.
   - 옷 id는 보내지 않고 이번 요청에서만 쓰는 번호(T1, B2 …)로 바꾼다. 받은 답은 번호·칸·날씨·중복을 앱이 다시 확인한다(check).
   - 이용료는 보내기 전에 어림값을 먼저 더해 두고 답의 usage로 맞춘다. 도중에 끊기거나 앱이 꺼져도 쓴 금액이 적게 보이지 않게 하기 위함이다.
   index.html(clothes, renderRecommendations, recommend …)과 recommend.js(offWeather, comboFits, itemScore …)의 전역을 부를 때 쓴다. */
(function(){
  const MODEL='claude-opus-5-6',API='https://api.anthropic.com/v1/',VERSION='2026-10-21';
  const PRICE={in:4,write:5,read:.2,out:20}; // 100만 토큰당 달러(2026-12 기준)
  const cfg={effort:'medium',maxTokens:8000,edge:320,idle:60000,total:180000,estOut:600};
  // 후보 상한: 앱 점수 순으로 분류마다 이만큼만 보낸다. 옷이 많아도 시간과 요금이 늘지 않는다
  const CAP={top:24,bottom:16,outer:12,shoes:12,bag:6},PRE={top:'T',bottom:'B',outer:'O',shoes:'S',bag:'G'},SLOTS=['outer','top','bottom','shoes','bag'];
  const K={key:'wardrobe.claude.key',use:'wardrobe.claude.usage',limit:'wardrobe.claude.limit',last:'wardrobe.claude.last'};
  const PURPOSE={1:'주말·편한 외출',2:'데이트',3:'출근·격식 있는 자리'},WEATHER={normal:'보통 날씨',hot:'더운 날',cold:'추운 날'};
  const get=k=>{try{return localStorage.getItem(k)||''}catch{return ''}},put=(k,v)=>{try{localStorage.setItem(k,v);return true}catch{return false}},drop=k=>{try{localStorage.removeItem(k)}catch{}};
  const json=k=>{try{const v=JSON.parse(get(k)||'null');return v&&typeof v==='object'?v:null}catch{return null}};
  const nameOf=c=>c.memo||c.wardrobeDetails?.product?.name||c.type||c.category,byId=id=>clothes.find(c=>c.id===id);

  // ---------- 요금 ----------
  const month=()=>localDate().slice(0,7);
  function used(){const m=(json(K.use)||{})[month()];return {n:Math.max(0,+m?.n||0),usd:Math.max(0,+m?.usd||0)}}
  function charge(mon,n,usd){const all=json(K.use)||{},m=all[mon]||{};all[mon]={n:Math.max(0,(+m.n||0)+n),usd:Math.max(0,(+m.usd||0)+usd)};put(K.use,JSON.stringify(Object.fromEntries(Object.entries(all).sort().slice(-12))));renderCard()}
  const limit=()=>{const v=parseFloat(get(K.limit));return v>=0?v:5};
  const cost=u=>((u.input_tokens||0)*PRICE.in+(u.cache_creation_input_tokens||0)*PRICE.write+(u.cache_read_input_tokens||0)*PRICE.read+(u.output_tokens||0)*PRICE.out)/1e6;
  const usd=v=>'$'+v.toFixed(2);

  // ---------- 후보와 보낼 내용 ----------
  // 부탁에 적힌 낱말이 이름·종류·색에 있으면 먼저 넣는다(적어 둔 옷이 상한에 걸려 빠지지 않게)
  function candidates(t,w,purpose,ask,pin){
    const words=(ask||'').split(/[\s,./·]+/).filter(x=>x.length>1),pen=typeof recOpts==='function'?recOpts(t,w).pen:null,out={};
    const hit=c=>{const s=[nameOf(c),garmentKind(c),c.color].join(' ').toLowerCase();return words.some(x=>{x=x.toLowerCase();return s.includes(x)||(x.length>2&&s.includes(x.slice(0,-1)))})?20:0};
    for(const k of SLOTS){
      if(pin&&pin.slot===k){out[k]=[byId(pin.id)];continue}
      if(k==='outer'&&w==='hot'){out[k]=[];continue}
      const list=clothes.filter(c=>!c.archived&&c.category===PIN_CAT[k]&&(k==='bag'||!offWeather(c,w)));
      out[k]=list.map(c=>({c,v:itemScore(c,t,w)+recJitter(c.id)+hit(c)-(pen?Math.min(1,pen.item(c.id)):0)})).sort((a,b)=>b.v-a.v).slice(0,CAP[k]).map(x=>x.c);
    }
    return out;
  }
  // 긴 변 320px JPEG로 줄여 보낸다(다시 그리므로 촬영 위치 같은 사진 속 정보도 빠진다). 읽지 못한 사진은 글만 보낸다
  async function photo(blob){
    try{
      const im=await blobImage(blob),W=im.naturalWidth||im.width,H=im.naturalHeight||im.height,s=Math.min(1,cfg.edge/Math.max(W,H)),cv=document.createElement('canvas');
      cv.width=Math.max(1,Math.round(W*s));cv.height=Math.max(1,Math.round(H*s));const x=cv.getContext('2d');x.fillStyle='#fff';x.fillRect(0,0,cv.width,cv.height);x.drawImage(im,0,0,cv.width,cv.height);
      const u=cv.toDataURL('image/jpeg',.82);cv.width=cv.height=0;return u.startsWith('data:image/jpeg;base64,')?u.slice(23):null;
    }catch{return null}
  }
  const SYSTEM=`한 사람의 옷장에서 오늘 입을 코디를 골라 주세요. 옷마다 번호와 저장된 정보, 사진이 있습니다.

고르는 법
- 사진을 직접 보고 고릅니다. 저장된 색과 종류는 대략 적은 것이라 사진과 다르면 사진을 따릅니다. 사진에 함께 찍힌 다른 옷과 사람은 보지 않습니다.
- 색의 밝기와 톤, 무늬가 겹치는지, 소재와 두께, 격식, 신발과 하의가 어울리는지를 봅니다.
- 코디는 세 개이고 서로 분위기가 다르게 합니다. 같은 상의나 같은 하의를 두 코디에 쓰지 않습니다. 옷이 모자라면 개수를 줄입니다.
- 입는 사람의 성별, 나이, 체형, 취향을 짐작하지 않습니다.

답의 칸
- outer는 O, top은 T, bottom은 B, shoes는 S, bag은 G로 시작하는 번호만 씁니다. 목록에 있는 번호만 씁니다.
- top과 bottom은 꼭 채웁니다. shoes는 목록에 신발이 있으면 채웁니다. outer와 bag은 필요 없으면 null입니다.
- reason은 왜 어울리는지를 쉬운 존댓말 한 문장(60자 안팎)으로 씁니다. 번호는 쓰지 말고 옷의 색이나 이름으로 부릅니다.`;
  const ID={type:'string'},IDN={type:['string','null']};
  const SCHEMA={type:'object',properties:{looks:{type:'array',items:{type:'object',properties:{outer:IDN,top:ID,bottom:ID,shoes:IDN,bag:IDN,reason:{type:'string'}},required:['outer','top','bottom','shoes','bag','reason'],additionalProperties:false}}},required:['looks'],additionalProperties:false};
  // 최근 사흘 동안 보여 준 상의·하의 조합(이번 후보에 둘 다 있는 것만, 새것부터 12개)
  function recent(aliasOf){
    if(typeof recMemLoad!=='function')return [];const out=[];
    for(const [,byKey] of Object.entries(recMemLoad().days).sort((a,b)=>b[0]<a[0]?-1:1).slice(0,3))for(const e of Object.values(byKey))for(const key of [...e.keys].reverse()){
      const top=clothes.find(c=>key.startsWith(c.id+'|')),a=top&&aliasOf.get(top.id),b=top&&aliasOf.get(clothes.find(c=>key===top.id+'|'+c.id)?.id);if(a&&b&&!out.includes(a+'+'+b))out.push(a+'+'+b);
    }
    return out.slice(0,12);
  }
  async function build(o){
    const cand=candidates(o.T,o.W,o.t,o.ask,o.pin),map=new Map(),aliasOf=new Map(),content=[];
    for(const k of SLOTS)cand[k].forEach((c,i)=>{const a=PRE[k]+(i+1);map.set(a,{slot:k,id:c.id});aliasOf.set(c.id,a)});
    let photos=0;
    for(const [a,{id}] of map){
      const c=byId(id),days=c.lastWorn?Math.floor((Date.now()-c.lastWorn)/864e5):null;
      content.push({type:'text',text:[`${a} ${String(nameOf(c)).slice(0,80)}`,c.category,garmentKind(c),c.color,c.season,formalityLevel(c.formality)===3?'포멀':'캐주얼',c.sleeve||'',days!==null&&days<14?(days<1?'오늘 입음':days+'일 전에 입음'):''].filter(Boolean).join(' · ')});
      const data=o.noPhoto?null:await photo(c.image);if(data){photos++;content.push({type:'image',source:{type:'base64',media_type:'image/jpeg',data}})}
    }
    const L=[`목적: ${PURPOSE[o.t]}`,`날씨: ${WEATHER[o.W]}`];
    if(o.W==='cold'&&cand.outer.length)L.push('추운 날이라 코디마다 아우터를 넣어 주세요. 겨울 아우터 안에는 긴팔을 입습니다.');
    if(o.W!=='cold'&&cand.outer.length)L.push('겨울 아우터 안에는 긴팔만 입습니다.');
    if(!cand.outer.length)L.push('아우터는 null로 둡니다.');
    if(o.pin)L.push(`모든 코디에 ${aliasOf.get(o.pin.id)}을(를) 넣어 주세요. 이 옷은 겹쳐 써도 됩니다.`);
    const rec=recent(aliasOf);if(rec.length)L.push(`최근에 보여 준 상의와 하의 조합이니 되도록 피해 주세요: ${rec.join(', ')}`);
    // 코디 의견과 취향 메모(v7.5, feedback.js). 남긴 것이 없으면 요청이 v7.4와 같다
    const fb=window.FB?FB.forAsk(o.t,o.W):null,no=fb?FB.banned(o.t,o.W).map(p=>{const top=cand.top.find(c=>p.startsWith(c.id+'|')),b=top&&cand.bottom.find(c=>p===top.id+'|'+c.id);return b&&aliasOf.get(top.id)+'+'+aliasOf.get(b.id)}).filter(Boolean).slice(0,FB.LIM.pairs):[];
    if(no.length)L.push(`별로라고 한 상의와 하의 조합이니 고르지 마세요: ${no.join(', ')}`);
    if(fb)L.push(fb.text);
    if(o.ask)L.push(`입을 사람의 부탁(옷을 고르는 데만 참고): ${JSON.stringify(o.ask)}`);
    content.push({type:'text',text:L.join('\n')});
    const schema=fb&&fb.schema?{...SCHEMA,properties:{...SCHEMA.properties,...fb.schema},required:[...SCHEMA.required,...Object.keys(fb.schema)]}:SCHEMA;
    return {map,photos,cand,fb,body:{model:MODEL,max_tokens:cfg.maxTokens,stream:true,system:SYSTEM+(fb?fb.rule:''),messages:[{role:'user',content}],output_config:{effort:cfg.effort,format:{type:'json_schema',schema}}}};
  }
  const guess=(n,fb)=>cost({input_tokens:1500+n*150+(fb?fb.text.length+fb.rule.length:0),output_tokens:cfg.estOut+(fb&&fb.schema?400:0)});

  // ---------- 받은 답 확인 ----------
  const NOPE='별로라고 하신 조합';
  // 돌려주는 값: {combos, bad:[버린 까닭]}. 하나라도 어긋난 코디는 고쳐 쓰지 않고 통째로 버린다
  function check(looks,map,o,hasOuter,hasShoes){
    const combos=[],bad=[],tops=new Set(),bottoms=new Set(),ban=window.FB?FB.ban(o.t??o.T,o.W):null; // 별로라고 한 조합은 클로드가 골라도 뺀다
    for(const l of looks.slice(0,3)){
      const slots={};let why='';
      if(!l||typeof l!=='object'){bad.push('형식이 다름');continue}
      for(const k of SLOTS){
        const a=l[k];if(a===null||a===undefined||a===''){slots[k]=null;continue}
        const m=map.get(String(a)),c=m&&byId(m.id);
        if(!c)why=why||'목록에 없는 옷';else if(m.slot!==k||c.category!==PIN_CAT[k])why=why||'칸이 맞지 않음';else if(c.archived)why=why||'보관한 옷';else slots[k]=c.id;
      }
      if(!why&&(!slots.top||!slots.bottom||(hasShoes&&!slots.shoes)))why='빠진 옷이 있음';
      if(!why&&o.pin&&slots[o.pin.slot]!==o.pin.id)why='고정한 옷이 빠짐';
      if(!why&&((o.W==='cold'&&hasOuter&&!slots.outer)||!comboFits(slots,o.W)))why='날씨에 맞지 않음';
      if(!why&&ban&&ban(slots.top+'|'+slots.bottom))why=NOPE;
      if(!why&&((tops.has(slots.top)&&o.pin?.slot!=='top')||(bottoms.has(slots.bottom)&&o.pin?.slot!=='bottom')))why='겹치는 코디';
      if(why){bad.push(why);continue}
      tops.add(slots.top);bottoms.add(slots.bottom);
      const reason=(typeof l.reason==='string'?l.reason:'').replace(/[TBOSG]\d+/g,a=>{const m=map.get(a),c=m&&byId(m.id);return c?nameOf(c):a}).replace(/\s+/g,' ').trim().slice(0,240);
      combos.push({key:slots.top+'|'+slots.bottom,score:0,kind:'',slots,reason});
    }
    return {combos,bad};
  }

  // ---------- API ----------
  class Fail extends Error{constructor(code){super(code);this.code=code}}
  const MSG={
    nokey:'클로드 키가 없습니다. 더보기의 「클로드 연결」에 키를 넣어 주세요.',
    badkey:'키가 맞지 않습니다. 지워졌거나 잘못 붙여 넣은 키일 수 있으니 더보기의 「클로드 연결」에서 다시 넣어 주세요.',
    cors:'이 키가 속한 계정은 브라우저에서 바로 부르는 것을 막아 두었습니다. 다른 계정의 키가 필요합니다.',
    billing:'클로드 계정에 잔액이 없거나 결제에 문제가 있습니다. Claude Console의 결제 화면을 확인해 주세요.',
    spend:'클로드 계정에 정해 둔 사용 한도에 닿았습니다. Claude Console에서 한도를 확인해 주세요.',
    denied:'이 키로는 추천에 쓰는 모델을 부를 수 없습니다. Claude Console에서 키의 권한을 확인해 주세요.',
    rate:'짧은 시간에 요청이 몰려 클로드가 받지 않았습니다. 1~2분 뒤에 다시 눌러 주세요.',
    busy:'클로드 쪽이 붐비거나 잠시 고장입니다. 몇 분 뒤에 다시 눌러 주세요.',
    request:'클로드가 요청을 받지 않았습니다. 잔액이나 사용 한도에 닿았을 때도 이렇게 나올 수 있으니 Claude Console을 확인해 주세요.',
    big:'보낼 사진이 너무 커서 클로드가 받지 않았습니다.',
    offline:'인터넷에 연결되어 있지 않습니다. 연결한 뒤 다시 눌러 주세요.',
    network:'클로드와 연결이 끊겼습니다. 기다리는 동안 화면을 끄거나 다른 앱으로 옮기면 끊길 수 있습니다.',
    timeout:'답이 너무 늦어 멈췄습니다. 잠시 뒤 다시 눌러 주세요.',
    cut:'답이 도중에 잘려서 쓰지 않았습니다. 다시 누르면 새로 물어봅니다.',
    refusal:'클로드가 이 요청에는 답하지 않았습니다. 부탁을 바꿔 다시 눌러 주세요.',
    format:'클로드의 답이 정해진 모양과 달라 쓰지 않았습니다. 다시 누르면 새로 물어봅니다.',
    limit:'이번 달 한도에 닿아 보내지 않았습니다. 더보기의 「클로드 연결」에서 한도를 바꿀 수 있습니다.',
    noclothes:'이 날씨에 쓸 수 있는 상의와 하의가 모자라 보내지 않았습니다.',
    cancel:'물어보기를 취소했습니다.',
  };
  function codeOf(status,err){
    const type=err?.type||'',msg=String(err?.message||'');
    if(status===401)return msg.startsWith('CORS requests are not allowed')?'cors':'badkey';
    if(status===402||type==='billing_error')return 'billing';
    if(status===403||status===404)return 'denied';
    if(status===413)return 'big';
    if(status===429)return err?.details?.error_code==='enforced_spend_limit_reached'?'spend':'rate';
    if(status>=500||/^(api_error|overloaded_error|timeout_error)$/.test(type))return 'busy';
    if(type==='rate_limit_error')return 'rate';
    return /credit balance/i.test(msg)?'billing':'request'; // 문구가 바뀌어도 request 안내에 잔액·한도를 함께 적어 둔다
  }
  const headers=key=>({'content-type':'application/json','x-api-key':key,'anthropic-version':VERSION,'anthropic-dangerous-direct-browser-access':'true'});
  const FETCH={mode:'cors',credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer'};
  const errorBody=async res=>{try{return (await res.json())?.error}catch{return null}};
  // 한 번 묻는다(다시 시도하지 않음). onUsage로 지금까지의 사용량을 알린다
  async function call(body,key,ctl,onUsage){
    let idle=null,why='';const stop=c=>{why=why||c;ctl.abort()},tick=()=>{clearTimeout(idle);idle=setTimeout(()=>stop('timeout'),cfg.idle)},total=setTimeout(()=>stop('timeout'),cfg.total);
    try{
      tick();let res;
      try{res=await fetch(API+'messages',{...FETCH,method:'POST',headers:headers(key),body:JSON.stringify(body),signal:ctl.signal})}catch(e){if(ctl.signal.aborted)throw e;const f=new Fail('network');f.free=true;throw f} // 응답이 시작되지도 않았으면 닿지 않은 것으로 본다
      if(!res.ok){const f=new Fail(codeOf(res.status,await errorBody(res)));f.free=true;throw f}
      const rd=res.body.getReader(),dec=new TextDecoder();let buf='',text='',usage={},stopReason='',ended=false;
      for(;;){
        const {done,value}=await rd.read();if(done)break;tick();buf+=dec.decode(value,{stream:true}).replace(/\r/g,'');
        for(let i;(i=buf.indexOf('\n\n'))>=0;){
          const data=buf.slice(0,i).split('\n').filter(l=>l.startsWith('data:')).map(l=>l.slice(5)).join('\n');buf=buf.slice(i+2);if(!data)continue;
          let ev;try{ev=JSON.parse(data)}catch{throw new Fail('format')}
          if(ev.type==='message_start'){usage={...ev.message?.usage};onUsage(usage)}
          else if(ev.type==='content_block_start'&&ev.content_block?.type==='text')text='';
          else if(ev.type==='content_block_delta'&&ev.delta?.type==='text_delta')text+=ev.delta.text;
          else if(ev.type==='message_delta'){stopReason=ev.delta?.stop_reason||stopReason;for(const [k,v] of Object.entries(ev.usage||{}))if(typeof v==='number')usage[k]=v;onUsage(usage,true)}
          else if(ev.type==='message_stop')ended=true;
          else if(ev.type==='error')throw new Fail(codeOf(0,ev.error));
        }
      }
      if(!ended)throw new Fail('network');
      if(stopReason==='max_tokens'||stopReason==='model_context_window_exceeded')throw new Fail('cut');
      if(stopReason==='refusal')throw new Fail('refusal');
      if(stopReason!=='end_turn')throw new Fail('format');
      let out;try{out=JSON.parse(text)}catch{throw new Fail('format')}
      if(!out||!Array.isArray(out.looks))throw new Fail('format');
      return out;
    }catch(e){
      if(e instanceof Fail)throw e;
      if(ctl.signal.aborted)throw new Fail(why||'cancel');
      throw new Fail('network'); // 원래 오류 글은 화면·기록에 남기지 않는다
    }finally{clearTimeout(idle);clearTimeout(total)}
  }

  // ---------- 물어보기 ----------
  let job=null;
  const say=(text,warn,more)=>{const m=$('claMsg');if(!m)return;m.className='small'+(warn?' warn':'');m.textContent=text;if(more){m.append(' ');const b=document.createElement('button');b.type='button';b.className='clalink';b.textContent='클로드 연결 열기';b.onclick=openCard;m.append(b)}};
  function openCard(){showPage('more');const c=$('claCard');if(c)c.scrollIntoView({block:'start',behavior:'instant'})}
  async function ask(){
    if(job)return;const key=get(K.key);
    if(!key)return say(MSG.nokey,true,true);
    if(navigator.onLine===false)return say(MSG.offline,true);
    const pinItem=checkRecPin(),t=+$('occasion').value,w=$('weather').value,pc=pinItem?pinContext(pinItem,t,w):{t,w,note:''};
    const o={t,w,T:pc.t,W:pc.w,pin:recPin?{...recPin}:null,ask:$('claAsk').value.replace(/\s+/g,' ').trim().slice(0,200)};
    const ctl=new AbortController(),me=job={ctl,at:Date.now()};let est=0,mon=month(),sent=false,seen=null,final=false;busy(true);say('');
    try{
      const req=await build(o);if(ctl.signal.aborted)throw new Fail('cancel');
      if(!req.cand.top.length||!req.cand.bottom.length)throw new Fail('noclothes');
      est=guess(req.photos,req.fb);if(used().usd+est>limit())throw new Fail('limit');
      charge(mon,1,est);sent=true;
      const out=await call(req.body,key,ctl,(u,f)=>{seen=u;final=!!f});
      if(req.fb&&req.fb.schema)try{FB.absorb(out,req.fb.refs)}catch{console.warn('취향 메모를 정리하지 못했습니다')} // 메모가 잘못되어도 코디는 보여 준다
      const r=check(out.looks,req.map,o,req.cand.outer.length>0,req.cand.shoes.length>0);
      if(!r.combos.length){if($('recommend').classList.contains('active')||!$('result').children.length)recommend();say(`클로드가 고른 코디를 쓸 수 없어 앱의 추천을 보여 드립니다(${[...new Set(r.bad)].join(', ')||'답이 비어 있음'}).`,true);return}
      const last={v:1,at:Date.now(),day:recDay(),t,w,T:o.T,W:o.W,pin:o.pin,ask:o.ask,note:pc.note,dropped:r.bad.filter(x=>x!==NOPE).length,nope:r.bad.filter(x=>x===NOPE).length,shown:false,looks:r.combos.map(c=>({slots:c.slots,reason:c.reason}))};
      put(K.last,JSON.stringify(last));remember(t,w,r.combos);
      const here=$('recommend').classList.contains('active')&&+$('occasion').value===t&&$('weather').value===w&&(recPin?.id??null)===(o.pin?.id??null);
      if(here)show(last);else{renderLast();toast('클로드의 답이 왔습니다','보기',()=>openLast())}
    }catch(e){
      const code=e instanceof Fail?e.code:'format';if(!(e instanceof Fail))console.warn('클로드 답을 처리하지 못했습니다');
      if(sent&&e.free){charge(mon,-1,-est);sent=false} // 받지 않은 요청은 요금이 없다
      say(MSG[code]+(sent&&code==='cancel'?' 이미 보낸 만큼은 요금이 들 수 있어 어림 금액에 넣었습니다.':''),code!=='cancel',['nokey','badkey','limit'].includes(code));
      if($('recommend').classList.contains('active')&&!$('result').children.length)restoreRecommendation();
      if($('recommend').classList.contains('active')&&!$('result').children.length)recommend();
    }finally{
      if(sent&&seen)charge(mon,0,final?cost(seen)-est:Math.max(0,cost(seen)-est)); // 끝까지 받았으면 실제 값으로, 끊겼으면 어림값 아래로 내리지 않는다
      if(job===me){job=null;busy(false)}
    }
  }
  let timer=null;
  function busy(on){
    const b=$('claGo'),p=$('claWait');if(!b||!p)return;b.disabled=on;b.setAttribute('aria-busy',String(on));p.hidden=!on;clearInterval(timer);
    if(on){const at=Date.now(),s=$('claSec'),f=()=>{s.textContent=Math.floor((Date.now()-at)/1000)+'초'};f();timer=setInterval(f,1000)}
  }
  // 본 조합 기억에 더한다(다음 추천이 피하게). 앱 추천의 마지막 화면(last)은 건드리지 않는다
  function remember(t,w,combos){
    try{
      const m=recMemLoad(),d=m.days[recDay()]=m.days[recDay()]||{},e=d[t+'|'+w]=d[t+'|'+w]||{keys:[],items:[],last:[]};
      for(const c of combos){if(!recPin&&!e.keys.includes(c.key))e.keys.push(c.key);recSeen.add(c.key);recAvoid.tops.add(c.slots.top);recAvoid.bottoms.add(c.slots.bottom);for(const id of Object.values(c.slots))if(id&&!recPin&&!e.items.includes(id))e.items.push(id);for(const k of ['outer','shoes','bag'])if(c.slots[k])recAvoid.items.add(c.slots[k])}
      if(!recPin)recMemSave(m);
    }catch(e){console.warn('추천 기억을 저장하지 못했습니다')}
  }

  // ---------- 마지막 답 ----------
  function readLast(){
    const l=json(K.last);if(!l||l.v!==1||!Array.isArray(l.looks)||!PURPOSE[l.t]||!WEATHER[l.w]||!WEATHER[l.W])return null;
    const ok=s=>s&&typeof s==='object'&&s.top&&s.bottom&&SLOTS.every(k=>{const id=s[k];if(id===null||id===undefined)return true;const c=byId(id);return !!c&&!c.archived&&c.category===PIN_CAT[k]})&&comboFits(s,l.W);
    const looks=l.looks.filter(x=>x&&ok(x.slots)&&!(window.FB&&FB.stale(l.t,l.W,x.slots)));return looks.length?{...l,looks}:null;
  }
  function show(l){
    say('');const d=new Date(l.at),gone=(l.dropped||0),head=`클로드가 옷 사진을 보고 고른 코디 ${l.looks.length}개입니다. ${d.getMonth()+1}월 ${d.getDate()}일 · ${PURPOSE[l.t]} · ${WEATHER[l.w]}${l.ask?` · 부탁: ${l.ask}`:''}`;
    renderRecommendations(l.T,l.W,l.looks.map(x=>({key:x.slots.top+'|'+x.slots.bottom,score:0,kind:'',slots:x.slots,reason:typeof x.reason==='string'?x.reason:''})),[l.note,gone?`옷장이나 날씨와 맞지 않는 코디 ${gone}개는 뺐습니다.`:'',l.nope?`별로라고 하신 조합 ${+l.nope}개는 뺐습니다.`:''].filter(Boolean).join(' '),{head});
    const raw=json(K.last);if(raw&&raw.at===l.at&&!raw.shown){raw.shown=true;put(K.last,JSON.stringify(raw))}renderLast();
  }
  function hide(){const l=json(K.last);if(l&&l.shown){l.shown=false;put(K.last,JSON.stringify(l))}renderLast()}
  // 추천 탭을 다시 열었을 때: 오늘 같은 목적·날씨로 보던 답이면 그대로 보여 준다(요금 없음)
  function restore(){renderLast();const l=readLast();if(!l||!l.shown||l.day!==recDay()||String(l.t)!==$('occasion').value||l.w!==$('weather').value||(l.pin?.id??null)!==(recPin?.id??null))return false;show(l);return true}
  function openLast(){
    const l=readLast();if(!l){renderLast();return say('그때 고른 옷이 없어졌거나 별로라고 하신 조합이라 다시 보여 줄 수 없습니다.',true)}
    if(!$('recommend').classList.contains('active'))showPage('recommend');
    $('occasion').value=String(l.t);$('weather').value=l.w;saveRecPrefs();syncRecChips();recPin=l.pin&&byId(l.pin.id)&&!byId(l.pin.id).archived?{...l.pin}:null;show(l);
  }
  function renderLast(){const b=$('claLast');if(!b)return;const l=json(K.last);b.hidden=!l||!!l.shown;if(l){const d=new Date(l.at);b.textContent=`${d.getMonth()+1}월 ${d.getDate()}일에 받은 답 다시 보기`}}

  // ---------- 더보기: 클로드 연결 ----------
  const KEY_RE=/^sk-ant-(?!admin)[A-Za-z0-9_-]{20,}$/;
  const note=(t,warn)=>{const n=$('claNote');if(n){n.className='small'+(warn?' warn':'');n.textContent=t}};
  function renderCard(){
    const box=$('claCard');if(!box)return;const key=get(K.key),u=used();
    $('claKeyRow').hidden=!!key;$('claHasRow').hidden=!key;$('claState').textContent=key?`이 기기에 키가 있습니다(끝 네 자리 ${key.slice(-4)}).`:'아직 키가 없습니다.';
    $('claUse').textContent=`이번 달 ${u.n}번 · 약 ${usd(u.usd)}`;const li=$('claLimit');if(document.activeElement!==li)li.value=String(limit());
  }
  function saveKey(){
    const i=$('claKey'),v=i.value.trim();i.value='';
    if(!v)return note('키를 붙여 넣어 주세요.',true);
    if(!KEY_RE.test(v))return note('키 모양이 아닙니다. Claude Console에서 만든, sk-ant-로 시작하는 키를 붙여 넣어 주세요.',true);
    if(!put(K.key,v))return note('이 기기에 저장하지 못했습니다. 저장 공간이나 개인정보 보호 모드를 확인해 주세요.',true);
    renderCard();note('키를 저장했습니다. 「연결 확인」을 눌러 보세요.');
  }
  function removeKey(){if(!confirm('이 기기에서 클로드 키를 지울까요?'))return;if(job)job.ctl.abort();drop(K.key);renderCard();note('키를 지웠습니다. 이 키를 더 쓰지 않으려면 Claude Console에서도 지워 주세요.')}
  let testing=false;
  // 모델 정보만 읽는다. 옷 사진을 보내지 않고 요금도 없다
  async function test(){
    if(testing)return;const key=get(K.key);if(!key)return note(MSG.nokey,true);if(navigator.onLine===false)return note(MSG.offline,true);
    testing=true;note('확인하고 있습니다…');const ctl=new AbortController();let late=false;const tm=setTimeout(()=>{late=true;ctl.abort()},Math.min(cfg.idle,20000));
    try{const res=await fetch(API+'models/'+MODEL,{...FETCH,headers:headers(key),signal:ctl.signal});if(res.ok)note('연결되었습니다. 잔액은 실제로 물어볼 때 확인됩니다.');else note(MSG[codeOf(res.status,await errorBody(res))],true)}
    catch{note(late?MSG.timeout:MSG.network,true)}finally{clearTimeout(tm);testing=false}
  }
  function setLimit(){const v=parseFloat($('claLimit').value);if(!(v>=0&&v<=1000)){$('claLimit').value=String(limit());return note('한도는 0에서 1000 사이의 달러로 적어 주세요.',true)}put(K.limit,String(v));renderCard();note(`이번 달 한도를 ${usd(v)}로 정했습니다.`)}

  function install(){
    const go=$('recGo');if(go&&!$('claBox')){
      const b=document.createElement('div');b.id='claBox';
      b.innerHTML=`<label for="claAsk">클로드에게 부탁할 말 <span>비워도 됩니다</span></label><input id="claAsk" type="text" maxlength="200" autocomplete="off" enterkeyhint="done" placeholder="예: 많이 걸어요, 밝은 색으로"><button type="button" id="claGo" class="secondary">클로드에게 물어보기</button><div id="claWait" hidden><span role="status">옷 사진을 보고 고르는 중입니다</span> <b id="claSec" aria-hidden="true"></b><button type="button" id="claStop" class="clalink">취소</button></div><p id="claMsg" class="small" role="status"></p><button type="button" id="claLast" class="clalink" hidden></button>`;
      go.after(b);$('claGo').onclick=ask;$('claStop').onclick=()=>job&&job.ctl.abort();$('claLast').onclick=openLast;
    }
    const bk=$('backupBox')?.closest('.card');if(bk&&!$('claCard')){
      const c=document.createElement('div');c.className='card';c.id='claCard';
      c.innerHTML=`<h2>클로드 연결</h2><p class="small">추천 탭에서 「클로드에게 물어보기」를 누르면 후보 옷의 사진과 정보, 고른 목적·날씨, 부탁, 그동안 남긴 코디 의견과 취향 메모가 Anthropic으로 가고 그곳에 30일 보관됩니다. 누를 때마다 요금이 들고, 한 번에 약 $0.03~0.07입니다.</p><p id="claState"></p><div id="claKeyRow"><label for="claKey">API 키</label><input id="claKey" type="password" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="sk-ant-…"><button type="button" id="claSave">키 저장</button></div><div id="claHasRow" class="row"><button type="button" id="claTest" class="secondary">연결 확인</button><button type="button" id="claDel" class="secondary">키 지우기</button></div><p id="claNote" class="small" role="status"></p><div class="claline"><span>쓴 횟수와 어림 요금</span><b id="claUse"></b></div><div class="claline"><label for="claLimit">한 달 한도(달러)</label><input id="claLimit" type="number" inputmode="decimal" min="0" max="1000" step="0.5"></div><p class="small">한도에 닿으면 보내지 않습니다. 키는 이 기기에만 있고 백업 파일에 들어가지 않습니다. 정확한 요금은 Claude Console에 나옵니다.</p>`;
      bk.before(c);$('claSave').onclick=saveKey;$('claTest').onclick=test;$('claDel').onclick=removeKey;$('claLimit').onchange=setLimit;
    }
    if(window.FB)try{FB.install()}catch{console.warn('내 취향 칸을 준비하지 못했습니다')}
    renderCard();renderLast();
  }
  window.CLA={ask,restore,hide,active:()=>!!json(K.last)?.shown,openLast,renderCard,cfg,_t:{build,check,candidates,cost,used,limit}};
  try{install()}catch(e){console.warn('클로드 물어보기를 준비하지 못했습니다')}
})();
