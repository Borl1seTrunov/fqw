import * as THREE from 'three'
import {PLYLoader} from '/vendor/PLYLoader.js'
import {OrbitControls} from '/vendor/OrbitControls.js'

const directions=[new THREE.Vector3(1,0,0),new THREE.Vector3(0,1,0),new THREE.Vector3(0,0,1)]
const mouseAxes=[directions[0],directions[2],directions[1]]

function drawAxes(groups,camera){
 const inverse=camera.getWorldQuaternion(new THREE.Quaternion()).invert()
 directions.forEach((axis,i)=>{
  const v=axis.clone().applyQuaternion(inverse)
  const x=v.x*32,y=-v.y*32
  const length=Math.hypot(x,y)
  const angle=Math.atan2(y,x)*180/Math.PI
  const arrow=length>7?'m-5 -3 5 3 -5 3':''
  const [line,label]=groups[i].children
  line.setAttribute('d','M0 0H'+length+arrow)
  line.setAttribute('transform','rotate('+angle+')')
  label.setAttribute('x',v.x*42)
  label.setAttribute('y',-v.y*42)
 })
}

// Demo cards only have a photograph. Give each scanline depth from its silhouette.
async function demoCloud(url){
 const image=new Image()
 image.src=url
 await image.decode()
 const canvas=document.createElement('canvas')
 const w=canvas.width=Math.min(image.naturalWidth,560)
 const h=canvas.height=Math.round(w*image.naturalHeight/image.naturalWidth)
 const ctx=canvas.getContext('2d')
 ctx.drawImage(image,0,0,w,h)
 const pixels=ctx.getImageData(0,0,w,h).data
 const vertices=[],colors=[]
 const color=new THREE.Color()
 for(let y=0;y<h;y++){
  const visible=x=>pixels[4*(y*w+x)+3]>100&&pixels[4*(y*w+x)]>19
  let l=0,r=w-1
  while(l<r&&!visible(l))l++
  while(r>l&&!visible(r))r--
  for(let x=l;x<=r;x++){
   if(!visible(x))continue
   const z=Math.sqrt((x-l)*(r-x))*.72
   const offset=4*(y*w+x)
   color.setRGB(pixels[offset]/255,pixels[offset+1]/255,pixels[offset+2]/255,THREE.SRGBColorSpace)
   vertices.push(x,-y,z,x,-y,-z)
   colors.push(color.r,color.g,color.b,color.r,color.g,color.b)
  }
 }
 const geometry=new THREE.BufferGeometry()
 geometry.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3))
 geometry.setAttribute('color',new THREE.Float32BufferAttribute(colors,3))
 return geometry
}

function cameraMarkers(locations,extent){
 const markers=new THREE.InstancedMesh(new THREE.ConeGeometry(.023*extent,.06*extent,4),
  new THREE.MeshBasicMaterial({color:0xd4ff00}),locations.length)
 locations.forEach((v,i)=>{
  const q=new THREE.Quaternion().setFromUnitVectors(directions[1],v.clone().normalize().negate())
  markers.setMatrixAt(i,new THREE.Matrix4().compose(v,q,new THREE.Vector3(1,1,1)))
 })
 return markers
}

