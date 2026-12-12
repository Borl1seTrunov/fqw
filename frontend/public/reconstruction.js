let results=[]
const pairOptions=['Полный перебор','Пары выборки']
const isSfm=n=>['Structure from motion','COLMAP','GLOMAP','Bundle Adjustment','MeshRoom','Meshroom'].includes(n.name)
const isDense=n=>n.name===recon[3]||libraries[2][2].slice(2).includes(n.name)
function defaultReconstruction(){
 if(live)return realDefault(2)
 const steps=prepareSteps(recon.map(node))
 return addOutputs(steps,[steps.at(-1)])
}
function pairChoice(step){
 return step.params.find(p=>p.startsWith('Пары: '))?.slice(6)
}
function pairsFor(chain){
 let mode=chain[0].name==='Выбранные пары'?pairOptions[1]:pairOptions[0]
 for(const step of chain){
  if(step.name==='Сопоставление по заданным парам')mode=pairOptions[1]
  else if(pairChoice(step))mode=pairChoice(step)
 }
 return mode
}
function pairEditor(step){
 const mode=pairChoice(step)??pairsFor(ancestry(graphs[2],step))
 const count=samples[sample].pairs.length
 return '<label class="upstream">Пары кадров<select id="pairMode">'+pairOptions.map((option,i)=>
  '<option value="'+option+'" '+(i&&!count?'disabled':mode===option?'selected':'')+'>'+option+(i?' ('+count+')':'')+'</option>').join('')+'</select></label>'
}
function methodName(n){
 if(n.name===recon[2]||n.name===recon[3])return n.params[0].split(': ').at(-1)
 return n.name
}
function outputInfo(s,end){
 const chain=ancestry(s.pipeline,end)
 const methods=chain.filter(n=>isSfm(n)||isDense(n))
 const mode=live&&s.graph?pairOptions[1]:pairsFor(chain)
 const pairCount=mode===pairOptions[1]?s.pairs.length:s.frames.length*(s.frames.length-1)/2
 const name=methods.map(methodName).join(' → ')||chain.at(-2).name
 const outputName=end.outputName||''
 const label=outputName||'Выход '+(outputSteps(s.pipeline).indexOf(end)+1)+' · '+name
 const signature=JSON.stringify(chain.map(n=>[n.uid,n.name,n.params]))
 const error=!chain.some(isSfm)?'Подключите выход к ветке со SfM':
  mode===pairOptions[1]&&!pairCount?'В выборке нет пар. Выберите полный перебор.':''
 return {key:s.leaf+':'+end.uid,signature,outputName,label,mode,pairCount,error,output:end.uid}
}
function reconcileOutputs(s){
 const previous=s.outputs||[]
 s.outputs=outputSteps(s.pipeline).map(end=>{
  const info=outputInfo(s,end)
  const old=previous.find(r=>r.output===end.uid)
  if(old?.signature===info.signature)return {...old,...info,done:old.done&&!info.error}
  const prior=old?.job?.progress?.timings?{signature:old.signature,progress:{timings:old.job.progress.timings}}:old?.prior
  if(!prior)return {...info,done:false}
  const before=JSON.parse(prior.signature),after=JSON.parse(info.signature)
  let length=0
  while(length<after.length&&JSON.stringify(before[length])===JSON.stringify(after[length]))length++
  return {...info,done:false,prior:{...prior,length}}
 })
 const finished=new Set()
 for(const r of s.outputs.filter(r=>r.done)){
  for(const n of ancestry(s.pipeline,s.pipeline.find(n=>n.uid===r.output)))finished.add(n.uid)
 }
 for(const n of s.pipeline)n.done=finished.has(n.uid)
 s.done=s.outputs.some(r=>r.done)
 if(!s.outputs.some(r=>r.output===s.current))s.current=s.outputs[0]?.output
}
function saveStudio(){
 const s=samples[sample]
 s.pipeline=graphs[2]
 reconcileOutputs(s)
 save('samples'+id,samples)
}
function flattenResults(){
 const keys=checked.map(i=>results[i]?.key)
 results=samples.flatMap(s=>s.outputs.map(r=>({...r,sampleName:s.name,folder:s.folder,frames:s.frames,pairs:s.pairs,
  name:r.outputName||s.name+' · '+r.label+' · '+r.mode})))
 checked=keys.map(key=>results.findIndex(r=>r.key===key&&r.done)).filter(i=>i>=0)
 comparison=[...checked]
}
function calculateOutputs(s){
 if(!s.frames.length)return notify('В выборке нет кадров')
 saveStudio()
 if(!s.outputs.length)return notify('Добавьте «Выход» после SfM или плотной модели')
 const valid=s.outputs.filter(r=>!r.error)
 if(!valid.length)return notify(s.outputs[0].error)
 valid.forEach((result,i)=>{
  const path=ancestry(s.pipeline,s.pipeline.find(n=>n.uid===result.output))
  const dense=path.some(isDense)
  const variant=i+(result.mode===pairOptions[1]?1:0)
  const values=reconValues(s)
  values[1]=(0.62+variant*.08).toFixed(2)+'px'
  values[2]=String((dense?48210:8110)+variant*325)
  values[3]=dense?1337+variant*62:0
  const minutes=(dense?13:4)+variant
  const time=[Math.floor(minutes/60),minutes%60].map(v=>String(v).padStart(2,'0')).join(':')
  values[6]=time+':12'
  values[7]=time+':49'
  Object.assign(result,{done:true,poseId:Date.now()+'-'+result.key,values,view:(i+1)%3})
 })
 s.current=valid[0].output
 saveStudio();rememberDemo()
 render()
 notify('Готово: '+valid.length+' из '+s.outputs.length+' · демоданные')
}
function resultPanel(s){
 const result=s.outputs.find(r=>r.output===s.current)
 const select=s.outputs.length?'<label class="result-picker">Реконструкция<select onchange="selectOutput(+this.value)">'+s.outputs.map(r=>
  '<option value="'+r.output+'" '+(r===result?'selected':'')+'>'+esc(r.label)+' · '+r.mode+' ('+r.pairCount+')'+(r.done?'':r.job?' · '+jobStages[jobStage(r.job)]:' · Не запущено')+'</option>').join('')+'</select></label>':''
 if(live&&result?.job)return select+realPanel(result,s)
 const message=result?result.error:'Добавьте «Выход» после SfM или плотной модели'
 const model=result?.done?viewer({...result,name:result.outputName||s.name}):
  '<section class="panel viewer">'+bar(tag('3D-Модель'),'<em>'+esc(s.name)+'</em>')+
  '<div class="scene pending"><canvas aria-hidden="true"></canvas><div><h3>Запустите реконструкцию</h3>'+
  (message?'<p>'+message+'</p>':btn('▶　Запустить конвейер','run()','primary'))+'</div></div></section>'
 if(!result?.done)queueMicrotask(animateTemple)
 return select+model+stats([labels[0],'Ошибка реконструкции<br>СКО',labels[2],labels[6],labels[4]],[0,1,2,6,4].map(i=>result?.values?.[i]??'—'))
}
function selectOutput(uid){
 const s=samples[sample]
 s.current=uid
 refreshNodeTimes()
 $('.result-panel').innerHTML=resultPanel(s)
}

