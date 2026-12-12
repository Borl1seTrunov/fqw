// Mounted datasets use the Python pipeline. Demo cards retain the local graph editor.
let mounted=[],live=null
async function api(path,body){
 const res=await fetch('/api/'+path,body===undefined?{}:{
  method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)
 })
 if(!res.ok){
  const payload=await res.json().catch(()=>({}))
  throw new Error(typeof payload.detail==='string'?payload.detail:'Ошибка API '+res.status)
 }
 return res.json()
}
async function readMounts(){
 const list=await api('datasets')
 return list.map(d=>({...d,...read('mount:'+d.fingerprint,{})}))
}
function liveCards(){
 return mounted.map((d,i)=>btn(`<div><img src="/api/images/${encodeURIComponent(d.name)}/${d.cover||1}" alt="">
 <span><u>● Docker</u> · фото [${d.count}]</span></div><b>${esc(d.alias||d.name)}</b><small>/datasets/${esc(d.name)}</small>`,'openLive('+i+')','card mounted')).join('')
}
async function loadMounted(){
 try{
  mounted=await readMounts()
  if(!page){
   const q=$('.tools input').value
   $('.cards').insertAdjacentHTML('afterbegin',liveCards())
   $('.tools small').innerHTML='Показано <u id="count"></u>/'+(mounted.length+datasets.length)+' Датасетов'
   search(q)
  }
 }catch(e){notify('Не удалось подключиться к Python API')}
}
const jobStages={queued:'В очереди',features:'Извлечение SIFT',matching:'Сопоставление признаков',sfm:'Регистрация камер · SfM',sparse:'Разреженное облако',mesh:'Построение сетки',done:'Реконструкция готова',failed:'Обработка остановлена'}
const jobStage=job=>job.progress.stage||'queued'
const running=job=>job&&['running','queued'].includes(job.status)
const imageURL=n=>'/api/images/'+encodeURIComponent(live.name)+'/'+n
const fileURL=(job,name)=>'/api/runs/'+job.id+'/'+name
function jobInfo(job){
 const p=job.progress
 const info=[p.processed&&'Обработано '+p.processed+'/'+p.total,p.features&&p.features+' признаков',
  p.matches&&p.matches+' совпадений в '+p.pairs+' парах',p.registering&&!p.registered&&'Регистрация камеры '+p.registering,
  p.views_used&&'Силуэты: '+p.views_used+'/'+p.registered].filter(Boolean)
 const files=[['frames.txt',p.features],['matches.jpg',p.matches],['cameras.txt',p.points],['images.txt',p.points],['sparse.ply',p.points],['mesh.ply',p.faces]]
 return bar('<u>'+jobStages[jobStage(job)]+'</u>',(p.elapsed||0)+' с')+
 '<p>'+info.join(' · ')+'</p>'+(p.message?'<p class="error">'+esc(p.message)+'</p>':'')+
 (p.registered<p.total?'<p>Частичная модель. Использована крупнейшая связная реконструкция.</p>':'')+
 stats(['Камеры','Ошибка','Точки SfM','Вершины','Грани'],[p.registered?p.registered+'/'+p.total:'—',p.error!=null?p.error.toFixed(3)+' px':'—',p.points||'—',p.vertices||'—',p.faces||'—'])+
 '<p>'+files.filter(f=>f[1]).map(([f])=>'<a download="'+f+'" href="'+fileURL(job,f)+'">'+f+' ↓</a>').join('　')+'</p>'
}
function modelScene(job,index=-1){
 const p=job.progress
 const active=job.view||(p.faces?'mesh':p.points?'sparse':p.matches?'matches':'image')
 const views=[['matches','Совпадения',p.matches],['cameras','Камеры',p.points],['sparse','Облако SfM',p.points],['mesh','Сетка',p.faces]]
 const modes=views.map(([key,label,ok])=>btn(label,"switchModel(this,'"+key+"')",key===active?'light':'',!ok)).join('')
 const controls=['Автовращение','Перемещение','Масштаб','Сброс','Полный экран'].map((c,i)=>
  '<button title="'+c+'" onclick="modelTool(this,'+i+')">'+icon(3299+2*i,c)+'</button>').join('')
 const image=active==='image'||active==='matches'
 const url=active==='image'?imageURL(job.frames[Math.max(0,(p.processed||1)-1)]):fileURL(job,'matches.jpg')
 const content=image?'<img class="progress-image" alt="Промежуточный результат" src="'+url+'">':
  '<geometry-view orientation="'+(p.orientation||[]).join(',')+'" src="'+fileURL(job,active==='mesh'?'mesh.ply':'sparse.ply')+'"></geometry-view>'+
  axes()+'<div class="details">Приближение: <b>100%</b><br>Камер: '+p.registered+'</div><div class="controls">'+controls+'</div>'
 return '<div class="scene real-scene" data-index="'+index+'" data-active="'+active+'">'+content+
  '<div class="modes" '+(index<0?'id="live-modes"':'')+'>'+modes+(running(job)?btn('Авто',"switchModel(this,null)",job.view?'':'light'):'')+'</div></div>'
}
function switchModel(button,view){
 const host=button.closest('.real-scene')
 const i=+host.dataset.index
 const job=i<0?currentResult().job:{...results[i].job}
 job.view=view
 const parent=host.parentElement
 host.outerHTML=modelScene(job,i)
 if(view==='cameras')parent.querySelector('geometry-view').cameras=job.progress.cameras
}
function modelTool(button,i){
 const host=button.closest('.real-scene'),view=host.querySelector('geometry-view')
 const buttons=host.querySelectorAll('.controls button')
 if(i===4)return document.fullscreenElement?document.exitFullscreen():host.requestFullscreen()
 if(i===0)return button.classList.toggle('on',view.spin?.())
 if(i===3){
  view.resetView?.()
  buttons[0].classList.remove('on')
 }
 const tool=button.classList.contains('on')||i===3?0:i
 view.tool?.(tool)
 for(const j of [1,2])buttons[j].classList.toggle('on',tool===j)
}
function updateGeometry(job){
 const host=$('#live-scene')
 if(!host)return
 const scene=host.querySelector('.real-scene')
 const p=job.progress
 const active=job.view||(p.faces?'mesh':p.points?'sparse':p.matches?'matches':'image')
 if(scene?.dataset.active===active&&active!=='image'){
  const buttons=scene.querySelectorAll('.modes button')
  buttons[1].disabled=buttons[2].disabled=!p.points
  buttons[3].disabled=!p.faces
  return
 }
 host.innerHTML=modelScene(job)
 if(active==='cameras')host.querySelector('geometry-view').cameras=p.cameras
}
function realNode(name){
 const defaults={
  [uniform]:['Период выбора: 1','Начальный индекс: 0'],
  [recon[1]]:['SIFT · полный перебор','Порог: 0.002'],
  COLMAP:['Режим: Инкрементальный'],
  'Visual Hull':['Разрешение: 144']
 }
 return {name,params:defaults[name]||[],trash:name===uniform}
}
function realDefault(p){
 return prepareSteps((p===1?[input,uniform,outlet]:[recon[0],recon[1],'COLMAP','Visual Hull',outlet]).map(node))
}
function moduleHelp(name){
 return ({
  [uniform]:'Оставляет каждый N-й кадр, начиная с указанного индекса. Нумерация индексов с нуля.',
  [recon[1]]:'Извлекает признаки SIFT и проверяет соответствия для всех пар кадров.',
  COLMAP:'Регистрирует камеры и строит разреженное облако точек по проверенным соответствиям.',
  'Visual Hull':'Строит сетку по силуэтам объекта на тёмном фоне и положениям камер. Масштаб относительный.',
  [outlet]:page===1?'Передаёт эту выборку в студию реконструкции.':'Передаёт результат ветки в анализ.'
 })[name]
}
function configure(i){
 const n=graphs[page][i]
 const fields=n.name===uniform?[[0,1,total,1],[1,0,total-1,1]]:
  n.name===recon[1]?[[1,.0001,.1,.0001]]:n.name==='Visual Hull'?[[0,64,192,1]]:[]
 const body=fields.map(([k,min,max,step])=>{
  const [label,value]=n.params[k].split(': ')
  return '<p class="real-field"><label>'+label+' ('+min+'–'+max+')<input required type="number" step="'+step+'" min="'+min+'" max="'+max+'" value="'+value+'"></label></p>'
 }).join('')
 dialog(n.name,'<p>'+moduleHelp(n.name)+'</p>'+body,cancel()+(fields.length?'<button class="primary" id="apply-settings">СОХРАНИТЬ</button>':''))
 if(fields.length)$('#apply-settings').onclick=()=>{
  const inputs=[...modal.querySelectorAll('input')]
  if(inputs.some(el=>!el.reportValidity()))return
  fields.forEach(([k],j)=>n.params[k]=n.params[k].split(': ')[0]+': '+inputs[j].valueAsNumber)
  modal.close();refreshGraph()
 }
}
function openLive(i){
 live=mounted[i]
 data={...live,name:live.alias||live.name,path:'/datasets/'+live.name}
 total=data.count
 id=':'+live.name+':'+live.fingerprint
 libraries=[null,[['Выборка','SAMPLING',uniform],['Служебные','SERVICE',outlet]],
  [['Сопоставление признаков','MATCH',recon[1]],['Structure from motion','SFM','COLMAP'],['Плотная модель','DENSE','Visual Hull'],['Служебные','SERVICE',outlet]]]
 frame=1;filter=sample=pairPage=0;pairMode=false
 selected=[];checked=[];comparison=[];results=[]
 samples=read('samples'+id,[])
 graphs=[null,read('selectionGraph'+id,realDefault(1)),samples[0]?.pipeline||realDefault(2)]
 go(1)
 for(const s of samples)for(const r of s.outputs)if(r.job)watchResult(id,s,r.job.id)
}
function samplingKey(){
 return JSON.stringify(graphs[1].map(n=>[n.uid,n.parent,n.name,n.params]))
}
function samplingReady(){
 return samples.length&&samples[0].key===samplingKey()
}
function previewSampling(){
 save('selectionGraph'+id,graphs[1])
 const ready=samplingReady()
 for(const n of graphs[1])n.done=ready&&outputSteps(graphs[1]).some(end=>ancestry(graphs[1],end).includes(n))
 const branches=ready?samples:branchSamples()
 selected=[...new Set(branches.flatMap(s=>s.frames))].sort((a,b)=>a-b)
}
const numberParam=(n,k)=>Number(n.params[k].split(': ')[1])
async function executeSampling(transfer){
 if(samplingReady()&&transfer)return go(2)
 const key=samplingKey(),context=id
 const branches=branchSamples()
 if(samples.some(s=>s.outputs.some(r=>running(r.job))))return notify('Дождитесь завершения реконструкции')
 if(!branches.length)return notify('Подключите модуль «Выход»')
 try{
  const next=await Promise.all(branches.map(async s=>{
   const end=graphs[1].find(n=>n.uid===s.leaf)
   const steps=ancestry(graphs[1],end).slice(1,-1).map(n=>{
    if(n.name!==uniform)throw Error('Модуль недоступен для этого набора')
    return {module:'uniform',stride:numberParam(n,0),start:numberParam(n,1)}
   })
   const result=await api('selections',{dataset:live.name,steps})
   if(result.fingerprint!==data.fingerprint)throw Error('Обновите каталог, набор изменился')
   const previous=samples.find(old=>old.leaf===s.leaf)
   const same=previous?.selection===result.id
   Object.assign(s,{key,selection:result.id,frames:result.frames,elapsed:result.elapsed_ms,
    pipeline:previous?.pipeline||realDefault(2),outputs:same?previous.outputs:[],current:previous?.current})
   reconcileOutputs(s)
   return s
  }))
  if(context!==id||page!==1||key!==samplingKey())return
  samples=next;sample=0;graphs[2]=samples[0].pipeline
  save('samples'+id,samples)
  if(transfer)go(2)
  else{render();notify('Получено выборок: '+samples.length+' · Кадров: '+samples.map(s=>s.frames.length).join(', '))}
 }catch(e){notify(e.message)}
}
function planFor(s,r){
 const path=ancestry(s.pipeline,s.pipeline.find(n=>n.uid===r.output)).slice(1,-1)
 const stages=path.flatMap(n=>n.name===recon[1]?['sift','exhaustive']:n.name==='COLMAP'?['colmap']:n.name==='Visual Hull'?['visual_hull']:['unknown'])
 if(!/^sift,exhaustive,colmap(,visual_hull)?$/.test(stages.join(',')))throw Error('Соедините сопоставление признаков → COLMAP → при необходимости Visual Hull → Выход')
 return {stages,peak:numberParam(path[0],1),resolution:path[2]?numberParam(path[2],0):undefined}
}
function currentResult(){
 const s=samples[sample]
 return s?.outputs.find(r=>r.output===s.current)
}
async function executeReconstruction(){
 const s=samples[sample],context=id
 if(!samplingReady())return notify('Сначала запустите изменённый конвейер выборки')
 saveStudio()
 if(!s.outputs.length)return notify('Подключите выход к COLMAP или Visual Hull')
 if(s.launching||s.outputs.some(r=>running(r.job)))return notify('Реконструкция уже запущена')
 try{
  const plans=s.outputs.map(r=>[r,planFor(s,r)])
  s.launching=true
  const shared=new Map()
  for(const [target,plan] of plans){
   const sfm=ancestry(s.pipeline,s.pipeline.find(n=>n.uid===target.output)).find(isSfm)
   if(shared.has(sfm.uid))plan.shared_sfm=shared.get(sfm.uid)
   const created=await api('selections/'+s.selection+'/runs',plan)
   if(!shared.has(sfm.uid))shared.set(sfm.uid,created.id)
   if(context!==id)return
   const r=s.outputs.find(o=>o.signature===target.signature)
   if(!r)continue
   Object.assign(r,{done:false,values:null,job:{id:created.id,frames:s.frames,status:'queued',progress:{}}})
   watchResult(context,s,created.id)
  }
 }catch(e){notify(e.message)}
 finally{
  delete s.launching
  if(context===id)refreshResults(s,true)
 }
}
function refreshResults(s,redraw){
 reconcileOutputs(s)
 save('samples'+id,samples)
 flattenResults()
 if(page===3&&redraw)render()
 if(page!==2||s!==samples[sample])return
 if(redraw||!$('#live-progress'))render()
 else if(currentResult()?.job){
  $('#live-progress').innerHTML=jobInfo(currentResult().job)
  updateGeometry(currentResult().job)
 }
}
async function watchResult(context,s,runId){
 while(context===id&&samples.includes(s)){
  try{
   const job=await api('runs/'+runId)
   if(context!==id||!samples.includes(s))return
   const matching=s.outputs.filter(r=>r.job?.id===runId)
   if(!matching.length)return
   for(const r of matching){
    Object.assign(r.job,job)
    r.done=job.status==='done'
    const p=job.progress
    if(r.done)r.values=[p.registered,p.error+' px',p.points,p.faces||0,p.bounds?.join(' × ')||'—',s.elapsed/1000+' с',p.elapsed+' с',((s.elapsed/1000)+p.elapsed).toFixed(3)+' с']
   }
   refreshResults(s,!running(job))
   if(!running(job))return
  }catch(e){notify(e.message);return}
  await new Promise(resolve=>setTimeout(resolve,900))
 }
}
function realPanel(r,s){
 queueMicrotask(()=>{if(currentResult()?.job)updateGeometry(currentResult().job)})
 return '<section class="panel viewer">'+bar(tag('3D-Модель'),'<em>'+esc(s.name)+'</em>')+'<div id="live-scene"></div></section><section id="live-progress" class="panel">'+jobInfo(r.job)+'</section>'
}
function realComparison(i){
 const r=results[i]
 return '<section class="panel viewer" data-result="'+i+'">'+bar(tag('3D-Модель'),'<em>'+esc(r.name)+'</em>')+modelScene({...r.job,view:null},i)+'</section>'
}
function exportModel(){
 const r=currentResult()
 if(!r?.done)return notify('Сначала завершите реконструкцию')
 const link=document.createElement('a')
 link.href=fileURL(r.job,r.job.progress.faces?'mesh.ply':'sparse.ply')
 link.download=link.href.split('/').pop()
 link.click()
}