// The markers may be scaled to fit the overview. The viewing positions never are.
function cameraTour(view,host,canvas,markers,locations,reconstruction,overview,controls,model){
 const camera=new THREE.PerspectiveCamera()
 const hud=document.createElement('div')
 hud.className='camera-tour'
 hud.hidden=true
 hud.innerHTML='<button aria-label="Предыдущая камера">←</button><span aria-live="polite"></span><button aria-label="Следующая камера">→</button><button title="Вернуться к обзору">R · Обзор</button>'
 host.append(hud)
 const label=hud.querySelector('span')
 const [left,right,back]=hud.querySelectorAll('button')
 const tools=host.querySelectorAll('.controls > button')
 const hint=host.querySelector('.details')
 const groups=host.querySelectorAll('.axes g')
 const pointSize=model.material.size
 const abort=new AbortController()
 const ray=new THREE.Raycaster()
 const pointer=new THREE.Vector2()
 let data,loading,index=-1,pending=null
 canvas.tabIndex=0
 function load(){
  if(!loading)loading=fetch('/api/runs/'+encodeURIComponent(view.dataset.pose)+'/views',{signal:abort.signal})
   .then(response=>{
    if(!response.ok)throw Error('Параметры камер недоступны')
    return response.json()
   }).then(result=>{
    if(result.views.length!==locations.length)throw Error('Список камер изменился')
    data=result
    if(pending!==null)selectMarker(pending)
   }).catch(error=>{
    loading=null
    if(error.name!=='AbortError'&&pending!==null){
     pending=null
     notify('Не удалось загрузить параметры камер')
     view.refresh()
    }
   })
 }
 function show(next){
  index=(next+data.views.length)%data.views.length
  const {marker,name,rotation}=data.views[index]
  const [w,x,y,z]=rotation
  camera.position.copy(locations[marker]).applyMatrix4(reconstruction.matrix)
  // COLMAP world-to-camera (right, down, forward) to Three.js camera-to-world.
  camera.quaternion.set(x,y,z,w).normalize().invert()
   .multiply(new THREE.Quaternion(1,0,0,0)).premultiply(reconstruction.quaternion)
  const {width,height,cx,cy,focal}=data
  const near=.0001,scale=near/focal
  camera.projectionMatrix.makePerspective(-cx*scale,(width-cx)*scale,cy*scale,(cy-height)*scale,near,10000)
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert()
  label.textContent='Камера '+(index+1)+' / '+data.views.length+' · '+name
  label.title=name
  view.closeAngles()
  view.refresh()
  canvas.focus({preventScroll:true})
 }
 function selectMarker(marker){
  pending=marker
  if(!data){view.refresh();load();return}
  pending=null
  const next=data.views.findIndex(v=>v.marker===marker)
  if(next>=0)show(next)
 }
 function exit(){
  if(index<0&&pending===null)return false
  index=-1
  pending=null
  view.refresh()
  return true
 }
 left.onclick=()=>show(index-1)
 right.onclick=()=>show(index+1)
 back.onclick=exit
 host.addEventListener('keydown',event=>{
  if((index<0&&pending===null)||event.altKey||event.metaKey||event.ctrlKey)return
  if(event.code==='KeyR'||event.key.toLowerCase()==='r')exit()
  else if(index>=0&&event.key==='ArrowLeft')show(index-1)
  else if(index>=0&&event.key==='ArrowRight')show(index+1)
  else return
  event.preventDefault()
 },{signal:abort.signal})
 function hit(event){
  if(!markers.visible||!view.dataset.pose||view.hasAttribute('demo'))return
  const rect=canvas.getBoundingClientRect()
  pointer.set(2*(event.clientX-rect.left)/rect.width-1,1-2*(event.clientY-rect.top)/rect.height)
  ray.setFromCamera(pointer,overview)
  return ray.intersectObject(markers,false)[0]?.instanceId
 }
 return {
  hit,selectMarker,exit,
  get marker(){return index<0?pending:data.views[index].marker},
  get active(){return index>=0||pending!==null},
  update(){
   const visible=view.hasAttribute('show-cameras')
   if(!visible){index=-1;pending=null}
   if(visible&&!data&&!view.hasAttribute('demo'))load()
   controls.enabled=!this.active
   hud.hidden=index<0
   hint.hidden=index>=0
   for(const i of [0,1,2,5])tools[i].disabled=this.active
   markers.visible=visible&&index<0
   canvas.style.cursor=this.active?'default':''
  },
  render(renderer,scene){
   const active=index>=0
   const width=view.clientWidth,height=view.clientHeight
   if(active){
    const scale=Math.min(width/data.width,height/data.height)
    const w=data.width*scale,h=data.height*scale
    renderer.setViewport((width-w)/2,(height-h)/2,w,h)
   }else renderer.setViewport(0,0,width,height)
   // Three.js attenuates points by distance alone, independent of the lens.
   if(model.isPoints){
    const lens=active?2*data.focal/data.height*Math.tan(THREE.MathUtils.degToRad(overview.fov/2)):1
    model.material.size=pointSize*lens
   }
   const current=active?camera:overview
   drawAxes(groups,current)
   renderer.render(scene,current)
  },
  dispose(){abort.abort();hud.remove()}
 }
}

