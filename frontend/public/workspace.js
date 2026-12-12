// The viewport belongs to the current pipeline, independently of its saved topology.
const viewports=new WeakMap()
function pipelineView(){
 const nodes=graphs[page]
 if(!viewports.has(nodes))viewports.set(nodes,{scale:100,left:0,top:0})
 return viewports.get(nodes)
}
function scaleControls(){
 return '<div class="scale-controls">'+
  btn('−','scalePipeline(-10)')+btn(pipelineView().scale+'%','scalePipeline(0)','scale-value')+
  btn('+','scalePipeline(10)')+'</div>'
}
function sizeCanvas(graph){
 const stage=graph.parentElement,ratio=pipelineView().scale/100
 graph.style.transform='scale('+ratio+')'
 stage.style.width=Math.ceil(graph.offsetWidth*ratio)+'px'
 stage.style.height=Math.ceil(graph.offsetHeight*ratio)+'px'
 drawGrain(stage.parentElement,ratio)
}
function rememberScroll(el){
 if(!el.isConnected)return
 const state=pipelineView()
 Object.assign(state,{left:el.scrollLeft,top:el.scrollTop})
 drawGrain(el,state.scale/100)
}
function scalePipeline(delta,event){
 const el=$('.workspace'),graph=el.querySelector('.graph'),state=pipelineView()
 const old=state.scale
 state.scale=delta?clamp(old+delta,40,200):100
 const rect=el.getBoundingClientRect(),factor=el.offsetWidth/rect.width
 const x=event?(event.clientX-rect.x)*factor:el.clientWidth/2
 const y=event?(event.clientY-rect.y)*factor:el.clientHeight/2
 const left=(el.scrollLeft+x)*state.scale/old-x,top=(el.scrollTop+y)*state.scale/old-y
 sizeCanvas(graph)
 el.scrollTo(delta?left:0,delta?top:0)
 rememberScroll(el)
 $('.scale-value').textContent=state.scale+'%'
}
document.addEventListener('wheel',e=>{
 if(!(e.ctrlKey||e.metaKey)||!e.target.closest('.workspace'))return
 e.preventDefault()
 scalePipeline(e.deltaY<0?10:-10,e)
},{passive:false})

function channelColor(uid){
 return 'hsl('+Math.round((uid-2)*137.508%360)+' 95% 65%)'
}
function trashPort(i,receiver=false){
 const step=graphs[1][i]
 const action=step.trash?'Отключить от шредера':'Подключить к шредеру'
 const title=action+' · '+step.name
 return '<button class="trash-port" data-channel="'+step.uid+'" style="--channel:'+channelColor(step.uid)+'" title="'+esc(title)+'" aria-label="'+esc(title)+'" aria-pressed="'+!!step.trash+'" onclick="toggleTrash('+i+')">'+icon(2027)+'</button>'
}
function trashInputs(){
 return '<footer class="trash-inputs">'+graphs[1].map((s,i)=>s.trash?trashPort(i,true):'').join('')+'</footer>'
}
function toggleTrash(i){
 const step=graphs[1][i]
 step.trash=!step.trash
 const node=$('.node[data-index="'+i+'"]')
 node.querySelector('.trash-port').outerHTML=trashPort(i)
 $('.graph .trash').outerHTML=shredder()
 layoutGraph()
}
function shredder(){
 const connected=graphs[1].filter(s=>s.trash)
 const frames=connected.some(s=>!isGraphStep(s))?total-selected.length:0
 const pairs=connected.some(isGraphStep)?live&&!samplingReady()?'—':total*(total-1)/2-selectedRanks().size:0
 return graphNode({name:'Шредер',params:['Кадров: '+frames,'Пар кадров: '+pairs]},-1)
}
for(const type of ['pointerover','pointerout','focusin','focusout']){
 document.addEventListener(type,event=>{
  const port=event.target.closest('.trash-port')
  if(!port)return
  const on=type==='pointerover'||type==='focusin'
  for(const peer of document.querySelectorAll('[data-channel="'+port.dataset.channel+'"]')){
   peer.classList.toggle('paired',on)
  }
 })
}

// Hash world coordinates so returning to a point restores the same grain.
// Only the visible area needs a buffer, even on very wide graphs.
function drawGrain(viewport,ratio){
 const canvas=viewport.querySelector('.grain canvas')
 const pitch=1.5*ratio
 const x0=Math.floor(viewport.scrollLeft/pitch),y0=Math.floor(viewport.scrollTop/pitch)
 const w=Math.ceil(viewport.clientWidth/pitch),h=Math.ceil(viewport.clientHeight/pitch)
 canvas.style.width=viewport.clientWidth+'px'
 canvas.style.height=viewport.clientHeight+'px'
 const key=[w,h,x0,y0,ratio].join('/')
 if(canvas.grainKey===key)return
 canvas.grainKey=key
 const ctx=canvas.getContext('2d',{alpha:false})
 if(canvas.width!==w||canvas.height!==h||!canvas.buffer){
  canvas.width=w
  canvas.height=h
  canvas.buffer=ctx.createImageData(w,h)
 }
 const pixels=canvas.buffer.data
 let i=0
 for(let y=y0;y<y0+h;y++){
  const row=Math.imul(y,0x1f123bb5)
  for(let x=x0;x<x0+w;x++){
   let hash=row^Math.imul(x,0x5f356495)
   hash=Math.imul(hash^(hash>>>16),0x7feb352d)
   const shade=(hash>>>31)?26:9
   pixels[i++]=shade
   pixels[i++]=shade
   pixels[i++]=shade
   pixels[i++]=255
  }
 }
 ctx.putImageData(canvas.buffer,0,0)
}
