let mounted=[],availableFolders=[],live=null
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
function liveCards(){
 return mounted.map((d,i)=>btn(`<div><img src="/api/images/${encodeURIComponent(d.name)}/${d.cover||1}" alt="">
 <span><u>● Docker</u> · фото [${d.count}]</span></div><b>${esc(d.alias||d.name)}</b><small>/datasets/${esc(d.name)}</small>`,'openLive('+i+')','card mounted')).join('')
}
async function loadMounted(){
 try{
  mounted=await api('datasets')
  if(!page){
   const q=$('.tools input').value
   render()
   $('.tools input').value=q
   search(q)
  }
 }catch(e){notify('Не удалось подключиться к Python API')}
}
const jobStages={queued:'В очереди',features:'Извлечение SIFT',matching:'Сопоставление признаков',sfm:'Регистрация камер · SfM',adjustment:'Bundle Adjustment',sparse:'Разреженное облако',dense:'Плотное облако MVS',mesh:'Построение сетки',done:'Реконструкция готова',failed:'Обработка остановлена'}
const jobStage=job=>job.progress.stage||'queued'
const running=job=>job&&['running','queued'].includes(job.status)
const imageURL=(n,folder)=>'/api/images/'+encodeURIComponent(live.name)+'/'+n+
 (folder?'?folder='+encodeURIComponent(folder):'')