class GeometryView extends HTMLElement{
 static observedAttributes=['paused','show-cameras','sparse']
 attributeChangedCallback(){this.refresh?.()}
 async connectedCallback(){
  this.textContent='Загрузка геометрии…'
  const demo=this.getAttribute('demo')
  try{
   const geometry=demo?await demoCloud(demo):await new PLYLoader().loadAsync(this.getAttribute('src'))
   if(!this.isConnected){geometry.dispose();return}
   const host=this.parentElement
   const renderer=new THREE.WebGLRenderer({antialias:true})
   renderer.setPixelRatio(Math.min(2,devicePixelRatio))
   const canvas=renderer.domElement
   this.replaceChildren(canvas)
   const scene=new THREE.Scene()
   const camera=new THREE.PerspectiveCamera(42,1,.001,10000)
   const orbit=new THREE.Group()
   scene.add(orbit)
   orbit.add(camera)
   const initialDistance=4.6
   camera.position.z=initialDistance
   // OrbitControls realigns its camera with world up. Keep pan and zoom
   // in local coordinates so only the orbit group sets the viewing angle.
   const controlCamera=camera.clone()
   const controls=new OrbitControls(controlCamera,canvas)
   controls.enableRotate=false
   controls.mouseButtons={LEFT:null,RIGHT:null,MIDDLE:null}
   const mesh=geometry.index?.count>0
   const positions=geometry.attributes.position
   const middle=new THREE.Vector3()
   for(let i=0;i<positions.count;i++)middle.add(new THREE.Vector3().fromBufferAttribute(positions,i))
   middle.divideScalar(positions.count)
   const distances=[]
   for(let i=0;i<positions.count;i++)distances.push(new THREE.Vector3().fromBufferAttribute(positions,i).distanceTo(middle))
   distances.sort((a,b)=>a-b)
   const radius=distances[Math.floor(.98*distances.length)]||1
   geometry.translate(-middle.x,-middle.y,-middle.z)
   geometry.scale(1/radius,1/radius,1/radius)
   // MVS colors already include illumination from the photographs.
   const photocolor=this.hasAttribute('photocolor')&&geometry.hasAttribute('color')
   if(mesh&&!photocolor)geometry.computeVertexNormals()
   const model=mesh?new THREE.Mesh(geometry,photocolor?
    new THREE.MeshBasicMaterial({vertexColors:true,side:THREE.DoubleSide}):
    new THREE.MeshStandardMaterial({vertexColors:true,side:THREE.DoubleSide,roughness:.88})):
    new THREE.Points(geometry,new THREE.PointsMaterial({vertexColors:true,size:demo ? .013 : .016}))
   const reconstruction=new THREE.Group()
   reconstruction.add(model)
   scene.add(reconstruction,new THREE.HemisphereLight(0xffffff,0x9398aa,1.8))
   const sun=new THREE.DirectionalLight(0xffffff,2.4)
   sun.position.set(1,2,4)
   scene.add(sun)
   const locations=demo?Array.from({length:Number(this.getAttribute('count'))},(_,i)=>{
    const angle=i*2*Math.PI/Number(this.getAttribute('count'))
    return new THREE.Vector3(1.6*Math.cos(angle),.25,1.6*Math.sin(angle))
   }):JSON.parse(this.getAttribute('cameras')).map(c=>new THREE.Vector3(...c).sub(middle).divideScalar(radius))
   const extent=locations.reduce((max,v)=>Math.max(max,v.length()),1)
   // Fit distant camera markers around the model without changing its zoom.
   const markerScale=Math.min(1,1.22/extent)
   const markers=cameraMarkers(locations,extent)
   markers.scale.setScalar(markerScale)
   const scaleNote=document.createElement('div')
   scaleNote.textContent=demo?'Демо-ракурсы':'Нажмите на камеру для просмотра'+(markerScale<1?' · Масштаб позиций ×'+markerScale.toFixed(2):'')
   host.querySelector('.details').append(scaleNote)
   reconstruction.add(markers)
   const basis=this.getAttribute('orientation')?.split(',').map(Number)
   if(basis?.length===9)reconstruction.applyMatrix4(new THREE.Matrix4().setFromMatrix3(new THREE.Matrix3().set(...basis)))
   const sparseIndex=demo?new THREE.Uint32BufferAttribute(
    Array.from({length:Math.floor(positions.count/9)},(_,i)=>i*9),1):null
   const initial=new THREE.Quaternion().setFromEuler(new THREE.Euler(-.18,.36,0,'YXZ'))
   const storageKey='camera:'+this.dataset.pose
   let previous=this.previousPose
   if(!previous){
    try{
     const saved=JSON.parse(localStorage.getItem(storageKey))
     if(saved){
      previous={
       rotation:new THREE.Quaternion().fromArray(saved.rotation),
       vertical:new THREE.Vector3().fromArray(saved.vertical),
       position:new THREE.Vector3().fromArray(saved.position),
       target:new THREE.Vector3().fromArray(saved.target)
      }
      if(!this.hasAttribute('paused'))host.querySelector('.controls button').click()
     }
    }catch(error){console.warn('Не удалось восстановить ракурс',error)}
   }
   orbit.quaternion.copy(previous?.rotation||initial)
   controls.update()
   controls.saveState()
   if(previous){
    controlCamera.position.copy(previous.position)
    controls.target.copy(previous.target)
    controls.update()
   }
   const vertical=previous?.vertical?.clone()||directions[1].clone()
   const tour=cameraTour(this,host,canvas,markers,locations,reconstruction,camera,controls,model)
   this.pose=()=>({marker:tour.marker,vertical:vertical.clone(),rotation:orbit.quaternion.clone(),position:camera.position.clone(),target:controls.target.clone()})
   const zoom=host.querySelector('.details b')
   const draw=()=>{
    camera.position.copy(controlCamera.position)
    zoom.textContent=Math.round(100*initialDistance/controls.getDistance())+'%'
    tour.render(renderer,scene)
   }
   controls.addEventListener('change',draw)
   const observer=new ResizeObserver(()=>{
    const w=this.clientWidth,h=this.clientHeight
    if(!w||!h)return
    renderer.setSize(w,h,false)
    camera.aspect=w/h
    camera.updateProjectionMatrix()
    draw()
   })
   observer.observe(this)

   let drag=null,lastTime=0
   const tick=time=>{
    if(!drag&&lastTime){
     orbit.rotateOnWorldAxis(vertical,Math.min(time-lastTime,80)*.00032)
     draw()
    }
    lastTime=time
   }
   this.refresh=()=>{
    tour.update()
    scaleNote.hidden=!markers.visible
    if(demo)geometry.setIndex(this.hasAttribute('sparse')?sparseIndex:null)
    lastTime=0
    renderer.setAnimationLoop(tour.active||this.hasAttribute('paused')?null:tick)
    draw()
   }
   const toggle=host.querySelector('.angle-toggle')
   const panel=host.querySelector('.angle-panel')
   const slider=panel.querySelector('input')
   const base=new THREE.Quaternion()
   const presets={
    front:new THREE.Quaternion(),
    side:new THREE.Quaternion().setFromAxisAngle(directions[1],Math.PI/2),
    top:new THREE.Quaternion().setFromAxisAngle(directions[0],-Math.PI/2)
   }
   function roll(degrees){
    if(degrees>180)degrees-=360
    if(degrees< -180)degrees+=360
    slider.value=degrees
    panel.querySelector('output').value=degrees+'°'
    // Local Z corrects the tilt in the image plane, independent of the model axes.
    orbit.quaternion.copy(base)
    orbit.rotateZ(THREE.MathUtils.degToRad(degrees))
    vertical.copy(directions[1]).applyQuaternion(orbit.quaternion).normalize()
    draw()
   }
   this.closeAngles=()=>{
    panel.hidden=true
    toggle.setAttribute('aria-expanded','false')
   }
   toggle.disabled=false
   toggle.onclick=()=>{
    if(!panel.hidden)return this.closeAngles()
    if(!this.hasAttribute('paused'))host.querySelector('.controls button').click()
    base.copy(orbit.quaternion)
    slider.value=0
    panel.querySelector('output').value='0°'
    panel.hidden=false
    toggle.setAttribute('aria-expanded','true')
   }
   slider.oninput=()=>roll(+slider.value)
   for(const button of panel.querySelectorAll('[data-view]')){
    button.onclick=()=>{
     base.copy(presets[button.dataset.view])
     roll(0)
    }
   }
   for(const button of panel.querySelectorAll('[data-roll]')){
    button.onclick=()=>roll(+slider.value+Number(button.dataset.roll))
   }
   panel.querySelector('.angle-done').onclick=()=>{
    try{
     localStorage.setItem(storageKey,JSON.stringify({
      rotation:orbit.quaternion.toArray(),vertical:vertical.toArray(),
      position:camera.position.toArray(),target:controls.target.toArray()
     }))
     this.closeAngles()
    }catch{notify('Не удалось сохранить ракурс в браузере')}
   }
   this.resetView=()=>{
    if(tour.exit())return
    localStorage.removeItem(storageKey)
    this.closeAngles()
    vertical.copy(directions[1])
    orbit.quaternion.copy(initial)
    controls.reset()
    draw()
   }
   canvas.addEventListener('contextmenu',e=>e.preventDefault())
   canvas.addEventListener('pointerdown',e=>{
    this.closeAngles()
    if(tour.active){canvas.focus({preventScroll:true});return}
    if(drag||!mouseAxes[e.button])return
    const marker=e.button===0?tour.hit(e):undefined
    if(marker!==undefined){
     e.preventDefault()
     e.stopImmediatePropagation()
     canvas.setPointerCapture(e.pointerId)
     drag={id:e.pointerId,x:e.clientX,y:e.clientY,axis:mouseAxes[0],marker}
     return
    }
    const tool=e.button===0?Number(host.dataset.tool||0):0
    controls.mouseButtons.LEFT=tool===1?THREE.MOUSE.PAN:tool===2?THREE.MOUSE.DOLLY:null
    if(tool)return
    e.preventDefault()
    e.stopImmediatePropagation()
    canvas.setPointerCapture(e.pointerId)
    drag={id:e.pointerId,x:e.clientX,y:e.clientY,axis:mouseAxes[e.button]}
   },true)
   canvas.addEventListener('pointermove',e=>{
    if(!drag){
     if(!tour.active)canvas.style.cursor=tour.hit(e)!==undefined?'pointer':''
     return
    }
    if(drag.id!==e.pointerId)return
    const dx=e.clientX-drag.x,dy=e.clientY-drag.y
    if(drag.marker!==undefined){
     if(Math.hypot(dx,dy)<5)return
     delete drag.marker
    }
    const delta=Math.abs(dx)>Math.abs(dy)?dx:dy
    orbit.rotateOnWorldAxis(drag.axis,delta*.012)
    drag.x=e.clientX
    drag.y=e.clientY
    draw()
   })
   canvas.addEventListener('pointerup',e=>{
    if(drag?.id===e.pointerId&&drag.marker!==undefined)tour.selectMarker(drag.marker)
   })
   canvas.addEventListener('lostpointercapture',()=>{drag=null})
   this.release=()=>{
    tour.dispose()
    renderer.setAnimationLoop(null)
    observer.disconnect()
    controls.dispose()
    markers.dispose()
    scene.traverse(item=>{item.geometry?.dispose();item.material?.dispose()})
    renderer.dispose()
   }
   this.refresh()
   if(previous?.marker!=null&&markers.visible)tour.selectMarker(previous.marker)
  }catch(err){
   if(demo){
    const image=new Image()
    image.src=demo
    this.replaceChildren(image)
   }else this.textContent='Просмотр 3D недоступен. Скачайте PLY под окном модели.'
   console.error(err)
  }
 }
 disconnectedCallback(){this.release?.()}
}
customElements.define('geometry-view',GeometryView)
