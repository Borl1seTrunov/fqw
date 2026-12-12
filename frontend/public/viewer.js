function axes(){
 return `<svg class="axes" viewBox="0 0 94 88" aria-label="Оси XYZ">
 <g stroke="currentColor" fill="none" stroke-width="2">
 <path d="M32 57V14m-4 6 4-6 4 6M32 57H80m-6-4 6 4-6 4M32 57 11 78m1-7-1 7 7-1"/>
 </g><text x="39" y="16">Y</text><text x="82" y="61">X</text><text x="0" y="86">Z</text></svg>`
}
function zoom(scene,by){
 const value=Math.min(250,Math.max(40,+scene.dataset.zoom+by))
 scene.dataset.zoom=value
 scene.querySelector('b').textContent=value+'%'
 scene.querySelector('.object').style.scale=value/100
}

// The mock datasets supply one image per view. Give each scanline depth
// using its silhouette, then project its points around the vertical axis.
const previews=new WeakMap()
function buildPreview(scene){
 const object=scene.querySelector('.object'),image=object.querySelector('img')
 if(!image.naturalWidth)return
 const canvas=document.createElement('canvas')
 const width=canvas.width=Math.min(image.naturalWidth,620)
 const height=canvas.height=Math.round(width*image.naturalHeight/image.naturalWidth)
 const ctx=canvas.getContext('2d')
 ctx.drawImage(image,0,0,width,height)
 const pixels=ctx.getImageData(0,0,width,height)
 const colors=new Uint32Array(pixels.data.buffer)
 const points=[]
 for(let y=0;y<height;y++){
  const row=y*width,visible=x=>pixels.data[(row+x)*4+3]>100&&(colors[row+x]&255)>19
  let l=0,r=width-1
  while(l<r&&!visible(l))l++
  while(r>l&&!visible(r))r--
  for(let x=l;x<=r;x++){
   if(!visible(x))continue
   const depth=Math.sqrt((x-l)*(r-x))*.72
   points.push(x-width/2,depth,row,colors[row+x])
  }
 }
 object.append(canvas)
 const preview={canvas,ctx,pixels,colors,points:new Float64Array(points),angle:0}
 previews.set(scene,preview)
 return preview
}
function rotatePreview(scene,angle){
 const view=previews.get(scene)||buildPreview(scene)
 if(!view)return
 const {points,colors,canvas,ctx,pixels}=view
 view.angle=angle
 const c=Math.cos(angle),s=Math.sin(angle),width=canvas.width
 colors.fill(0)
 for(let i=0;i<points.length;i+=4){
  const x=points[i]*c,z=points[i+1]*s,row=points[i+2]
  const front=Math.round(width/2+x+z),back=Math.round(width/2+x-z)
  if(back>=0&&back<width)colors[row+back]=points[i+3]
  if(front>=0&&front<width)colors[row+front]=points[i+3]
 }
 ctx.putImageData(pixels,0,0)
 scene.classList.add('projected')
}
function control(b,i){
 const scene=b.closest('.scene:not(.pending)')
 if(i===4)return document.fullscreenElement?document.exitFullscreen():scene.requestFullscreen()
 cancelAnimationFrame(scene.animation)
 const tool=i===3||b.classList.contains('on')?-1:i
 scene.dataset.tool=tool
 for(const el of b.parentNode.children){
  el.classList.toggle('on',tool===i&&el===b)
  el.setAttribute('aria-pressed',el.classList.contains('on'))
 }
 if(i===3){
  scene.querySelector('.object').style.translate='0px 0px'
  zoom(scene,100-scene.dataset.zoom)
  scene.classList.remove('projected')
  const view=previews.get(scene)
  if(view)view.angle=0
 }
 if(tool===0){
  const start=performance.now(),angle=previews.get(scene)?.angle||0
  let previous=0
  function tick(time){
   if(!scene.isConnected)return
   if(time-previous>32){
    rotatePreview(scene,angle+(time-start)*Math.PI/6500)
    previous=time
   }
   scene.animation=requestAnimationFrame(tick)
  }
  scene.animation=requestAnimationFrame(tick)
 }
}
document.addEventListener('pointerdown',event=>{
 const scene=event.target.closest('.scene:not(.pending)')
 if(!scene||scene.classList.contains("real-scene")||event.target.closest('button')||event.button!==0)return
 const object=scene.querySelector('.object')
 const start=object.style.translate.split(' ').map(parseFloat)
 const scale=scene.getBoundingClientRect().width/scene.offsetWidth
 const initial=+scene.dataset.zoom,angle=previews.get(scene)?.angle||0
 if(scene.dataset.tool==='0')control(scene.querySelector('.controls button'),0)
 scene.setPointerCapture(event.pointerId)
 scene.onpointermove=e=>{
  const dx=(e.clientX-event.clientX)/scale,dy=(e.clientY-event.clientY)/scale
  if(scene.dataset.tool==='2')zoom(scene,Math.round(initial-dy)-scene.dataset.zoom)
  else if(scene.dataset.tool==='1')object.style.translate=(dx+(start[0]||0))+'px '+(dy+(start[1]||0))+'px'
  else rotatePreview(scene,angle+dx*.012)
 }
 scene.onlostpointercapture=()=>scene.onpointermove=null
})