const fileURL=(job,name)=>'/api/runs/'+job.id+'/'+name
function jobInfo(job){
 const p=job.progress
 const info=[p.sift_device&&'SIFT: '+p.sift_device,p.matching_device&&'Сопоставление: '+p.matching_device,p.processed&&'Обработано '+p.processed+'/'+p.total,p.features&&p.features+' признаков',
  p.requested_pairs&&'Пар из выборки: '+p.requested_pairs,p.matches&&p.matches+' совпадений в '+p.pairs+' парах',p.registering&&!p.registered&&'Регистрация камеры '+p.registering,
  p.dense_total&&'Ракурсы MVS: '+p.dense_views+'/'+p.dense_total,p.dense_points&&'Точки MVS: '+p.dense_points,
  p.views_used&&'Силуэты: '+p.views_used+'/'+p.registered].filter(Boolean)
 const files=[['frames.txt',p.features],['pairs.txt',p.requested_pairs],['matches.jpg',p.matches],['cameras.txt',p.points],['images.txt',p.points],['sparse.ply',p.points],['dense.ply',p.dense_points],['mesh.ply',p.faces]]
 return bar('<u>'+jobStages[jobStage(job)]+'</u>',(p.elapsed||0).toFixed(3)+' с')+
 '<p>'+info.join(' · ')+'</p>'+(p.message?'<p class="error">'+esc(p.message)+'</p>':'')+
 (p.registered<p.total?'<p>Частичная модель. Использована крупнейшая связная реконструкция.</p>':'')+
 stats(['Камеры','Ошибка','Точки SfM','Вершины','Грани'],[p.registered?p.registered+'/'+p.total:'—',p.error!=null?p.error.toFixed(3)+' px':'—',p.points||'—',p.vertices||'—',p.faces||'—'])+
 '<p>'+files.filter(f=>f[1]).map(([f])=>'<a download="'+f+'" href="'+fileURL(job,f)+'">'+f+' ↓</a>').join('　')+'</p>'
}
function geometryType(p){
 return p.faces?'mesh':p.dense_points?'dense':p.points?'sparse':null
}
function activeModel(job){
 const p=job.progress
 if(job.view==='matches'&&p.matches)return 'matches'
 if(job.view==='sparse'&&p.points)return 'sparse'
 // Older sessions can have a separate mesh, dense or cameras mode.
 return geometryType(p)||(p.matches?'matches':'image')
}
function modelScene(job,index=-1){
 const p=job.progress,active=activeModel(job)
 const image=active==='image'||active==='matches'
 const modes=btn('Совпадения',"switchModel(this,'matches')",active==='matches'?'light':'',!p.matches)+
  cameraButton(image||!p.cameras?.length)+
  btn('Облако SfM',"switchModel(this,'sparse')",active==='sparse'?'light':'',!p.points)+
  btn('Плотная модель',"switchModel(this,'dense')",['dense','mesh'].includes(active)?'light':'',!p.dense_points&&!p.faces)
 const url=active==='image'?imageURL(job.frames[Math.max(0,(p.processed||1)-1)],job.folder):fileURL(job,'matches.jpg')
 const content=image?'<img class="progress-image" alt="Промежуточный результат" src="'+url+'">':
  viewerContent((active==='mesh'&&p.dense_points?'photocolor ':'')+'data-pose="'+esc(job.id)+'" orientation="'+(p.orientation||[]).join(',')+'" cameras="'+esc(JSON.stringify(p.cameras||[]))+'" src="'+fileURL(job,active+'.ply')+'"',p.registered)
 return '<div class="scene real-scene" data-index="'+index+'" data-active="'+active+'">'+content+
  '<div class="modes" '+(index<0?'id="live-modes"':'')+'>'+modes+(running(job)?btn('Авто',"switchModel(this,null)",job.view?'':'light'):'')+'</div></div>'
}
function switchModel(button,view){
 const host=button.closest('.real-scene')
 const i=+host.dataset.index
 const job=i<0?currentResult().job:{...results[i].job}
 job.view=view
 const camera=host.querySelector('geometry-view')
 const next=document.createElement('template')
 next.innerHTML=modelScene(job,i)
 const scene=next.content.firstElementChild
 if(camera&&scene.querySelector('geometry-view')){
  scene.querySelector('geometry-view').previousPose=camera.pose?.()
  if(camera.hasAttribute('show-cameras'))toggleCameras(scene.querySelector('.modes [aria-pressed]'))
  if(camera.hasAttribute('paused'))modelTool(scene.querySelector('.controls button'),0)
 }
 host.replaceWith(scene)
}
function updateGeometry(job){
 const host=$('#live-scene')
 if(!host)return
 const scene=host.querySelector('.real-scene')
 const p=job.progress,active=activeModel(job)
 if(scene?.dataset.active===active&&active!=='image'){
  const buttons=scene.querySelectorAll('.modes button')
  buttons[2].disabled=!p.points
  buttons[3].disabled=!p.dense_points&&!p.faces
  return
 }
 host.innerHTML=modelScene(job)
}
function realNode(name){
 if(selectors[name])return {name,params:samplingParams(name),trash:!selectors[name].preprocess}
 const defaults={
  [uniform]:['Период выбора: 1','Начальный индекс: 0'],
  [recon[1]]:['SIFT · полный перебор','Порог: 0.002'],
  Meshroom:['Мин. угол начальной пары, °: 3'],
  GLOMAP:['Мин. совпадений: 15'],
  'Bundle Adjustment':['Макс. итераций: 50'],
  COLMAP:['Мин. угол, °: 3','Мин. инлайеров: 25'],
  'MVS Dense':['Плоскости глубины: 80','Длинная сторона, пикс.: 800'],
  'Облако точек → Mesh':['Глубина октодерева: 9'],
  'Visual Hull':['Разрешение: 144']
 }
 return {name,params:defaults[name]||[],trash:name===uniform}
}
function realDefault(p){
 return prepareSteps((p===1?[input,uniform,outlet]:[recon[0],recon[1],'COLMAP','Visual Hull',outlet]).map(node))
}
function moduleHelp(name){
 const entry=selectors[name]
 if(entry)return entry.help+(entry.pairs?' Окно — число следующих кадров для поиска кандидатов. После другого графового модуля используются только входные пары.':'')
 return ({
  [uniform]:'Оставляет каждый N-й кадр, начиная с указанного индекса. Нумерация индексов с нуля.',
  [recon[1]]:'Извлекает признаки SIFT. Для графовой выборки проверяет только выбранные пары, для остальных — все пары.',
  Meshroom:'Инкрементальный SfM движка AliceVision из Meshroom. Использует проверенные соответствия SIFT для переданных пар или полного перебора. Угол задаёт минимальный параллакс начальной пары.',
  GLOMAP:'Глобальный SfM. Оценивает положения камер по графу проверенных пар. При отсутствии входных пар используется полный перебор.',
  'Bundle Adjustment':'Совместно уточняет параметры камер и координаты 3D-точек. После сопоставления строит начальную модель COLMAP по входным парам или полному перебору. Можно подключить после COLMAP, GLOMAP или Meshroom.',
  COLMAP:'Инкрементальный SfM по Schönberger и Frahm (2016). Минимальный угол триангуляции и число геометрически согласованных соответствий задают условия для начальной пары.',
  'MVS Dense':'Объединяет карты глубины соседних ракурсов в цветное облако. Больше плоскостей и выше разрешение дают более мелкие детали и увеличивают время расчёта. Изображения не увеличиваются сверх оригинала.',
  'Облако точек → Mesh':'Строит поверхность методом Пуассона по облаку COLMAP или MVS Dense. Большая глубина октодерева повышает детализацию и расход памяти.',
  'Visual Hull':'Строит сетку по силуэтам объекта на тёмном фоне и положениям камер. Масштаб относительный.',
  [outlet]:page===1?'Передаёт эту выборку в студию реконструкции.':'Передаёт результат ветки в анализ.'
 })[name]
}
function configure(i){
 const n=graphs[page][i]
 const fields=selectors[n.name]?selectors[n.name].fields.map(([, , ,min,max,step],i)=>[i,min,max,step]):
  n.name==='Meshroom'?[[0,.1,90,.1]]:n.name==='GLOMAP'?[[0,8,10000,1]]:n.name==='Bundle Adjustment'?[[0,1,500,1]]:
  n.name==='COLMAP'?[[0,.1,90,.1],[1,8,10000,1]]:n.name===uniform?[[0,1,total,1],[1,0,total-1,1]]:
  n.name===recon[1]?[[1,.0001,.1,.0001]]:n.name==='Visual Hull'?[[0,64,192,1]]:
  n.name==='MVS Dense'?[[0,16,128,1],[1,320,1280,1]]:n.name==='Облако точек → Mesh'?[[0,5,10,1]]:[]
 const body=fields.map(([k,min,max,step])=>{
  const params=n.name==='COLMAP'&&n.params.length<2?realNode('COLMAP').params:n.params
  const [label,value]=(params[k]??realNode(n.name).params[k]).split(': ')
  return '<p class="real-field"><label>'+label+' ('+min+'–'+max+')<input required type="number" step="'+step+'" min="'+min+'" max="'+max+'" value="'+value+'"></label></p>'
 }).join('')
 dialog(n.name,'<p>'+moduleHelp(n.name)+'</p>'+body,cancel()+(fields.length?'<button class="primary" id="apply-settings">СОХРАНИТЬ</button>':''))
 if(fields.length)$('#apply-settings').onclick=()=>{
  const inputs=[...modal.querySelectorAll('input')]
  if(inputs.some(el=>!el.reportValidity()))return
  if(n.name==='COLMAP')n.params=realNode('COLMAP').params
  fields.forEach(([k],j)=>n.params[k]=(n.params[k]??realNode(n.name).params[k]).split(': ')[0]+': '+inputs[j].valueAsNumber)
  modal.close();refreshGraph()
 }
}
function openLive(i){
 live=mounted[i]
 data={...live,name:live.alias||live.name,path:'/datasets/'+live.name}
 total=data.count
 id=':'+live.name+':'+live.fingerprint
 libraries=[null,[['Предобработка','PRE',...Object.keys(selectors).filter(k=>selectors[k].preprocess)],
  ['Фильтры','FILTER',...Object.keys(selectors).filter(k=>selectors[k].filter)],
  ['Выборка','SAMPLING',uniform,...Object.keys(selectors).filter(k=>!selectors[k].pairs&&!selectors[k].preprocess&&!selectors[k].filter)],
  ['Графовая выборка','GRAPH',...Object.keys(selectors).filter(k=>selectors[k].pairs)],['Служебные','SERVICE',outlet]],
  [['Сопоставление признаков','MATCH',recon[1]],['Structure from motion','SFM','COLMAP','GLOMAP','Meshroom','Bundle Adjustment'],['Плотная модель','DENSE','MVS Dense','Облако точек → Mesh','Visual Hull'],['Служебные','SERVICE',outlet]]]
 frame=1;filter=sample=pairPage=pairOutput=stageIndex=0;pairMode=false
 selected=[];checked=[];comparison=[];results=[]
 samples=read('samples'+id,[])
 graphs=[null,read('selectionGraph'+id,realDefault(1)),samples[0]?.pipeline||realDefault(2)]
 upgradeSampling()
 go(1)
 for(const s of samples)for(const r of s.outputs)if(r.job)watchResult(id,s,r.job.id)
}
function samplingKey(){
 return JSON.stringify(graphs[1].map(n=>[n.uid,n.parent,n.name,n.params,...(n.outputName?[n.outputName]:[])]))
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
let selecting=null
async function executeSampling(transfer){
 if(selecting!==null)return notify('Отбор ещё выполняется')
 if(samplingReady()&&transfer)return go(2)
 const key=samplingKey(),context=id
 const branches=branchSamples()
 if(samples.some(s=>s.outputs.some(r=>running(r.job))))return notify('Дождитесь завершения реконструкции')
 if(!branches.length)return notify('Подключите модуль «Выход»')
 try{
  const steps=branches.map(s=>{
   const end=graphs[1].find(n=>n.uid===s.leaf)
   const previous=samples.find(old=>old.leaf===s.leaf)
   Object.assign(s,{key,pipeline:previous?.pipeline||realDefault(2)})
   return ancestry(graphs[1],end).slice(1,-1).map(samplingStep)
  })
  selecting=context
  refreshNodeTimes()
  $('.frames .preview')?.append(document.createElement('frame-loader'))
  const launch=$('.actions button')
  launch.disabled=true
  launch.textContent=steps.flat().some(s=>Object.values(selectors).some(entry=>entry.preprocess&&entry.module===s.module))?'ОБРАБОТКА СНИМКОВ…':'ВЫПОЛНЯЕТСЯ ОТБОР…'
  const {samples:next}=await api('studio',{...snapshotOf(branches,0),steps})
  for(const s of next){
   const old=samples.find(t=>t.leaf===s.leaf&&t.selection===s.selection)
   if(old)Object.assign(s,{outputs:old.outputs,current:old.current})
   reconcileOutputs(s)
  }
  if(context!==id||page!==1||key!==samplingKey())return
  samples=next;sample=pairOutput=stageIndex=0;graphs[2]=samples[0].pipeline
  save('samples'+id,samples)
  if(transfer)go(2)
  else{render();notify('Получено выборок: '+samples.length+' · Кадров: '+samples.map(s=>s.frames.length+(s.graph?' ('+s.pairs.length+' пар)':'')).join(', '))}
 }catch(e){notify(e.message)}
 finally{
  selecting=null
  if(page===1)refreshNodeTimes()
  $('.frames frame-loader')?.remove()
  if(page===1&&context===id&&$('.actions'))$('.actions').outerHTML=actions()
 }
}
function planFor(s,r){
 const path=ancestry(s.pipeline,s.pipeline.find(n=>n.uid===r.output)).slice(1,-1)
 const modules={[recon[1]]:['sift','exhaustive'],COLMAP:['colmap'],GLOMAP:['glomap'],Meshroom:['meshroom'],'Bundle Adjustment':['ba'],'Visual Hull':['visual_hull'],
  'MVS Dense':['mvs_dense'],'Облако точек → Mesh':['poisson']}
 const stages=path.flatMap(n=>modules[n.name]||['unknown'])
 if(!/^sift,exhaustive,((colmap|glomap|meshroom)(,ba)?|ba)(,visual_hull|,mvs_dense(,poisson)?|,poisson)?$/.test(stages.join(',')))
  throw Error('После сопоставления подключите COLMAP, GLOMAP, Meshroom или Bundle Adjustment. Затем можно добавить плотную модель.')
 if(stages[2]==='ba')stages.splice(2,0,'colmap')
 const plan={stages:stages.filter(stage=>stage!=='ba'),peak:numberParam(path[0],1)}
 if(path[1].name==='Meshroom')plan.min_angle=numberParam(path[1],0)
 if(path[1].name==='GLOMAP')plan.min_inliers=numberParam(path[1],0)
 if(path[1].name==='COLMAP'&&path[1].params.length>=2){
  plan.min_angle=numberParam(path[1],0)
  plan.min_inliers=numberParam(path[1],1)
 }
 for(const n of path.slice(1)){
  if(['COLMAP','GLOMAP','Meshroom'].includes(n.name))continue
  const key={'Bundle Adjustment':'ba_iterations','Visual Hull':'resolution','MVS Dense':'planes','Облако точек → Mesh':'depth'}[n.name]
  plan[key]=numberParam(n,0)
  if(n.name==='MVS Dense')plan.max_side=n.params[1]?numberParam(n,1):800
 }
 return plan
}
function currentResult(){
 const s=samples[sample]
 return s?.outputs.find(r=>r.output===s.current)
}
async function executeReconstruction(){
 const s=samples[sample],context=id
 if(!samplingReady())return notify('Сначала запустите изменённый конвейер выборки')
 saveStudio()
 if(!s.outputs.length)return notify('Подключите выход к SfM или модулю плотной модели')
 if(s.launching||s.outputs.some(r=>running(r.job)))return notify('Реконструкция уже запущена')
 try{
  const plans=s.outputs.map(r=>{
   const sfm=ancestry(s.pipeline,s.pipeline.find(n=>n.uid===r.output)).findLast(isSfm)
   return {...planFor(s,r),output:r.output,sfm:sfm.uid,signature:r.signature}
  })
  s.launching=true
  const snapshot=await api('studio',{...snapshotOf(samples,sample),plans})
  if(context!==id||!samples.includes(s))return
  const jobs=snapshot.samples[snapshot.sample].jobs
  for(const plan of plans){
   const r=s.outputs.find(o=>o.signature===plan.signature)
   if(!r)continue
   const jobId=jobs[plan.output]
   if(r.done&&r.job?.id===jobId)continue
   delete r.prior
   Object.assign(r,{done:false,values:null,job:{id:jobId,frames:s.frames,folder:s.folder,status:'queued',progress:{}}})
   watchResult(context,s,jobId)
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
  refreshNodeTimes()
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
    const selectionSeconds=(p.selection_ms??s.elapsed)/1000
    if(r.done)r.values=[p.registered,p.error+' px',p.dense_points||p.points,p.faces||0,p.bounds?.join(' × ')||'—',selectionSeconds+' с',p.elapsed.toFixed(3)+' с',(selectionSeconds+p.elapsed).toFixed(3)+' с']
   }
   refreshResults(s,!running(job))
   if(!running(job))return
  }catch(e){notify(e.message);return}
  await new Promise(resolve=>setTimeout(resolve,900))
 }
}
function realPanel(r,s){
 queueMicrotask(()=>{if(currentResult()?.job)updateGeometry(currentResult().job)})
 return '<section class="panel viewer">'+bar(tag('3D-Модель'),'<em>'+esc(r.outputName||s.name)+'</em>')+'<div id="live-scene"></div></section><section id="live-progress" class="panel">'+jobInfo(r.job)+'</section>'
}
function realComparison(i){
 const r=results[i]
 return '<section class="panel viewer" data-result="'+i+'">'+bar(tag('3D-Модель'),'<em>'+esc(r.name)+'</em>')+modelScene({...r.job,view:null},i)+'</section>'
}
function exportModel(){
 const r=currentResult()
 if(!r?.done)return notify('Сначала завершите реконструкцию')
 const link=document.createElement('a')
 link.href=fileURL(r.job,geometryType(r.job.progress)+'.ply')
 link.download=link.href.split('/').pop()
 link.click()
}