// A small procedural point cloud, unrelated to the selected dataset.
customElements.define('frame-loader',class extends HTMLElement{
 connectedCallback(){
  this.setAttribute('role','status')
  this.innerHTML='<canvas aria-hidden="true"></canvas><span>Обработка снимков…</span>'
  animateTemple(this.firstElementChild)
 }
})
function animateTemple(canvas=$('.pending canvas')){
 if(!canvas)return
 const ctx=canvas.getContext('2d'),points=[]
 const add=(x,y,z,accent=false)=>{
  const angle=Math.random()*Math.PI*2,r=1.5+Math.random()*2
  points.push([x,y,z,Math.sin(angle)*r,Math.cos(angle)*r,Math.random()*2,accent])
 }
 function rim(w,d,h,accent){
  for(const sign of [-1,1]){
   for(let x=-w;x<=w;x+=.036)add(x,h,sign*d,accent)
   for(let z=-d;z<=d;z+=.036)add(sign*w,h,z,accent)
  }
 }
 for(let i=0;i<3;i++)rim(1.48-i*.08,1.08-i*.08,-.92+i*.08,i===0)
 for(let i=0;i<6;i++)for(let j=0;j<4;j++){
  if(i&&i<5&&j&&j<3)continue
  const x=(i-2.5)*.46,z=(j-1.5)*.5
  for(let k=0;k<110;k++){
   const h=Math.random(),a=Math.random()*Math.PI*2
   const radius=h<.06||h>.93?.135:.086
   add(x+radius*Math.cos(a),h*1.17-.73,z+radius*Math.sin(a))
  }
 }
 rim(1.36,.98,.44);rim(1.41,1.02,.58,true)
 for(let i=0;i<=36;i++){
  const z=(i-18)/17,h=1.03-Math.abs(z)*.42
  for(let x=-1.42;x<=1.42;x+=.05)add(x,h,z,i===18)
 }
 canvas.width=1000;canvas.height=535
 const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches
 const start=performance.now()
 let last=-100
 function draw(t){
  if(!canvas.isConnected)return
  if(!reduced)requestAnimationFrame(draw)
  if(t-last<33)return
  last=t
  const seconds=(t-start)/1000,phase=reduced?4:(seconds+1.6)%10
  const angle=.53+seconds*.19,c=Math.cos(angle),s=Math.sin(angle)
  ctx.clearRect(0,0,1000,535)
  for(const [x,y,z,dx,dy,delay,accent] of points){
   const f=clamp((Math.min(phase,10-phase)*1.6-delay-y*.35)/2,0,1)
   const loose=1-f*f*(3-2*f)
   const depth=x*s+z*c,scale=153/(1-depth*.065)
   ctx.fillStyle=accent?'#d4ff00':'#e5e9e9'
   ctx.globalAlpha=(.63+.18*depth)*(1-.9*loose)
   const size=accent?3.5:2.5
   ctx.fillRect(500+scale*(x*c-z*s+dx*loose),250-scale*(y*.95-depth*.3+dy*loose),size,size)
  }
 }
 draw(start)
}
