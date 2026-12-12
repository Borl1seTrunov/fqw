function axes(){
 return '<svg class="axes" viewBox="-50 -50 100 100" aria-label="Оси XYZ">'+
  ['X','Y','Z'].map(label=>'<g><path stroke="currentColor" stroke-width="2" fill="none"/><text text-anchor="middle" dominant-baseline="central">'+label+'</text></g>').join('')+
  '<circle r="2"/></svg>'
}
function viewerContent(attributes,count){
 const controls=['Автовращение','Перемещение','Масштаб','Сброс','Полный экран'].map((title,i)=>
  '<button title="'+title+'" class="'+(i===0?'on':'')+'" '+(i<3?'aria-pressed="'+(i===0)+'"':'')+' onclick="modelTool(this,'+i+')">'+icon(3299+2*i,title)+'</button>').join('')
 return '<geometry-view '+attributes+' title="Вращение: левая кнопка — X, правая — Y, средняя — Z. Прокрутка — масштаб"></geometry-view>'+
  axes()+'<div class="details">Приближение: <b>100%</b><br>Камер: '+count+'</div><div class="controls">'+controls+`<button class="angle-toggle" aria-expanded="false" disabled>Ракурс</button>
   <div class="angle-panel" hidden>
    <div><button data-view="front">Спереди</button><button data-view="side">Сбоку</button><button data-view="top">Сверху</button></div>
    <label>Наклон <input type="range" min="-180" max="180" value="0"><output>0°</output></label>
    <div><button data-roll="-90">−90°</button><button data-roll="-1">−1°</button><button data-roll="1">+1°</button><button data-roll="90">+90°</button></div>
    <button class="angle-done">Закрепить ракурс</button>
   </div></div>`
}
function cameraButton(disabled=false){
 return '<button aria-pressed="false" onclick="toggleCameras(this)" '+(disabled?'disabled':'')+'>Камеры</button>'
}
function toggleCameras(button){
 const host=button.closest('.scene')
 const visible=button.classList.toggle('light')
 button.setAttribute('aria-pressed',visible)
 host.querySelector('geometry-view').toggleAttribute('show-cameras',visible)
}
function modelTool(button,i){
 const host=button.closest('.scene'),view=host.querySelector('geometry-view')
 const buttons=host.querySelectorAll('.controls button')
 if(i===4)return document.fullscreenElement?document.exitFullscreen():host.requestFullscreen()
 if(i===0){
  view.closeAngles?.()
  const on=button.classList.toggle('on')
  button.setAttribute('aria-pressed',on)
  view.toggleAttribute('paused',!on)
  return
 }
 if(i===3)view.resetView?.()
 const tool=button.classList.contains('on')||i===3?0:i
 host.dataset.tool=tool
 for(const j of [1,2]){
  buttons[j].classList.toggle('on',tool===j)
  buttons[j].setAttribute('aria-pressed',tool===j)
 }
}
function mode(button,sparse){
 const host=button.closest('.scene')
 host.querySelector('geometry-view').toggleAttribute('sparse',sparse)
 for(const b of host.querySelectorAll('.modes button:not([aria-pressed])'))b.classList.toggle('light',b===button)
}