// Nodes are shared between outputs. Prefer measurements from the active result.
function nodeDurations(reused){
 const nodes=graphs[page],times=new Map()
 if(page===1){
  const ready=samplingReady()&&selecting!==id
  const old=new Map((JSON.parse(samples[0]?.key||'[]')).map(row=>[row[0],row]))
  for(const s of samples){
   const end=nodes.find(n=>n.uid===s.leaf)
   if(!end)continue
   const path=ancestry(nodes,end)
   for(const [i,n] of path.slice(0,-1).entries()){
    const row=old.get(n.uid)
    if(!row||row[1]!==n.parent||row[2]!==n.name||JSON.stringify(row[3])!==JSON.stringify(n.params))break
    if(s.timings?.[i]!=null)times.set(n,s.timings[i])
    if(i>0&&i<=s.reused)reused.add(n)
   }
   if(ready)times.set(end,s.timings?s.timings.reduce((a,b)=>a+b,0):s.elapsed/1000)
  }
  return times
 }
 const s=samples[sample]
 const ordered=s.outputs.filter(r=>r.output!==s.current).concat(currentResult()||[])
 for(const r of ordered){
  const p=r.job?.progress||r.prior?.progress,end=nodes.find(n=>n.uid===r.output)
  if(!p||!end)continue
  if(r.done)times.set(end,p.elapsed)
  if(!p.timings)continue
  const path=ancestry(nodes,end)
  for(const [i,n] of path.slice(0,-1).entries()){
   if(!r.job&&i>=r.prior.length)break
   const key=i===0?'input':n.name===recon[1]?'matching':n.name==='Bundle Adjustment'?'adjustment':
    isSfm(n)?'sfm':n.name==='MVS Dense'?'dense':'mesh'
   let value=p.timings[key]
   if(key==='adjustment'&&path[i-1].name===recon[1]&&value!=null)value+=p.timings.sfm
   if(value!=null){
    times.set(n,value)
    if(p.reused?.includes(key))reused.add(n)
    else reused.delete(n)
   }
  }
 }
 return times
}
function refreshNodeTimes(){
 const reused=new Set(),times=nodeDurations(reused)
 for(const el of document.querySelectorAll('.graph .node-time')){
  const node=graphs[page][+el.parentElement.dataset.index]
  const seconds=times.get(node)
  const value=!Number.isFinite(seconds)?'—':seconds<.001?(seconds*1e6).toFixed(1)+' мкс':
   seconds<1?(seconds*1000).toFixed(2)+' мс':seconds.toFixed(3)+' с'
  el.textContent=(node.name===outlet?'Вся ветка · ':reused.has(node)?'Из кеша · ':'Время · ')+value
 }
}
