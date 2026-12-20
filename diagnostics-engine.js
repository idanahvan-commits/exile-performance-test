(function engine(){
'use strict';
const cfg=window.KPD_CONFIG||{};
const VERSION='V1', STORE='kingdom-performance-diagnostics-v1';
let adapter=null, latest={}, all=[], lastFrame=0, lastSeen=0, session=null, results=[], motion=null, phase=null, status='ממתינים לטעינת העולם…', sourceReady=false, expanded=false, elements={}, lastPaint=0;
const fmt=(n,d=0)=>Number.isFinite(n)?Number(n).toFixed(d):'—';
const mean=a=>a.length?a.reduce((x,y)=>x+y,0)/a.length:null;
const quant=(a,q)=>a.length?[...a].sort((x,y)=>x-y)[Math.min(a.length-1,Math.ceil(a.length*q)-1)]:null;
function summarize(samples){
 const f=samples.map(s=>s.delta).filter(n=>n>0), m=mean(f);
 const valid=k=>samples.map(s=>s[k]).filter(Number.isFinite);
 return {frames:f.length,fps:m?1000/m:null,p95:quant(f,.95),slow:f.filter(n=>n>50).length, cpu:mean(valid('cpu')),gpu:mean(valid('gpu')),draws:mean(valid('draws')),triangles:mean(valid('triangles')),width:quant(valid('width'),.5),height:quant(valid('height'),.5),shadows:samples.find(s=>s.shadows!==undefined)?.shadows};
}
function safeStorage(){
 try{return JSON.parse(localStorage.getItem(STORE)||'{}')||{};}catch{return {};}
}
function persist(){
 try{
  const saved=safeStorage();
  saved[cfg.world]={world:cfg.world,title:cfg.title,source:cfg.source,version:VERSION,date:new Date().toISOString(),results,motion};
  localStorage.setItem(STORE,JSON.stringify(saved));
 }catch{}
}
function loadSaved(){
 const s=safeStorage()[cfg.world];
 if(s&&s.source===cfg.source){results=Array.isArray(s.results)?s.results:[];motion=s.motion||null;}
}
function resetSamples(){lastFrame=0;all=[];}
function stop(msg='הבדיקה הופסקה. האיכות הרגילה הוחזרה.'){
 if(adapter)try{adapter.setMode('base');}catch(e){console.warn(e);}
 session=null;phase=null;resetSamples();status=msg;paint(true);
}
function finishPhase(){
 const data=summarize(phase.samples);
 if(data.frames<5){stop('לא התקבלו מספיק פריימים. נסו שוב לאחר שהעולם נטען.');return;}
 if(session.kind==='motion'){
  motion={name:'תנועה – איכות רגילה',key:'motion',...data};
  persist();stop('מדידת התנועה הסתיימה. אפשר להעתיק את הדוח.');return;
 }
 results.push({name:phase.name,key:phase.key,...data});
 session.index++;
 if(session.index>=session.plan.length){persist();stop('האבחון הסתיים. כל ההגדרות הוחזרו לאיכות הרגילה.');return;}
 beginPhase();
}
function beginPhase(){
 phase={...session.plan[session.index],started:performance.now(),samples:[]};
 try{adapter.setMode(phase.key);}catch(e){console.warn(e);stop('לא ניתן היה להפעיל את מצב הבדיקה. האיכות הרגילה הוחזרה.');return;}
 resetSamples();paint(true);
}
function start(kind){
 if(!adapter||!sourceReady||session)return;
 if(kind==='motion'){
  session={kind,index:0,plan:[{key:'base',name:'תנועה – איכות רגילה',warm:1500,duration:12000}]};
 }else{
  results=[];
  const plan=[{key:'base',name:'איכות רגילה (בסיס)',warm:2000,duration:5500},{key:'pixels',name:'רזולוציה 65%',warm:2000,duration:5500}];
  if(adapter.type==='three'){
   if(adapter.shadows())plan.push({key:'shadows',name:'צללים כבויים זמנית',warm:3000,duration:5500});
   plan.push({key:'loop',name:'לולאה ללא ציור',warm:1000,duration:5000});
  }else{
   plan.push({key:'tiny',name:'רזולוציה 40%',warm:2000,duration:5500});
   plan.push({key:'culling',name:'סינון מחוץ למסך כבוי',warm:2000,duration:5500});
  }
  session={kind,index:0,plan};
 }
 expanded=true;beginPhase();
}
function sample(data){
 const now=performance.now();if(document.hidden)return;
 sourceReady=true;lastSeen=now;
 const delta=lastFrame?now-lastFrame:null;lastFrame=now;
 latest={...latest,...data};
 if(delta!==null&&delta>0){
  const row={...data,delta,time:now};
  all.push(row);while(all.length&&all[0].time<now-2400)all.shift();
  if(session&&phase&&now-phase.started>=phase.warm)phase.samples.push(row);
 }
 if(session&&phase&&now-phase.started>=phase.warm+phase.duration){finishPhase();return;}
 if(now-lastPaint>800)paint();
}
function gpuTimer(gl){
 let ext=null,is2=false,query=null,last=0,busy=false,tag='';
 try{ext=gl.getExtension('EXT_disjoint_timer_query_webgl2');is2=!!ext;if(!ext)ext=gl.getExtension('EXT_disjoint_timer_query');}catch{}
 function clear(){try{if(query){if(is2)gl.deleteQuery(query);else ext.deleteQueryEXT(query);}}catch{}query=null;}
 return {
  poll(current){
   if(!query||busy||!ext)return null;
   try{
    if(gl.getParameter(ext.GPU_DISJOINT_EXT)){clear();return null;}
    const ready=is2?gl.getQueryParameter(query,gl.QUERY_RESULT_AVAILABLE):ext.getQueryObjectEXT(query,ext.QUERY_RESULT_AVAILABLE_EXT);
    if(!ready)return null;
    const ns=is2?gl.getQueryParameter(query,gl.QUERY_RESULT):ext.getQueryObjectEXT(query,ext.QUERY_RESULT_EXT);
    clear();return current===tag&&Number.isFinite(ns)?ns/1e6:null;
   }catch{clear();ext=null;return null;}
  },
  begin(now,mode){
   if(!ext||query||now-last<500)return false;
   try{query=is2?gl.createQuery():ext.createQueryEXT();if(!query)return false;
    if(is2)gl.beginQuery(ext.TIME_ELAPSED_EXT,query);else ext.beginQueryEXT(ext.TIME_ELAPSED_EXT,query);
    busy=true;last=now;tag=mode;return true;
   }catch{clear();ext=null;busy=false;return false;}
  },
  end(){if(!busy)return;try{if(is2)gl.endQuery(ext.TIME_ELAPSED_EXT);else ext.endQueryEXT(ext.TIME_ELAPSED_EXT);}catch{clear();ext=null;}busy=false;}
 };
}
function rendererName(gl){
 try{const ext=gl.getExtension('WEBGL_debug_renderer_info');return ext?String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)):String(gl.getParameter(gl.RENDERER));}catch{return 'לא זמין';}
}
function attachThree(renderer,scene){
 if(adapter)return;
 const original=renderer.render;
 const gl=renderer.getContext(), gpu=gpuTimer(gl), name=rendererName(gl);
 let mode='base', saved=null,lastCount=0,counts={};
 function setMode(key){
  if(mode==='pixels'&&saved)renderer.setPixelRatio(saved.ratio);
  if(mode==='shadows'&&saved){renderer.shadowMap.enabled=saved.shadows;renderer.shadowMap.needsUpdate=true;}
  mode=key;
  saved={ratio:renderer.getPixelRatio(),shadows:renderer.shadowMap.enabled};
  if(key==='pixels')renderer.setPixelRatio(saved.ratio*.65);
  if(key==='shadows')renderer.shadowMap.enabled=false;
 }
 adapter={type:'three',setMode,shadows:()=>renderer.shadowMap.enabled,scope:'זמן CPU של קריאת הרינדור (לא כולל כל לוגיקת המשחק)'};
 renderer.render=function(...args){
  const now=performance.now();
  if(mode==='pixels'&&Math.abs(renderer.getPixelRatio()-saved.ratio*.65)>.005)renderer.setPixelRatio(saved.ratio*.65);
  if(mode==='shadows')renderer.shadowMap.enabled=false;
  const gm=gpu.poll(mode), query=mode!=='loop'&&gpu.begin(now,mode), t=performance.now();
  let ret;
  try{if(mode!=='loop')ret=original.apply(this,args);}
  finally{if(query)gpu.end();}
  const cpu=performance.now()-t;
  if(now-lastCount>2500&&!session){
   let objects=0,lights=0,meshes=0;
   scene.traverse(o=>{objects++;if(o.isMesh)meshes++;if(o.isLight&&o.visible)lights++;});
   counts={objects,meshes,lights};lastCount=now;
  }
  const ri=renderer.info.render,mem=renderer.info.memory;
  sample({cpu:mode==='loop'?null:cpu,gpu:gm,draws:mode==='loop'?0:ri.calls,triangles:mode==='loop'?0:ri.triangles,width:renderer.domElement.width,height:renderer.domElement.height,shadows:renderer.shadowMap.enabled,textures:mem.textures,geometries:mem.geometries,gpuName:name,...counts});
  return ret;
 };
 mount();
}
function attachRaw(hooks){
 if(adapter)return;
 adapter={type:'raw',scope:'זמן CPU של לולאת הגלות (ממדידה פנימית)',setMode:key=>hooks.setMode(key)};
 mount();
}
function el(tag,text,cls){const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e;}
function button(label,fn,cls){const b=el('button',label,cls);b.type='button';b.addEventListener('click',e=>{e.stopPropagation();fn();});return b;}
function reportText(){
 let a=['מעבדת הביצועים — '+cfg.title+' '+VERSION,'מקור: '+cfg.source,'תאריך: '+new Date().toLocaleString('he-IL'),'GPU: '+(latest.gpuName||'לא זמין'),'מעבדים לוגיים: '+(navigator.hardwareConcurrency||'לא זמין'),'זיכרון מכשיר (אומדן GB): '+(navigator.deviceMemory||'לא זמין'),'מסך: '+innerWidth+'×'+innerHeight+' · DPR '+devicePixelRatio,'הגדרת CPU: '+(adapter?.scope||'לא זמין'),''];
 for(const r of [...results,...(motion?[motion]:[])])a.push(r.name+': '+fmt(r.fps,1)+' FPS | p95 '+fmt(r.p95,1)+' ms | מעל 50ms: '+r.slow+' | CPU '+fmt(r.cpu,1)+' ms | GPU '+fmt(r.gpu,1)+' ms | '+fmt(r.draws)+' draws | '+fmt(r.triangles)+' triangles | '+fmt(r.width)+'×'+fmt(r.height)+' | '+r.frames+' frames');
 if(!results.length&&!motion){const r=summarize(all);a.push('מדידה נוכחית בלבד: '+fmt(r.fps,1)+' FPS | p95 '+fmt(r.p95,1)+' ms');}
 a.push('הערה: GPU זמין רק אם הדפדפן תומך במדידת זמן GPU. לולאה ללא ציור אינה FPS של עולם מוצג.');
 return a.join('\n');
}
async function copy(){
 try{await navigator.clipboard.writeText(reportText());status='הדוח הועתק.';}
 catch{const a=el('textarea');a.value=reportText();a.style.cssText='position:fixed;left:4px;top:4px;width:90vw;height:50vh;z-index:2147483647';document.body.append(a);a.select();try{if(!document.execCommand('copy'))throw Error();status='הדוח הועתק.';a.remove();}catch{status='הדוח סומן. אפשר להעתיק ידנית.';a.addEventListener('blur',()=>a.remove(),{once:true});}}
 paint(true);
}
function download(){
 const blob=new Blob([reportText()],{type:'text/plain;charset=utf-8'});const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='performance-'+cfg.world+'-v1.txt';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
}
function mount(){
 if(elements.root||!document.body)return;
 const host=document.createElement('div');host.id='kingdom-perf-diagnostics-v1';host.style.cssText='position:fixed;top:max(55px,env(safe-area-inset-top));left:10px;z-index:2147483000;max-width:calc(100vw - 20px);pointer-events:none;direction:rtl';
 const root=host.attachShadow({mode:'open'});elements.root=root;
 const style=el('style',`:host{color:#fff;font:13px Arial,sans-serif;color-scheme:dark}*{box-sizing:border-box}button,a{font:600 12px Arial,sans-serif;cursor:pointer;border:1px solid #c4a46a;color:#fff6e3;background:#514062;border-radius:8px;padding:8px 10px;text-decoration:none;touch-action:manipulation}button:disabled{opacity:.4;cursor:default}button:focus-visible,a:focus-visible{outline:2px solid #e5d292}button.main{background:#9b7137;color:#130f1b}button.stop{background:#7a3535}button.chip{box-shadow:0 3px 12px #0007;background:#211830e8;color:#ffe5a5;pointer-events:auto;display:block;margin-inline-start:auto}section{pointer-events:auto;max-height:min(76dvh,700px);overflow:auto;width:min(378px,calc(100vw - 20px));background:#151326f5;border:1px solid #b49a69;border-radius:13px;padding:12px;box-shadow:0 8px 30px #000b;margin-top:6px;overscroll-behavior:contain;touch-action:pan-y;text-align:right}section[hidden]{display:none}h2{font-size:16px;margin:1px 0 6px;color:#ffe0a1}p{margin:6px 0;line-height:1.5}small{color:#d6c7aa;line-height:1.4;display:block}strong{font-variant-numeric:tabular-nums}.line{display:flex;gap:6px;flex-wrap:wrap;margin:7px 0;align-items:center}.metrics{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:5px}.metric{background:#272337;border:1px solid #ffffff16;border-radius:7px;padding:6px;min-width:0}.metric b{display:block;color:#d9d1e0;font-size:11px;font-weight:400}.metric span{display:block;font-weight:700;color:#fff;direction:ltr;text-align:right;overflow-wrap:anywhere}.metric span.fps{color:#9cf2c7}table{width:100%;border-collapse:collapse;font-size:11px;margin:6px 0}td,th{padding:5px 3px;border-bottom:1px solid #ffffff20;text-align:right}td:not(:first-child),th:not(:first-child){text-align:left;direction:ltr}.msg{min-height:35px;color:#fff2d0;background:#302638;border-radius:7px;padding:7px}.sub{font-size:11px;color:#d4cadb}.bar{height:4px;background:#4a4058;border-radius:4px;overflow:hidden;margin:6px 0}.bar i{display:block;height:100%;background:#ceac6a;width:0%}details{margin-top:8px}summary{cursor:pointer;color:#efcf98}#data{overflow-wrap:anywhere}`);
 root.append(style);
 const chip=button('אבחון ביצועים · …',()=>{expanded=!expanded;paint(true);},'chip');root.append(chip);elements.chip=chip;
 const panel=el('section');panel.hidden=true;root.append(panel);elements.panel=panel;
 panel.append(el('h2','אבחון '+cfg.title+' '+VERSION),el('small','מעבדת ניסויים · שינוי זמני בלבד'));
 const stat=el('div',undefined,'metrics');panel.append(stat);elements.metrics={};
 for(const [key,label] of [['fps','FPS'],['p95','זמן פריים p95'],['cpu','CPU / רינדור'],['gpu','זמן GPU'],['draws','קריאות ציור'],['triangles','משולשים'],['res','רזולוציית רינדור'],['shadows','צללים']]){let box=el('div',undefined,'metric'),b=el('b',label),span=el('span','—',key==='fps'?'fps':'');box.append(b,span);stat.append(box);elements.metrics[key]=span;}
 panel.append(el('p','המתינו עד שהעולם מוכן. באבחון האוטומטי הישארו באותו המקום והביטו לאותו הכיוון.','sub'));
 const btns=el('div',undefined,'line');elements.start=button('התחל אבחון',()=>start('idle'),'main');elements.motion=button('מדידת תנועה · 12 שנ׳',()=>start('motion'));elements.stop=button('עצור והחזר איכות',()=>stop(),'stop');btns.append(elements.start,elements.motion,elements.stop);panel.append(btns);
 elements.msg=el('p',status,'msg');panel.append(elements.msg);
 const bar=el('div',undefined,'bar');elements.progress=el('i');bar.append(elements.progress);panel.append(bar);
 const result=el('div');elements.result=result;panel.append(result);
 const actions=el('div',undefined,'line');actions.append(button('העתק דוח',copy),button('הורד דוח',download));const back=el('a','חזרה למעבדה');back.href='./experiments.html';actions.append(back);panel.append(actions);
 const more=el('details');more.append(el('summary','מידע טכני ופירוש המדדים'));const data=el('p','');data.id='data';elements.data=data;more.append(data,el('small','p95: זמן שמתחתיו הסתיימו 95% מהפריימים (נמוך עדיף). GPU יופיע רק אם נתמך. ניסוי ללא ציור מקפיא זמנית את תמונת העולם ובודק את קצב הלוגיקה בלבד. צללים ורזולוציה חוזרים אוטומטית בסיום.'));panel.append(more);
 document.body.append(host);loadSaved();paint(true);
}
function paint(force=false){
 if(!elements.root){mount();return;}lastPaint=performance.now();
 const r=summarize(all);elements.chip.textContent='אבחון '+(Number.isFinite(r.fps)?fmt(r.fps)+' FPS':'ביצועים')+(expanded?' ▴':' ▾');
 elements.panel.hidden=!expanded;
 if(!expanded&&!force)return;
 const m=elements.metrics;
 m.fps.textContent=fmt(r.fps,1);m.p95.textContent=fmt(r.p95,1)+' ms';m.cpu.textContent=fmt(r.cpu,1)+' ms';m.gpu.textContent=fmt(r.gpu,1)+' ms';
 m.draws.textContent=fmt(latest.draws);m.triangles.textContent=fmt(latest.triangles);m.res.textContent=latest.width?latest.width+'×'+latest.height:'—';
 m.shadows.textContent=latest.shadows===undefined?'לא ישים':latest.shadows?'פעילים':'כבויים';
 elements.start.disabled=elements.motion.disabled=!!session||!sourceReady;elements.stop.hidden=!session;
 if(session&&phase){const elapsed=performance.now()-phase.started,wait=Math.ceil(Math.max(0,phase.warm+phase.duration-elapsed)/1000);
  elements.msg.textContent=(session.kind==='motion'?'כעת לכו או סעו כרגיל. ':'שלב '+(session.index+1)+'/'+session.plan.length+' · ')+phase.name+' · '+wait+' שנ׳'+(elapsed<phase.warm?' · מתייצב':'');
  elements.progress.style.width=Math.min(100,100*elapsed/(phase.warm+phase.duration))+'%';
 }else{elements.msg.textContent=sourceReady&&status==='ממתינים לטעינת העולם…'?'מוכן. מומלץ לבצע בדיקה בעמידה ולאחר מכן מדידת תנועה.':status;elements.progress.style.width='0%';}
 const rows=[...results,...(motion?[motion]:[])];const box=elements.result;
 box.replaceChildren();
 if(rows.length){
  const table=el('table'),head=el('tr');['מצב','FPS','p95 ms','GPU ms'].forEach(x=>head.append(el('th',x)));table.append(head);
  for(const d of rows){let tr=el('tr');[d.name,fmt(d.fps,1),fmt(d.p95,1),fmt(d.gpu,1)].forEach(x=>tr.append(el('td',x)));table.append(tr);}
  box.append(table);
  const base=results.find(x=>x.key==='base'),px=results.find(x=>x.key==='pixels'),sh=results.find(x=>x.key==='shadows'),loop=results.find(x=>x.key==='loop');
  if(base&&px&&base.fps&&px.fps){
   let d=(px.fps/base.fps-1)*100,findings=['רזולוציה 65%: '+(d>=0?'+':'')+fmt(d)+'% FPS'];
   if(sh&&sh.fps)findings.push('ללא צללים: '+fmt((sh.fps/base.fps-1)*100)+'%');
   if(loop&&loop.fps)findings.push('לולאה בלבד: '+fmt(loop.fps)+' עדכונים/שנ׳');
   box.append(el('p',findings.join(' · '),'sub'));
  }
 }
 elements.data.textContent=[adapter?.scope,'GPU: '+(latest.gpuName||'לא זמין'), 'אובייקטים: '+fmt(latest.objects)+' · אורות: '+fmt(latest.lights)+' · גאומטריות: '+fmt(latest.geometries)+' · טקסטורות: '+fmt(latest.textures), 'ליבות לוגיות: '+(navigator.hardwareConcurrency||'—')+' · זיכרון מכשיר: '+(navigator.deviceMemory||'—')+' GB (אומדן)'].filter(Boolean).join(' | ');
}
window.KPD={attachThree,attachRaw,sample,rendererName};
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',mount,{once:true});else mount();
document.addEventListener('visibilitychange',()=>{if(document.hidden&&session)stop('הבדיקה נעצרה כי הדף הוסתר. האיכות הרגילה הוחזרה.');else resetSamples();});
addEventListener('resize',()=>{if(session)stop('גודל המסך השתנה. האיכות הרגילה הוחזרה; התחילו שוב.');});
setInterval(()=>{if(session&&performance.now()-lastSeen>4500)stop('לא התקבלו פריימים. הבדיקה הופסקה והאיכות הוחזרה.');else if(!session&&performance.now()-lastSeen>3500&&sourceReady){all=[];sourceReady=false;status='ממתינים לפריימים פעילים…';paint(true);}},1000);
})();
