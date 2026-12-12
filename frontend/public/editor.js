const reconstructionDocs=[ ['Находит ключевые точки и вычисляет дескрипторы SIFT для каждого кадра.','Находит ближайшие дескрипторы в других кадрах для получения соответствий.','Ограничивает поиск совпадений переданным списком пар кадров.'],
 ['Последовательно регистрирует камеры и строит разреженное облако точек.','Оценивает положения камер совместно по графу соответствий.','Совместно уточняет параметры камер и координаты точек, уменьшая ошибку репроекции.','Восстанавливает положения камер и структуру сцены по изображениям.'],
 ['Строит плотное облако точек по картам глубины с нескольких ракурсов и известным положениям камер.','Преобразует облако точек в полигональную поверхность.','Оценивает глубину и нормали по зарегистрированным камерам для плотной реконструкции COLMAP.','Строит плотное облако по разреженной модели и положениям камер с помощью OpenMVS.'],
 ['Передаёт результат этой ветки в анализ реконструкций. Подключите выход к SfM или плотной модели.']
]
function selectionDescription(name){
 if(name===outlet)return '<p class="description">Передаёт кадры и пары из подключённого модуля в студию реконструкции. Каждый выход создаёт одну выборку. От исходного модуля можно продолжить другие ветки.</p>'
 const sections=Object.entries(selectionDocs[name])
 const inline=line=>esc(line).replace(/`([^`]+)`/g,'<code>$1</code>')
 return '<div class="description module-doc">'+sections.map(([key,lines])=>{
  if(!lines.length)return '<p class="parallel">'+esc(key)+'</p>'
  const items=lines.map(line=>{
   if(line.startsWith('    - '))return '<p class="subitem">◦ '+inline(line.slice(6))+'</p>'
   return '<p>'+inline(line.replace(/^- /,'• '))+'</p>'
  }).join('')
  return '<section><h5>'+esc(key)+'</h5>'+items+'</section>'
 }).join('')+'<small>Параметры предварительные. В студии используются демоданные.</small></div>'
}
function lastSource(){
 return graphs[page].findLastIndex(s=>s.name!==outlet)
}
function describeModule(j,k){
 const name=libraries[page][j][k+2]
 const select='<label class="upstream">Подключить после<select id="upstream">'+graphs[page].map((s,i)=>s.name===outlet?'':'<option value="'+i+'" '+(i===lastSource()?'selected':'')+'>'+stepLabel(s)+'</option>').join('')+'</select></label>'
 const description=live?'<p class="description">'+moduleHelp(name)+'</p>':page===1?selectionDescription(name):'<p class="description">'+reconstructionDocs[j][k]+'</p>'
 dialog(icon(live?nodeIcon(name):moduleIcons[page][j][k])+'　'+name,description+select,
  cancel()+btn('＋ Добавить в конвейер','modal.close();appendModule('+j+','+k+',null,Number(document.getElementById(&quot;upstream&quot;).value))','primary'))
}
let draggingModule
function startModule(e,j,k){
 draggingModule={j,k}
 e.dataTransfer.effectAllowed='copy'
 e.dataTransfer.setData('text/plain',libraries[page][j][k+2])
 e.currentTarget.ondragend=()=>{draggingModule=null;document.querySelector('.receiver')?.classList.remove('receiver');document.querySelector('.dropping')?.classList.remove('dropping')}
}
document.addEventListener('dragover',e=>{
 const panel=e.target.closest('.pipeline')
 if(!draggingModule||!panel)return
 e.preventDefault()
 panel.classList.add('dropping')
 panel.querySelector('.receiver')?.classList.remove('receiver')
 e.target.closest('.node:not(.trash)')?.classList.add('receiver')
 e.dataTransfer.dropEffect='copy'
})
document.addEventListener('drop',e=>{
 const panel=e.target.closest('.pipeline')
 if(!draggingModule||!panel)return
 e.preventDefault()
 const {j,k}=draggingModule
 draggingModule=null
 const graph=panel.querySelector('.graph')
 const parent=e.target.closest('.node:not(.trash)')
 appendModule(j,k,parent?null:graph?localPoint(graph,e):null,parent?+parent.dataset.index:undefined)
})
function appendModule(j,k,point,from=lastSource()){
 const step=node(libraries[page][j][k+2])
 const steps=graphs[page]
 if(steps[from].name===outlet)return notify('Подключите модуль к источнику перед выходом')
 step.uid=Math.max(...steps.map(s=>s.uid))+1
 step.parent=steps[from].uid
 const parent=$('.graph')?.boxes?.[from]
 if(parent)step.position={x:parent.x,y:parent.y+122}
 if(point)step.position={x:point.x-132,y:point.y-41}
 graphs[page].push(step)
 yaml=false
 refreshGraph()
 queueMicrotask(()=>$('.graph .node[data-index="'+(graphs[page].length-1)+'"]')?.scrollIntoView({block:'nearest',inline:'nearest'}))
}
function localPoint(graph,e){
 const rect=graph.getBoundingClientRect(),scale=graph.offsetWidth/rect.width
 return {x:(e.clientX-rect.x)*scale,y:(e.clientY-rect.y)*scale}
}
const clamp=(v,min,max)=>Math.max(min,Math.min(v,max))
function freePosition(box,x,y,others,width){
 x=Math.max(16,x);y=Math.max(16,y)
 const limit=Math.max(width-box.w-16,x)
 const xs=[x,16,limit],ys=[y,16]
 for(const b of others){
  xs.push(b.x+b.w+22,b.x-box.w-22)
  ys.push(b.y+b.h+28,b.y-box.h-28)
 }
 let score=Infinity,best
 for(const a of xs)for(const b of ys){
  const distance=(a-x)**2+(b-y)**2
  if(a<16||a>limit||b<16||distance>=score)continue
  if(others.some(r=>a<r.x+r.w+18&&a+box.w+18>r.x&&b<r.y+r.h+18&&b+box.h+18>r.y))continue
  best={x:a,y:b};score=distance
 }
 return best
}
function place(box,point){
 Object.assign(box,point)
 box.el.style.left=box.x+'px'
 box.el.style.top=box.y+'px'
}
function layoutGraph(){
 const graph=$('.graph')
 if(!graph)return
 const viewport=graph.closest('.workspace')
 graph.style.width=viewport.clientWidth+'px'
 const rec=page===2,steps=graphs[page],width=graph.clientWidth
 graph.baseWidth=width
 const boxes=[]
 // Resolve percentage widths against the viewport, before extending the canvas.
 for(const el of graph.querySelectorAll('.node'))el.style.width=''
 for(const el of graph.querySelectorAll('.node')){
  const i=+el.dataset.index,trash=i===-1
  const step=trash?steps[0]:steps[i]
  const key=trash?'trashPosition':'position'
  const box={el,i,step,key,w:el.offsetWidth,h:el.offsetHeight}
  el.style.width=box.w+'px'
  const right=trash||(rec&&i%2===1)
  const x=right?width-box.w-18:!rec&&i===4?width*.46:16
  const row=rec?Math.floor(i/2):trash?0:i>=4?i-1:i
  const source=step.name===outlet&&boxes.find(b=>b.step.uid===step.parent)
  const point=step[key]||(source?{x:source.x+source.w-box.w,y:source.y+122}:{x,y:16+row*(rec?145:122)})
  place(box,freePosition(box,point.x,point.y,boxes,width))
  boxes.push(box)
 }
 graph.boxes=boxes
 if(!drawLinks(graph))treeLayout(graph)
}
// A depth-first layout gives each subtree a separate vertical range.
// Siblings share the trunk from their source when the grid has no free route.
function treeLayout(graph){
 const boxes=graph.boxes
 const children=new Map(boxes.map(b=>[b.step.uid,[]]))
 for(const b of boxes)if(b.i>0)children.get(b.step.parent).push(b)
 let row=0
 const paths=[]
 function visit(b,depth){
  const x=22+depth*14
  place(b,{x,y:16+row++*124})
  for(const child of children.get(b.step.uid)){
   visit(child,depth+1)
   const top=b.y+b.h,mid=child.y+18
   const line=[[x+7,top],[x+7,mid],[child.x,mid]]
   line.from=b.i;line.to=child.i
   paths.push(line)
  }
 }
 visit(boxes[0],0)
 const trash=boxes.find(b=>b.i===-1)
 if(trash)place(trash,{x:graph.clientWidth-trash.w-16,y:16})
 drawLinks(graph,paths)
}
const graphResize=new ResizeObserver(entries=>{
 for(const e of entries)if(!e.target.isConnected)graphResize.unobserve(e.target)
 if(entries.some(e=>e.target.isConnected&&e.target.clientWidth!==e.target.lastWidth))layoutGraph()
})
function drawLinks(graph,forced){
 const boxes=graph.boxes
 const width=Math.ceil(Math.max(graph.baseWidth,...boxes.map(b=>b.x+b.w+16)))
 graph.style.width=width+'px' 
 const viewport=graph.closest('.workspace')
 if(!viewport.lastWidth)graphResize.observe(viewport)
 viewport.lastWidth=viewport.clientWidth
 const height=Math.max(page===1?620:257,...boxes.map(b=>b.y+b.h+24))
 graph.style.height=height+'px'
 sizeCanvas(graph)
 const nodes=boxes.filter(b=>b.i>=0)
 const indices=new Map(nodes.map(b=>[b.step.uid,b.i]))
 const edges=nodes.slice(1).map(b=>[indices.get(b.step.parent),b.i])
 const links=forced||routeGraph(boxes,edges,width,height)
 const svg=graph.querySelector('svg')
 svg.setAttribute('viewBox','0 0 '+width+' '+height)
 svg.innerHTML=links.map(line=>{
  const ends=[line[0],line.at(-1)]
  return '<polyline data-from="'+nodes[line.from].step.uid+'" data-to="'+nodes[line.to].step.uid+'" points="'+line.join(' ')+'"/>'+ends.map(([x,y])=>'<rect x="'+(x-3)+'" y="'+(y-3)+'" width="6" height="6"/>').join('')
 }).join('')
 return links.length===edges.length
}

// Route on a shared orthogonal grid. Reserve node interiors and previously
// used paths. The cost of a bend favours long, straight segments.
function routeGraph(boxes,edges,width,height){
 const unit=5,cols=Math.floor(width/unit),rows=Math.floor(height/unit),size=cols*rows
 const blocked=new Uint8Array(size)
 const cell=(x,y)=>Math.round(y/unit)*cols+Math.round(x/unit)
 const xy=i=>[i%cols*unit,Math.floor(i/cols)*unit]
 for(let i=0;i<size;i++)if(i%cols===0||i%cols===cols-1||i<cols||i>=size-cols)blocked[i]=1
 for(const b of boxes){
  for(let y=Math.floor((b.y-5)/unit);y<=Math.ceil((b.y+b.h+5)/unit);y++)
   blocked.fill(1,y*cols+Math.floor((b.x-5)/unit),y*cols+Math.ceil((b.x+b.w+5)/unit)+1)
 }
 function ports(b){
  const ports=new Map()
  for(const offset of [20,Math.round(b.w/2),b.w-20]){
   const x=Math.round((b.x+offset)/unit)*unit
   ports.set(cell(x,b.y-13),[x,b.y])
   ports.set(cell(x,b.y+b.h+13),[x,b.y+b.h])
  }
  for(const offset of [15,42,66]){
   const y=Math.round((b.y+offset)/unit)*unit
   ports.set(cell(b.x-13,y),[b.x,y])
   ports.set(cell(b.x+b.w+13,y),[b.x+b.w,y])
  }
  return ports
 }
 function connect(a,b){
  const start=ports(a),end=ports(b)
  // Prefer a straight run or a centred dogleg when there is a clear corridor.
  function corridor(vertices){
   const cells=[]
   for(let j=1;j<vertices.length;j++){
    const from=vertices[j-1],to=vertices[j]
    const step=Math.sign(to-from)*(Math.abs(to-from)>=cols?cols:1)
    if(!step)continue
    for(let k=from;k!==to+step;k+=step){
     if(blocked[k])return
     cells.push(k)
    }
   }
   for(const k of cells)blocked[k]=1
   return vertices.map(xy)
  }
  const left=a.x+a.w<b.x, right=b.x+b.w<a.x
  if(Math.max(b.x-a.x-a.w,a.x-b.x-b.w)>=26&&(left||right)&&Math.abs(a.y-b.y)<30){
   const y=Math.round((Math.max(a.y,b.y)+16)/unit)*unit
   const x1=left?a.x+a.w:a.x,x2=left?b.x:b.x+b.w
   const path=corridor([cell(x1+(left?11:-11),y),cell(x2+(left?-11:11),y)])
   if(path)return [[x1,y],[x2,y]]
  }
  if(b.y-a.y-a.h>=30){
   const x1=Math.round((a.x+20)/unit)*unit,x2=Math.round((b.x+20)/unit)*unit
   const mid=Math.round((a.y+a.h+b.y)/2/unit)*unit
   const path=corridor([cell(x1,a.y+a.h+13),cell(x1,mid),cell(x2,mid),cell(x2,b.y-13)])
   if(path)return [[x1,a.y+a.h],[x1,mid],[x2,mid],[x2,b.y]]
  }
  const prev=new Int32Array(size).fill(-1),cost=new Int32Array(size).fill(1e9)
  const queue=[[]]
  for(const i of start.keys())if(!blocked[i]){queue[0].push(i);cost[i]=0;prev[i]=i}
  for(let d=0;d<queue.length;d++)for(const cur of queue[d]||[]){
   if(cost[cur]!==d)continue
   if(end.has(cur)){
    const path=[end.get(cur)]
    let p=cur,child=cur
    while(true){
     blocked[p]=1
     if(p===cur||p===prev[p]||child-p!==p-prev[p])path.push(xy(p))
     if(p===prev[p])break
     child=p;p=prev[p]
    }
    path.push(start.get(p))
    return path.reverse()
   }
   for(const step of [1,-1,cols,-cols]){
    const next=cur+step
    if(blocked[next])continue
    const weight=d+1+(cur!==prev[cur]&&cur-prev[cur]!==step?6:0)
    if(weight>=cost[next])continue
    cost[next]=weight;prev[next]=cur
    ;(queue[weight]??=[]).push(next)
   }
  }
 }
 const paths=[]
 for(const [a,b] of edges){
  const path=connect(boxes[a],boxes[b])
  if(path){path.from=a;path.to=b;paths.push(path)}
 }
 return paths
}
document.addEventListener('pointerdown',e=>{
 const el=e.target.closest('.graph .node')
 if(!el||e.target.closest('button')||e.button!==0)return
 const graph=el.parentElement,box=graph.boxes.find(b=>b.el===el)
 const start=localPoint(graph,e),origin={x:box.x,y:box.y}
 const others=graph.boxes.filter(b=>b!==box)
 el.setPointerCapture(e.pointerId)
 el.classList.add('moving')
 const viewport=graph.closest('.workspace')
 let valid=origin,frame,pointer
 function move(){
  const p=localPoint(graph,pointer)
  const point=freePosition(box,origin.x+p.x-start.x,origin.y+p.y-start.y,others,graph.clientWidth)
  place(box,point)
  if(drawLinks(graph))valid=point
  else {place(box,valid);if(!drawLinks(graph))treeLayout(graph)}
 }
 function pan(){
  if(!el.isConnected||!el.hasPointerCapture(e.pointerId))return
  const rect=viewport.getBoundingClientRect()
  const edge=36
  const dx=clamp((pointer.clientX-rect.right+edge)/3,0,14)
          -clamp((rect.left+edge-pointer.clientX)/3,0,14)
  if(!dx)return
  const before=viewport.scrollLeft
  viewport.scrollLeft+=Math.sign(dx)*Math.ceil(Math.abs(dx))
  if(viewport.scrollLeft===before)return
  move()
  frame=requestAnimationFrame(pan)
 }
 el.onpointermove=event=>{
  pointer=event
  move()
  cancelAnimationFrame(frame)
  frame=requestAnimationFrame(pan)
 }
 el.onlostpointercapture=()=>{
  cancelAnimationFrame(frame)
  el.onpointermove=null
  el.classList.remove('moving')
  box.step[box.key]=valid
 }
})

// A step has one upstream source. Any number of steps can reference it.
function prepareSteps(steps){
 steps.forEach((s,i)=>{
  if(s.trash===undefined)s.trash=[dup,uniform,cuts].includes(s.name)
  if(s.uid==null)s.uid=i+1
  if(s.parent!==undefined)return
  // Upgrade pipelines saved by the old linear editor.
  let previous=i-1
  if(!live&&i>=2&&steps[i-1].name===mask&&s.name===uniform)previous=i-2
  if(!live&&i>=3&&steps[i-2].name===mask&&steps[i-1].name===uniform&&s.name===cuts)previous=i-2
  s.parent=steps[previous]?.uid??null
 })
 return steps
}
function ancestry(steps,step){
 const chain=[]
 while(step){
  chain.unshift(step)
  step=steps.find(s=>s.uid===step.parent)
 }
 return chain
}
function leaves(steps){
 const parents=new Set(steps.map(s=>s.parent))
 return steps.filter(s=>!parents.has(s.uid))
}
function stepLabel(step){return '#'+step.uid+' · '+step.name}
function branchMenu(i){
 const steps=graphs[page],source=steps[i]
 const choices=libraries[page].map(([group,code,...names],j)=>
  '<section><h5>'+group+'</h5>'+names.map((name,k)=>btn(icon(live?nodeIcon(name):moduleIcons[page][j][k])+' '+name,'modal.close();appendModule('+j+','+k+',null,'+i+')','option')).join('')+'</section>').join('')
 const unavailable=ancestry(steps,source)
 const targets=steps.map((s,k)=>unavailable.includes(s)||s.parent===source.uid?'':btn(stepLabel(s),'modal.close();connectSteps('+i+','+k+')','option')).join('')
 dialog('Выход • '+stepLabel(source),'<h3>Добавить ветку</h3><div class="branches">'+choices+'</div>'+
 (targets?'<details><summary>Переподключить существующий модуль</summary>'+targets+'</details>':''),cancel())
}
function connectSteps(i,k){
 const steps=graphs[page],source=steps[i],target=steps[k]
 if(source.name===outlet)return
 if(!target||k===0||ancestry(steps,source).includes(target))return notify('Нельзя замкнуть ветку в цикл')
 target.parent=source.uid
 refreshGraph()
}
function portsFor(i){
 if(i<0)return trashInputs()
 return '<button class="branch" title="Добавить ветку или протянуть связь к модулю" aria-label="Добавить ветку после '+esc(graphs[page][i].name)+'" onclick="branchMenu('+i+')">+</button>'+
  (page===1&&i>0?trashPort(i):'')
}
document.addEventListener('pointerdown',e=>{
 const button=e.target.closest('.branch')
 if(!button||e.button!==0)return
 const graph=button.closest('.graph'),source=button.closest('.node')
 const origin=localPoint(graph,e)
 const wire=document.createElementNS('http://www.w3.org/2000/svg','path')
 graph.querySelector('svg').append(wire)
 let dragged=false,target
 button.setPointerCapture(e.pointerId)
 button.onpointermove=event=>{
  const p=localPoint(graph,event)
  if(!dragged&&Math.hypot(p.x-origin.x,p.y-origin.y)<5)return
  dragged=true
  wire.setAttribute('d','M'+origin.x+' '+origin.y+' V'+p.y+' H'+p.x)
  target?.classList.remove('receiver')
  target=document.elementFromPoint(event.clientX,event.clientY)?.closest('.node')
  if(target&&target!==source)target.classList.add('receiver')
 }
 function finish(event){
  button.onpointermove=button.onpointerup=button.onpointercancel=null
  wire.remove()
  target?.classList.remove('receiver')
  if(!dragged)return
  const click=button.onclick
  button.onclick=null
  setTimeout(()=>button.onclick=click,0)
  if(event.type==='pointerup'&&target){
   const i=+source.dataset.index
   if(target.classList.contains('trash')){
    if(i>0&&!graphs[1][i].trash)toggleTrash(i)
   }else connectSteps(i,+target.dataset.index)
  }
 }
 button.onpointerup=button.onpointercancel=finish
})
