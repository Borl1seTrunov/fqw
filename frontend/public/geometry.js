import * as THREE from 'three'
import {PLYLoader} from '/vendor/PLYLoader.js'
import {OrbitControls} from '/vendor/OrbitControls.js'

class GeometryView extends HTMLElement{
 async connectedCallback(){
  this.textContent='Загрузка геометрии…'
  try{
   const geometry=await new PLYLoader().loadAsync(this.getAttribute('src'))
   if(!this.isConnected){geometry.dispose();return}
   const renderer=new THREE.WebGLRenderer({antialias:true})
   renderer.setPixelRatio(Math.min(2,devicePixelRatio))
   this.replaceChildren(renderer.domElement)
   const scene=new THREE.Scene()
   const camera=new THREE.PerspectiveCamera(42,1,.001,10000)
   const controls=new OrbitControls(camera,renderer.domElement)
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
   if(mesh)geometry.computeVertexNormals()
   const model=mesh?new THREE.Mesh(geometry,new THREE.MeshStandardMaterial({vertexColors:true,side:THREE.DoubleSide,roughness:.88})):
    new THREE.Points(geometry,new THREE.PointsMaterial({vertexColors:true,size:.016}))
   scene.add(model,new THREE.HemisphereLight(0xffffff,0x9398aa,1.8))
   const sun=new THREE.DirectionalLight(0xffffff,2.4)
   sun.position.set(1,2,4)
   scene.add(sun)
   camera.position.set(1.2,.65,3)
   if(this.cameras?.length){
    const locations=this.cameras.map(c=>new THREE.Vector3(...c).sub(middle).divideScalar(radius))
    const extent=Math.max(...locations.map(v=>v.length()))
    const cameras=new THREE.InstancedMesh(new THREE.ConeGeometry(.022*extent,.055*extent,4),new THREE.MeshBasicMaterial({color:0xd4ff00}),locations.length)
    locations.forEach((v,i)=>{
     const q=new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0,1,0),v.clone().normalize().negate())
     cameras.setMatrixAt(i,new THREE.Matrix4().compose(v,q,new THREE.Vector3(1,1,1)))
    })
    scene.add(cameras)
    camera.position.multiplyScalar(extent)
    model.material.size=extent*.007
   }
   // Align the reconstruction with a registered photograph (COLMAP y down, z forward).
   const basis=this.getAttribute('orientation')?.split(',').map(Number)
   if(basis?.length===9){
    const rotation=new THREE.Matrix4().setFromMatrix3(new THREE.Matrix3().set(...basis))
    for(const object of scene.children)if(!object.isLight)object.applyMatrix4(rotation)
   }
   controls.update()
   controls.saveState()
   const distance=controls.getDistance()
   const zoom=this.parentElement.querySelector('.details b')
   const draw=()=>{
    if(zoom)zoom.textContent=Math.round(100*distance/controls.getDistance())+'%'
    renderer.render(scene,camera)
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
   this.tool=i=>{controls.mouseButtons.LEFT=[THREE.MOUSE.ROTATE,THREE.MOUSE.PAN,THREE.MOUSE.DOLLY][i]}
   this.resetView=()=>{
    renderer.setAnimationLoop(null)
    controls.autoRotate=false
    controls.reset()
   }
   this.spin=()=>{
    controls.autoRotate=!controls.autoRotate
    renderer.setAnimationLoop(controls.autoRotate?()=>controls.update():null)
    return controls.autoRotate
   }
   this.release=()=>{
    observer.disconnect()
    controls.dispose()
    scene.traverse(item=>{item.geometry?.dispose();item.material?.dispose()})
    renderer.dispose()
   }
  }catch(err){
   this.textContent='Просмотр 3D недоступен. Скачайте PLY под окном модели.'
   console.error(err)
  }
 }
 disconnectedCallback(){this.release?.()}
}
customElements.define('geometry-view',GeometryView)
