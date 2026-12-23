{
const $=id=>document.getElementById(id);
const msg=(t,k)=>{const m=$('msg');m.textContent=t;m.className='msg show '+k};
const dlg=$('req');
$('reqBtn').addEventListener('click',()=>{if(dlg.showModal)dlg.showModal()});
$('reqOk').addEventListener('click',()=>dlg.close());
let seen=false;try{seen=localStorage.getItem('vyr_req_seen')==='1'}catch(e){}
if(!seen&&dlg.showModal)dlg.showModal();
dlg.addEventListener('close',()=>{try{localStorage.setItem('vyr_req_seen','1')}catch(e){}});

// In-app browsers (Instagram, TikTok, Snapchat, Facebook...) have a broken file
// picker and no "Save Video" in the share sheet: ask to open the page in the browser.
const UA=navigator.userAgent||'';
const IOS=/iPhone|iPad|iPod/.test(UA),OTHER=/CriOS|FxiOS|EdgiOS|OPiOS/.test(UA);
const inApp=/Instagram|FBAN|FBAV|FB_IAB|FBIOS|Snapchat|musical_ly|trill_|BytedanceWebview|ByteLocale|ByteFullLocale|TikTok|Twitter|LinkedInApp|Line\/|GSA\//i.test(UA)
 // Any app's built-in browser on iPhone lacks the "Safari/" token; on Android it has "; wv)".
 ||(IOS&&!OTHER&&!/Safari\//.test(UA))||/Android/.test(UA)&&/; wv\)/.test(UA);
if(inApp){
 // Apps like TikTok block links that open another app, so copy the link instead.
 const url=new URL('./',location.href).href,b=$('copyUrl');
 const br=IOS?'Safari':'Chrome';
 if(!IOS)for(const e of $('inapp').querySelectorAll('b,small'))e.textContent=e.textContent.replace('Safari',br);
 const done=()=>{b.textContent='تم النسخ ✓ الصقه في '+br};
 b.onclick=()=>{
  const old=()=>{const t=document.createElement('textarea');t.value=url;t.readOnly=true;t.style.cssText='position:fixed;top:0;opacity:0';
   document.body.appendChild(t);t.select();t.setSelectionRange(0,url.length);let ok=false;try{ok=document.execCommand('copy')}catch(e){}t.remove();
   ok?done():b.textContent=url};
  navigator.clipboard&&navigator.clipboard.writeText?navigator.clipboard.writeText(url).then(done,old):old();
 };
 $('inapp').classList.remove('hidden');
}

let src=null,job=null,selection=0,previewURL=null,downloadURL=null,timer=null,started=0;
const finishTimer=()=>{clearInterval(timer);timer=null;$('cancelJob').hidden=true};
const resetExtras=()=>{finishTimer();$('extras').hidden=true;$('downloadJob').hidden=true;$('elapsed').textContent='';$('localPreview').pause();$('localPreview').removeAttribute('src');$('localPreview').load();$('localPreview').hidden=true;$('previewBtn').textContent='معاينة المقطع الأصلي';if(previewURL)URL.revokeObjectURL(previewURL);if(downloadURL)URL.revokeObjectURL(downloadURL);previewURL=downloadURL=null;};
$('previewBtn').onclick=()=>{if(!src)return;const v=$('localPreview');if(!v.hidden){v.pause();v.hidden=true;$('previewBtn').textContent='معاينة المقطع الأصلي';return}if(!previewURL){previewURL=URL.createObjectURL(src.f);v.src=previewURL}v.hidden=false;$('previewBtn').textContent='إخفاء المعاينة';};
$('downloadJob').onclick=()=>{if(!job)return;if(!downloadURL)downloadURL=URL.createObjectURL(job);const a=document.createElement('a');a.href=downloadURL;a.download=job.name;document.body.append(a);a.click();a.remove();};
$('cancelJob').onclick=()=>{selection++;stopWorker();job=null;finishTimer();prog(-1);$('go').disabled=true;$('elapsed').textContent='تم الإلغاء';msg('تم إلغاء التحويل. اختر المقطع مرة أخرى للبدء.','warn');};

async function bytes(f,a,b){return new Uint8Array(await f.slice(a,b).arrayBuffer())}

async function topBoxes(f){
 const out=[];let o=0;
 while(o+8<=f.size){
  if(out.length>=10000)throw new Error('bad');
  const h=await bytes(f,o,o+16),v=new DataView(h.buffer);
  let sz=v.getUint32(0),hd=8;const t=String.fromCharCode(...h.slice(4,8));
  if(sz===1){sz=Number(v.getBigUint64(8));hd=16}
  if(sz===0)sz=f.size-o;
  if(sz<hd)throw new Error('bad');
  out.push({t,o,sz,hd});o+=sz;
 }
 return out;
}

function kids(d,o,e){
 const r=[];
 while(o+8<=e){
  let sz=d.getUint32(o),hd=8;const t=String.fromCharCode(d.getUint8(o+4),d.getUint8(o+5),d.getUint8(o+6),d.getUint8(o+7));
  if(sz===1){sz=Number(d.getBigUint64(o+8));hd=16}
  if(sz===0)sz=e-o;
  r.push({t,o,p:o+hd,e:o+sz});o+=sz;
 }
 return r;
}
const one=(d,b,t)=>kids(d,b.p,b.e).find(x=>x.t===t);

function dur(d,at,v){return v?Number(d.getBigUint64(at)):d.getUint32(at)}

function analyse(d,moov){
 const info={w:0,h:0,fps:0,sec:0,video:false};
 for(const tk of kids(d,moov.p,moov.e).filter(x=>x.t==='trak')){
  const md=one(d,tk,'mdia');const hd=one(d,md,'hdlr');const type=String.fromCharCode(...new Uint8Array(d.buffer,hd.p+8,4));
  if(type!=='vide'||info.video)continue;
  const mh=one(d,md,'mdhd'),v=d.getUint8(mh.p);
  const ts=d.getUint32(mh.p+(v?20:12)),du=dur(d,mh.p+(v?24:16),v);
  const stsz=one(d,one(d,one(d,md,'minf'),'stbl'),'stsz');const n=d.getUint32(stsz.p+8);
  const th=one(d,tk,'tkhd');
  info.w=Math.round(d.getUint32(th.e-8)/65536);info.h=Math.round(d.getUint32(th.e-4)/65536);
  if(d.getInt32(th.e-44)===0&&d.getInt32(th.e-40)!==0)[info.w,info.h]=[info.h,info.w];
  info.sec=ts?du/ts:0;info.fps=info.sec&&n?n/info.sec:0;info.video=true;
 }
 if(!info.video)throw new Error('novideo');
 return info;
}

const size=b=>b>=1073741824?(b/1073741824).toFixed(2)+' GB':(b/1048576).toFixed(b<10485760?1:0)+' MB';
const prog=v=>{$('prog').classList.toggle('hidden',v<0);if(v>=0){const p=Math.round(v*100);$('progF').style.width=p+'%';$('progT').textContent=p+'%'}};
const fmt=s=>{s=Math.round(s);return Math.floor(s/60)+':'+String(s%60).padStart(2,'0')};
const ERR={novideo:'ما لقيت فيديو داخل هذا الملف.',bad:'الملف تالف أو ليس فيديو MP4/MOV.'};

// The converter runs only while a clip is being prepared, then it is closed so the
// page keeps almost no memory (iOS reloads pages that use a lot in the background).
let wk=null;
const stopWorker=()=>{if(wk){wk.terminate();wk=null}};
const newWorker=()=>{stopWorker();wk=new Worker('conv/worker.js?v=20');return wk};

$('file').addEventListener('click',e=>{e.target.value=''});
$('file').addEventListener('change',async e=>{
 const f=e.target.files[0];const ticket=++selection;stopWorker();resetExtras();job=null;src=null;$('info').classList.add('hidden');prog(-1);
 if(!f)return;
 $('pickL').classList.add('has');$('fName').textContent=f.name;$('fSize').textContent='\u2066'+size(f.size)+'\u2069';msg('أقرأ المقطع…','ok');
 let info;
 try{
  const boxes=await topBoxes(f);const mb=boxes.find(b=>b.t==='moov');
  if(!mb||mb.sz>268435456)throw new Error('bad');
  const d=new DataView((await bytes(f,mb.o,mb.o+mb.sz)).buffer);
  info=analyse(d,{t:'moov',o:0,p:mb.hd,e:mb.sz});
 }catch(err){if(ticket!==selection)return;msg(ERR[err.message]||'ما قدرت أقرأ هذا الملف. تأكد إنه فيديو MP4 أو MOV.','err');return}
 if(ticket!==selection)return;
 src={f,info};$('extras').hidden=false;$('bitrate').textContent=info.sec?'معدل البت التقريبي للملف: '+(f.size*8/info.sec/1e6).toFixed(2)+' Mbps':'';
 started=Date.now();$('cancelJob').hidden=false;timer=setInterval(()=>{$('elapsed').textContent='الوقت المنقضي: '+fmt((Date.now()-started)/1000)},500);
 $('sRes').textContent=info.w+'×'+info.h;
 $('sFps').textContent=info.fps?Math.round(info.fps):'–';
 $('sDur').textContent=info.sec?fmt(info.sec):'–';
 $('sOut').textContent=info.sec?fmt(info.sec*2):'–';
 $('info').classList.remove('hidden');
 $('go').disabled=true;
 msg('أجهّز المقطع…','ok');prog(0);
 const me=src,w=newWorker();
 w.onmessage=ev=>{
  if(src!==me)return;
  const r=ev.data;
  if(r.progress!==undefined){prog(r.progress);return}
  stopWorker();finishTimer();prog(-1);
  if(r.error){msg('ما قدرت أحوّل هذا المقطع. جرّب المقطع الأصلي من الكاميرا.','err');return}
  const name=f.name.replace(/\.[^.]+$/,'')+'_VYR.mp4';
  job=new File([r.blob],name,{type:'video/mp4'});
  window.dispatchEvent(new Event('vyr:converted'));
  $('go').disabled=false;$('downloadJob').hidden=false;$('elapsed').textContent='اكتمل التحويل خلال '+fmt((Date.now()-started)/1000);
  if(info.fps&&info.fps<50)msg('مقطعك '+Math.round(info.fps)+' إطار. الفائدة تجي من مقطع 60 إطار.','warn');
  else msg('جاهز.','ok');
 };
 w.onerror=()=>{if(src===me){stopWorker();finishTimer();prog(-1);msg('صار خطأ أثناء التحويل. حدّث الصفحة وجرّب مرة ثانية.','err')}};
 w.postMessage({file:f});
});

$('go').addEventListener('click',async()=>{
 if(!src)return;
 if(!job){msg('لحظة، المقطع يتجهّز…','ok');return}
 if(!(navigator.canShare&&navigator.canShare({files:[job]}))){$('downloadJob').click();msg('تم طلب تحميل الملف. تحقق من التنزيلات.','ok');return}
 try{await navigator.share({files:[job]});msg('تم ✓','ok')}
 catch(e){msg(e.name==='AbortError'?'ما انحفظ. اضغط "حوّل واحفظ" مرة ثانية. إذا ما طلع لك "حفظ الفيديو"، فضّي مساحة في جوالك.':'ما قدر يحفظ. فضّي مساحة في جوالك وجرّب مرة ثانية.','warn')}
});
}
