import {firebaseConfig} from './stats-config.js';
const status=document.getElementById('vyrStatsStatus');
const ids=['vyrTotal','vyrOnline','vyrToday','vyrConverted'];
let pending=0, recordConversion=null;
window.addEventListener('vyr:converted',()=>{if(recordConversion)recordConversion();else pending++;});
const day=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Riyadh',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date()).filter(x=>x.type!=='literal').reduce((a,x)=>(a[x.type]=x.value,a),{});
const dayKey=()=>{const d=day();return `${d.year}-${d.month}-${d.day}`;};
async function start(){
 if(!firebaseConfig.apiKey||!firebaseConfig.databaseURL){status.textContent='الإحصائيات بانتظار ربط قاعدة البيانات';return;}
 const [app,auth,db]=await Promise.all(['app','auth','database'].map(x=>import(`https://www.gstatic.com/firebasejs/10.14.1/firebase-${x}.js`)));
 const instance=app.initializeApp(firebaseConfig), a=auth.getAuth(instance), database=db.getDatabase(instance);
 await auth.setPersistence(a,auth.browserLocalPersistence);
 await a.authStateReady(); if(!a.currentUser)await auth.signInAnonymously(a);
 const root=db.ref(database,'vyrStats'), own=db.child(root,a.currentUser.uid);
 const increment=(path)=>db.runTransaction(db.child(own,path),n=>(n||0)+1);
 recordConversion=()=>increment('converted').catch(()=>{status.textContent='تعذر تحديث الإحصائيات';});
 while(pending>0){pending--;recordConversion();}
 const visit=async()=>{await Promise.all([increment('visits'),increment('days/'+dayKey())]);};
 await visit();
 const beat=()=>{if(!document.hidden)db.set(db.child(own,'lastSeen'),db.serverTimestamp()).catch(()=>{});};
 beat();setInterval(beat,30000);document.addEventListener('visibilitychange',beat);
 let data={};let offset=0;
 const render=()=>{let total=0,online=0,today=0,converted=0;const now=Date.now()+offset;for(const r of Object.values(data)){total+=r.visits||0;today+=r.days?.[dayKey()]||0;converted+=r.converted||0;if(r.lastSeen>now-90000&&r.lastSeen<=now+5000)online++;} [total,online,today,converted].forEach((n,i)=>document.getElementById(ids[i]).textContent=n.toLocaleString('en-US'));};
 db.onValue(db.ref(database,'.info/serverTimeOffset'),s=>{offset=s.val()||0;render();});
 db.onValue(root,s=>{data=s.val()||{};render();status.textContent='تحديث تلقائي • المتواجدون تقدير لآخر 90 ثانية';},()=>{status.textContent='تعذر قراءة الإحصائيات';});setInterval(render,15000);
}
start().catch(()=>{status.textContent='تعذر الاتصال بالإحصائيات • التحويل يعمل بشكل مستقل';});
