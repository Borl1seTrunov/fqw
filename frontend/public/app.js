const $=s=>document.querySelector(s), main=$('main'), modal=$('dialog')
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;')
const read=(key,fallback)=>JSON.parse(localStorage.getItem(key))??fallback
function save(key,value){localStorage.setItem(key,JSON.stringify(value))}
const titles=['Датасеты','Студия выборки','Студия реконструкции','Анализ реконструкций']
const datasets=read('datasets','Castle|Dino|Dino Skull|Sparse Ring|Fence|Flower|Fox|Octopus|Plant|Temple|Templ Sparse|Tomatos|Truck'.split('|').map((name,i)=>({
 name:name.toUpperCase(),path:'/home/datasets/'+name.toLowerCase().replaceAll(' ','_'),img:i,count:[81,183,65,465,289,404,147,321,900,11,25,803,732][i]
})))
let page=0,id=read('current',9),data,total,frame,filter,selected,samples,sample,checked,comparison,graphs,yaml=false
const input='Входная последовательность',dup='Удаление дубликатов',scale='Масштабирование',mask='Маскирование',uniform='Равномерная выборка',cuts='Graph Cuts',flow='Dynamic Optical Flow'
const recon=['Выбранные кадры','Сопоставление признаков','Structure from motion','Плотная модель']
const outlet='Выход'
const defaults=[null,[input,dup,scale,mask,uniform,cuts],recon]
const labels=['Камер зарегистрировано','Ошибка реконструкции (СКО)','Точек в облаке','Количество полигонов','Пространственные размеры','Время выборки','Время реконструкции','Общее время обработки']
let pairMode=false,pairPage=0
const range=n=>Array.from({length:n},(_,i)=>i+1)
function makeSample(name,frames,count){
 const pairs=[]
 for(let i=0;i<frames.length && pairs.length<count;i++)
  for(let j=i+1;j<frames.length && pairs.length<count;j++)pairs.push([frames[i],frames[j]])
 return {name,frames,pairs}
}
function initialFrames(){return range(total).filter(i=>![2,4,8,9,15,22,24,30,31,43,47].includes(i))}
function selectDataset(index){
 live=null;libraries=demoLibraries
 id=index;save('current',id);data=datasets[id];total=id===9?48:data.count
 frame=1;filter=0;sample=0;pairMode=false;pairPage=0
 selected=initialFrames()
 samples=read('samples'+id,[])
 checked=[];comparison=[];results=[]
 graphs=[null,prepareSteps(read('selectionGraph'+id,defaultSelection())),defaultReconstruction()]
}
function defaultSelection(){
 const steps=prepareSteps(defaults[1].map(node))
 return addOutputs(steps,steps.filter(s=>s.name===uniform||s.name===cuts))
}
function addOutputs(steps,sources){
 let uid=Math.max(...steps.map(s=>s.uid))
 for(const source of sources)steps.push({...node(outlet),uid:++uid,parent:source.uid})
 return steps
}
function node(name){
 if(live)return realNode(name)
 if(name===outlet)return {name,params:[],trash:false}
 const settings={
 [dup]:['SSIM ≥ 0.92','Размер окна: 3'],[scale]:['Коэффициент масштабирования: 2','Интерполяция: Nearest Neighbor'],
 [uniform]:['Период выбора: 7','Начальный индекс: 3'],[cuts]:['Алгоритм: Каргер-Штайн','Вероятность: p ≥ 0.78','Число перезапусков: 3333'],
 [recon[1]]:['Детектор: SIFT','Пары: Полный перебор'],[recon[2]]:['Движок: COLMAP','Режим: Инкрементальный'],[recon[3]]:['Метод: MVS']
 }
 return {name,trash:[dup,uniform,cuts].includes(name),params:settings[name]||['Режим: Авто']}
}
function btn(label,action,cls='',disabled=false){return '<button type="button" '+(disabled?'disabled ':'')+'class="'+cls+'" onclick="'+action+'">'+label+'</button>'}
const bar=(left,right='')=>'<header><span>'+left+'</span>'+right+'</header>'
const img=i=>String(i).startsWith('/api/')?'<img alt="" src="'+i+'">':'<img alt="" src="img/'+i+'.png">'
const tag=t=>'<mark>'+t+'</mark>'
const stats=(names,values)=>'<div class="stats">'+names.map((n,i)=>'<div>'+n+'<strong>'+values[i]+'</strong></div>').join('')+'</div>'
function go(p,popup=false){
 if(live&&p===2&&page===1&&!samplingReady())return executeSampling(true)
 if(!live&&(p===2||p===3))syncSamples()
 modal.close();page=p;yaml=false
 if(live&&p===3)flattenResults()
 frame=p===2?(samples[sample]?.frames[2]??samples[sample]?.frames[0]??1):1
 $('nav').innerHTML=titles.map((n,i)=>btn('<b>0'+(i+1)+'</b> '+n,'go('+i+',true)',p===i?'on':'')).join('')
 render();scrollTo(0,0)
 if(popup&&(p===1||p===2&&samples.length))recent()
}
function render(){

 if(page===1)updateSelection()
 if(page===2&&samples.length)saveStudio()
 main.className=['catalog','selection','reconstruction','analysis'][page]+(live&&page?' mounted-view':'')
 const [a,b]=titles[page].toUpperCase().split(' ')
 main.innerHTML=page?'<h1>'+a+'<br>'+tag(b)+'</h1>'+(page===3?analysis():studio()):catalog()
}
const icon=(id,label='')=>'<img class="icon" src="img/icon'+id+'.png" alt="'+label+'">'
const moduleIcons=[null,[
 [1472,1494,1510,1526,1542],[1663,1664,1665],[1666,1786,1787,1788,1789],[1779,1780,1781,1782,1783,1784,1785],[4996]
],[[3367,3369,3368],[3371,3372,3374,3373],[3370,3375,3370,3370],[4996]]]
function nodeIcon(name){
 const fixed={[uniform]:1666,'COLMAP':3371,'Visual Hull':3370,[outlet]:4996,[input]:1806,'Шредер':2027,'Выбранные пары':3363,[recon[0]]:3363,[recon[1]]:3364,[recon[2]]:3365,[recon[3]]:3366}
 return fixed[name]||moduleIcons[page].flat()[libraries[page].flatMap(group=>group.slice(2)).indexOf(name)]||1806
}
function catalog(){
 return `<section class="hero"><div class="logo">${img('logo')}${img('cube')}<b>IMG_0004</b></div><div><em>■　Выбор датасета</em><h1>Приветствуем в<br>${tag('IMAGE SELECTOR')}</h1><p>${icon(128)}  Выберите набор данных и переходите к отбору</p></div></section>
 <div class="tools"><label class="search"><i></i><input placeholder="ПОИСК ДАТАСЕТА..." oninput="search(this.value)"></label>${btn(icon(124,'Сбросить поиск'),'render()','undo')}${btn('+ ДОБАВИТЬ','addDataset()','primary')}<small>Показано <u id="count">${datasets.length+mounted.length}</u>/${datasets.length+mounted.length} Датасетов</small></div>
 <div class="cards">${liveCards()}${datasets.map((d,i)=>btn(`<div data-art="${d.img}">${img(d.img)}<span>Демо · фото <u>[${d.count}]</u></span></div><b>${esc(d.name)}</b><small>${esc(d.path)}</small>`,'selectDataset('+i+');go(1,true)','card')).join('')}${btn(img('plus'),'addDataset()','new')}</div>`
}
function search(q){
 let n=0
 document.querySelectorAll('.card').forEach(el=>{el.hidden=!el.textContent.toLowerCase().includes(q.toLowerCase());if(!el.hidden)n++})
 $('#count').textContent=n
}
function dialog(title,content,footer){
 modal.className=title.includes('RECENT')?'recent page'+page:title.includes('NEW')?'add':''
 modal.innerHTML=bar(title,btn('ESC　'+icon(3861,'Закрыть'),'modal.close()'))+'<article>'+content+'</article><footer>'+footer+'</footer>'
 if(!modal.open)modal.showModal()
}
const cancel=()=>btn('ОТМЕНА','modal.close()','outline')
async function addDataset(){
 try{
  mounted=await readMounts()
  if(page!==0)return
  render()
  if(!mounted.length)return dialog('Новый датасет','<p>Поместите папку со снимками в подключённый каталог datasets и обновите список.</p>',cancel()+btn('ОБНОВИТЬ','addDataset()','primary'))
  dialog('<s>NEW</s> Новый датасет',`<em>■　Импорт из Docker</em><h2>Добавление ${tag('ДАТАСЕТА')}</h2>
  <section class="import"><div>ПУТЬ К ДАТАСЕТУ <u>*</u><div class="field">${tag(icon(3792))}<select id="path" onchange="previewMount()">${mounted.map((d,i)=>'<option value="'+i+'">/datasets/'+esc(d.name)+'</option>').join('')}</select>${btn('ОБНОВИТЬ','addDataset()')}</div>
  <u id="found"></u><p>Чтобы добавить новый набор, поместите папку со снимками в подключённый каталог datasets и обновите список.</p>
  НАЗВАНИЕ ДАТАСЕТА <div class="field">${tag(icon(3810))}<input id="name" maxlength="256"></div>
  ${tag('AUTO')}　ОПРЕДЕЛЕНО АВТОМАТИЧЕСКИ<div id="info"></div></div>
  <div>${icon(3363)}　Превью датасета <s>PREVIEW</s><section class="panel"><div class="preview"><img alt=""><b></b></div><h3></h3><small></small></section>
  ${btn(icon(3854)+'　ВЫБРАТЬ ДРУГОЙ КАДР ОБЛОЖКИ','changeCover()','outline')}</div></section>`,cancel()+btn(icon(3764)+' ДОБАВИТЬ ДАТАСЕТ','createDataset()','primary'))
  previewMount()
 }catch(e){notify(e.message)}
}
function previewMount(){
 const d=mounted[+$('#path').value]
 $('#name').value=d.alias||d.name
 $('#name').oninput=()=>$('.import h3').textContent=$('#name').value
 $('#name').oninput()
 $('.import .panel small').textContent='/datasets/'+d.name
 $('#found').textContent='Изображений: '+d.count
 $('#info').innerHTML=stats(['Фото','Разрешение','Объём'],[d.count,d.width+'×'+d.height,(d.size/1048576).toFixed(2)+' MB'])
 changeCover(d.cover||1)
}
function changeCover(number){
 const d=mounted[+$('#path').value],image=$('.import .preview img')
 const f=number||(+image.dataset.frame%d.count)+1
 image.dataset.frame=f
 image.src='/api/images/'+encodeURIComponent(d.name)+'/'+f
 $('.import .preview b').textContent='КАДР '+f+'/'+d.count
}
function createDataset(){
 const i=+$('#path').value,d=mounted[i]
 d.alias=$('#name').value.trim()||d.name
 d.cover=+$('.import .preview img').dataset.frame
 save('mount:'+d.fingerprint,{alias:d.alias,cover:d.cover})
 openLive(i)
}
let libraries
const demoLibraries=[null,[
 ['Предобработка','PRE',scale,'Устранение дисторсии','Настройка экспозиции','Шумоподавление',mask],
 ['Фильтры','FILTER','Удаление смазанных','Пересвет/недосвет',dup],
 ['Выборка','SAMPLING',uniform,'Optical Flow',flow,'Deep Visual Similarity','Выборка по резкости'],
 ['Графовая выборка','GRAPH','Minimum Connected Dominating Set','Terminal Steiner Minimum Tree','Camera Triplet-based Edge Scoring & Selection','Weighted Maximum Clique Optimization',cuts,'Verified MST','Iter-MV & MST'],
 ['Служебные','SERVICE',outlet]
],[
 ['Сопоставление признаков','MATCH','Извлечение SIFT','Nearest Neighbor Match','Сопоставление по заданным парам'],
 ['Structure from motion','SFM','COLMAP','GLOMAP','Bundle Adjustment','MeshRoom'],
 ['Плотная модель','DENSE','MVS Dense','Облако точек → Mesh','COLMAP PatchMatch','OpenMVS'],['Служебные','SERVICE',outlet]
]]
function library(){
 return `<aside class="panel library">${bar(icon(1429)+'  Модули')}<label class="search"><i></i><input placeholder="Поиск модуля..." oninput="findModule(this.value)"></label>
 ${libraries[page].map(([group,code,...names],j)=>`<details open><summary>${group}${tag(code)}</summary>${names.map((n,k)=>`<button draggable="true" ondragstart="startModule(event,${j},${k})" onclick="describeModule(${j},${k})"><span>⠿</span>${icon(live?nodeIcon(n):moduleIcons[page][j][k])}${n}<b>＋</b></button>`).join('')}</details>`).join('')}
 ${bar(icon(1460)+'　Тяните модуль на конвейер')}</aside>`
}
function findModule(q){
 document.querySelectorAll('details').forEach(group=>{
  group.open=true
  group.querySelectorAll('button').forEach(b=>b.hidden=!b.textContent.toLowerCase().includes(q.toLowerCase()))
  group.hidden=!group.querySelector('button:not([hidden])')
 })
}
function source(){
 return `<section class="panel source">${bar('<s>SRC</s>  Выбранный датасет',btn('⇄','go(0)'))}<h3>${esc(data.name)}</h3><small>${esc(data.path)}</small>
 ${page===1?stats(['ФОТО','РАЗРЕШЕНИЕ','ОБЪЁМ'],[total,live?live.width+'×'+live.height:'640x480',live?(live.size/1048576).toFixed(2)+' MB':'230.5 MB']):''}</section>`
}
function photo(f){return live?imageURL(f): id===9?(f%2?'frame':'angle'):data.img}
function thumb(f,flag=''){
 return `<span class="thumb">${img(id===9?'thumb':photo(f))}<small>${String(f).padStart(3,'0')}</small>${flag?'<b class="'+flag+'">'+(flag==='yes'?'✓':'×')+'</b>':''}</span>`
}
function framesPanel(){
 const graphOutput=page===1&&outputSteps(graphs[1]).some(end=>ancestry(graphs[1],end).some(isGraphStep))
 const rec=page===2,frames=rec?samples[sample].frames:selected,set=new Set(frames)
 const shown=rec?frames:range(total).filter(f=>!filter||set.has(f)===(filter===1))
 return `<section class="panel frames"><div class="preview">${img(id===9&&rec?(frames.indexOf(frame)%2?'frame':'angle'):photo(frame))}<b>КАДР ${rec?frames.indexOf(frame)+1:frame}/${rec?frames.length:total}</b></div>
 ${bar('<u>▦</u>  Кадры '+(rec?'выборки':'датасета'),'<small>'+(rec?frames.length+'/':'001-')+total+'</small>')}
 <div class="timeline">${range(Math.min(total,120)).map(f=>'<i class="'+(set.has(f)?'yes':rec?'':'no')+'"></i>').join('')}</div>
 ${rec?'':'<div class="tabs">'+['Все','Отобранные','Отбракованные'].map((t,i)=>btn(t,'filter='+i+';pairPage=0;refreshFrames()',filter===i?'on':'')).join('')+'</div>'}
 ${graphOutput?'<div class="tabs output-tabs">'+btn('Кадры','pairMode=false;refreshFrames()',pairMode?'':'on')+btn('Пары кадров','pairMode=true;refreshFrames()',pairMode?'on':'')+'</div>':''}
 ${graphOutput&&pairMode?pairList():`<div class="thumbs">${shown.map(f=>btn(thumb(f,set.has(f)?'yes':'no'),'pick('+f+')')).join('')}</div>`}</section>`
}
function refreshFrames(){$('.frames').outerHTML=framesPanel()}
function pick(f){
 const top=$('.thumbs').scrollTop
 frame=f;refreshFrames();$('.thumbs').scrollTop=top
}
function sampleCard(s,i,active){
 const analysis=page===3
 const status=live&&running(s.job)?jobStages[jobStage(s.job)]:live&&s.job?.status==='failed'?'Ошибка':analysis?(s.done?'■  успех':'Не запущено'):s.done?'Готово '+s.outputs.filter(r=>r.done).length+'/'+s.outputs.length:'Не запущено'
 return btn(`<b>${active?'<u>▣</u>':'□'}  ${esc(analysis?s.sampleName:s.name)}</b><em class="${!s.done?'waiting':''}">${status}</em>
 ${analysis?`<span class="method">${esc(s.label)}</span><span class="pair-method">${s.mode} · Пар: ${s.pairCount}</span>`: `<p>${tag('Кадры')} ${s.graph||s.pairs.length?'<em>Пары</em>':''} ${analysis?'':'<small>Кадров: '+s.frames.length+'</small>'+(s.graph||s.pairs.length?'<small>Пар: '+s.pairs.length+'</small>':'')}</p>`}
 <div>${s.frames.slice(0,4).map(f=>thumb(f)).join('')}</div>`,'choose('+i+')','sample '+(active?'active':''),analysis&&!s.done)
}
function choose(i){
 if(page===2){sample=i;graphs[2]=samples[i].pipeline;frame=samples[i].frames[0]??1}
 else {
  if(!results[i]?.done)return
  const adding=!checked.includes(i)
  checked=adding?[...checked,i]:checked.filter(k=>k!==i)
  comparison=[...checked]
  const card=$('.results>div').children[i]
  card.outerHTML=sampleCard(results[i],i,adding)
  $('.results .count').textContent=checked.length+'/'+results.length
  // Keep the remaining scenes mounted, including their canvases and animation loops.
  if(adding)$('.models').insertAdjacentHTML('beforeend',comparisonViewer(i))
  else $('.models [data-result="'+i+'"]').remove()
  $('.comparison').innerHTML=comparisonTable()
  return
 }
 render()
}
function studio(){
 if(page===2)queueMicrotask(()=>{const list=$('.samples>div');if(list&&sample>=2)list.scrollTop=(sample-1)*147.25})
 const rec=page===2
 if(rec&&!samples.length)return `<section class="panel no-output">${bar('Выборки из студии выборки','0')}<p>Подключите служебный модуль «Выход» в студии выборки. Каждый выход передаёт одну выборку.</p>${btn('← В студию выборки','go(1)','white')}</section>`
 return `<section class="layout"><aside>${source()}
 ${rec?'<section class="panel samples">'+bar(icon(2106)+'  Выборки из студии выборки',samples.length)+'<div>'+samples.map((s,i)=>sampleCard(s,i,i===sample)).join('')+'</div></section>':''}
 ${framesPanel()}
 ${rec?btn('←　В студию выборки','go(1)','white')+btn('→　В анализ реконструкций','go(3)','white'):btn('В студию реконструкции　→','transfer()','white')}
 ${btn('Экспортировать результат '+(rec?'реконструкции':'работы конвейера')+'　'+icon(1421),'download()','white')}</aside>
 <div>${rec?'<div class="result-panel">'+resultPanel(samples[sample])+'</div>':''}
 ${pipeline()}${actions()}</div>${library()}</section>`
}
function actions(){
 return '<div class="actions">'+btn('▶　　 '+(page===3?'НАЧАТЬ СРАВНЕНИЕ':'ЗАПУСТИТЬ КОНВЕЙЕР'),'run()','primary')+btn(icon(987)+'　СОХРАНИТЬ',page===3?'download()':'saveGraph()','primary')+btn(icon(991)+'　СБРОС','reset()','primary')+'</div>'
}
function toYaml(nodes){
 return 'pipeline:\n'+nodes.map(n=>'  - id: '+n.uid+'\n    input: '+n.parent+(n.trash?'\n    trash: true':'')+'\n    name: '+JSON.stringify(n.name)+'\n    parameters: '+JSON.stringify(n.params)).join('\n')
}
function graphNode(n,i){
 if(n.name===outlet){
  const source=graphs[page].find(s=>s.uid===n.parent)
  const label=page===2?'Выход '+(outputSteps(graphs[2]).indexOf(n)+1):'Выход'
  return `<section class="node outlet" data-index="${i}">${bar(icon(4996)+' '+label,btn(icon(1892,'Удалить'),'removeNode('+i+')'))}<div>${esc(source.name)}</div></section>`
 }
 const rec=page===2,trash=i===-1
 let params=n.params
 if(rec&&isSfm(n))params=[...params.filter(p=>!p.startsWith('Пары: ')),pairsFor(ancestry(graphs[2],n))]
 if(!i)params=rec?['Кадров: '+samples[sample].frames.length,'Пар: '+samples[sample].pairs.length]:['Кадров: '+total,'Разрешение: '+(live?live.width+'×'+live.height:'640x480')]
 const title=!i&&!rec?esc(data.name)+': входная последовательность':n.name
 const state=live?(n.done?'успех':'ожидание'):rec?(n.done?'успех':'ожидание'):n.done?'успех':n.name===mask?'обработка':n.name===cuts?'ожидание':'успех'
 return `<section class="node ${trash?'trash':''}" data-index="${i}" data-icon="${nodeIcon(n.name)}">${bar(icon(nodeIcon(n.name))+' '+title,i>0?'<small>'+icon(state==='успех'?1867:1873)+' '+state+'　'+btn(icon(2007,'Журнал'),'logNode('+i+')')+btn(icon(1888,'Настройки'),'editNode('+i+')')+btn(icon(1892,'Удалить'),'removeNode('+i+')')+'</small>':'')}
 <div>${n.name===mask?img('mask'):params.map(t=>'<span>'+esc(t)+'</span>').join('')}</div>${portsFor(i)}</section>`
}
function pipeline(){
 const nodes=graphs[page]
 const trash=page===1?shredder():''
 if(!yaml)queueMicrotask(()=>{
  const el=$('.workspace')
  if(!el)return
  layoutGraph()
  const state=pipelineView()
  el.scrollTo(state.left,state.top)
 })
 return `<section class="panel pipeline">
 ${bar(tag('КОНВЕЙЕР')+'<span class="output-count">'+(page===1?'Выборок: ':'Выходов: ')+outputSteps(nodes).length+'</span>',(yaml?'':scaleControls())+switcher(yaml,'yaml'))}
 ${yaml?yamlBlock(nodes):'<div class="workspace" onscroll="rememberScroll(this)"><div class="grain" aria-hidden="true"><canvas></canvas></div><div class="stage"><div class="graph"><svg class="links"></svg>'+nodes.map(graphNode).join('')+trash+'</div></div></div>'}</section>`
}
function switcher(on,key){
 const action=key==='yaml'?';refreshGraph()':';previewPipeline()'
 return '<div class="switch">'+btn('Граф',key+'=false'+action,on?'':'light')+btn('YAML',key+'=true'+action,on?'light':'')+'</div>'
}
function refreshGraph(){
 if(page===1){updateSelection();refreshFrames()}
 else{
  saveStudio()
  $('.result-panel').innerHTML=resultPanel(samples[sample])
  $('.samples .active').outerHTML=sampleCard(samples[sample],sample,true)
 }
 const el=$('.workspace')
 if(el)rememberScroll(el)
 $('.pipeline').outerHTML=pipeline()
}
function removeNode(i){
 const steps=graphs[page],removed=steps[i]
 for(const s of steps)if(s.parent===removed.uid)s.parent=removed.parent
 steps.splice(i,1)
 refreshGraph()
}
function logNode(i){
 const n=graphs[page][i]
 dialog('Журнал · '+n.name,yamlBlock([n])+(n.done?(live?'Выполнено':'Выполнено · демоданные'):'В этом сеансе запусков не было'),cancel())
}
function editNode(i){
 if(live)return configure(i)
 const n=graphs[page][i]
 const pairs=page===2&&(isSfm(n)||n.name===recon[1])
 const fields=n.params.filter(p=>!pairs||!p.startsWith('Пары: '))
 dialog('⚙　'+n.name,(pairs?pairEditor(n):'')+fields.map(t=>'<div class="field"><input value="'+esc(t)+'"></div>').join(''),cancel()+btn('СОХРАНИТЬ','updateNode('+i+')','primary'))
}
function updateNode(i){
 graphs[page][i].params=[...modal.querySelectorAll('input')].map(e=>e.value)
 if($('#pairMode'))graphs[page][i].params.push('Пары: '+$('#pairMode').value)
 modal.close();refreshGraph()
}
let timeout
function notify(t){
 const out=$('output');out.textContent=t;out.hidden=false;clearTimeout(timeout);timeout=setTimeout(()=>out.hidden=true,2200)
}
function reset(){
 if(page===3)checked=comparison=[]
 else{
  graphs[page]=live?realDefault(page):page===1?defaultSelection():defaultReconstruction();yaml=false
  if(page===1){selected=initialFrames();filter=0;frame=1}
 }
 render()
}
function isGraphStep(step){return demoLibraries[1][3].slice(2).includes(step.name)}
function outputSteps(steps){
 return steps.filter(s=>s.name===outlet)
}
function branchSamples(){
 const steps=graphs[1],outputs=outputSteps(steps)
 const sources=outputs.map(end=>steps.find(s=>s.uid===end.parent))
 return outputs.map((end,i)=>{
  const chain=ancestry(steps,sources[i])
  let frames=range(total)
  for(const s of chain){
   if(s.name===dup){
    const keep=new Set(initialFrames())
    frames=frames.filter(f=>keep.has(f))
   }
   if(s.name===uniform){
    const period=Math.max(1,Number(s.params[0]?.match(/\d+/)?.[0])||1)
    const start=Number(s.params[1]?.match(/\d+/)?.[0])||0
    frames=frames.filter((_,i)=>i>=start&&(i-start)%period===0)
   }
   if(isGraphStep(s)&&frames.length>12){
    frames=range(12).map(i=>frames[Math.floor((i-1)*frames.length/12)])
   }
  }
  const source=sources[i]
  const repeated=sources.some((s,j)=>j!==i&&s.name===source.name)
  const name=source.name+(repeated?' #'+end.uid:'')
  const graph=chain.some(isGraphStep)
  return {...makeSample(name,frames,graph?36:0),leaf:end.uid,source:source.uid,graph,path:chain.map(s=>[s.name,s.params])}
 })
}
function updateSelection(){
 if(live)return previewSampling()
 const outputs=branchSamples()
 selected=[...new Set(outputs.flatMap(s=>s.frames))].sort((a,b)=>a-b)
 if(!outputs.some(s=>s.graph))pairMode=false
 pairPage=0
}
function syncSamples(){
 save('selectionGraph'+id,graphs[1])
 const previous=samples
 const active=previous[sample]?.leaf
 samples=branchSamples()
 for(const s of samples){
  const old=previous.find(t=>t.leaf===s.leaf&&t.source===s.source)??previous.find(t=>t.source==null&&t.leaf===s.source)
  s.pipeline=old?.pipeline??defaultReconstruction()
  const same=old&&JSON.stringify(old.path)===JSON.stringify(s.path)&&
   JSON.stringify(old.frames)===JSON.stringify(s.frames)&&JSON.stringify(old.pairs)===JSON.stringify(s.pairs)
  if(same)s.outputs=old.outputs
  s.current=old?.current
  reconcileOutputs(s)
  if(same&&old.done&&!old.outputs&&s.outputs.length){
   Object.assign(s.outputs[0],{done:true,values:old.values??reconValues(s),view:old.view??1})
   s.done=true
  }
 }
 sample=Math.max(0,samples.findIndex(s=>s.leaf===active))
 if(samples.length)graphs[2]=samples[sample].pipeline
 flattenResults()
 save('samples'+id,samples)
}
function transfer(){if(live)return executeSampling(true);go(2)}
function reconValues(s){
 return [s.frames.length,'0.62px','48 210',1337,'24м³','00:00:37','00:13:37','00:14:14']
}
function run(){
 if(live&&page!==3)return page===1?executeSampling(false):executeReconstruction()
 if(page===3){
  if(checked.length<2)return notify('Выберите минимум две реконструкции')
  comparison=[...checked]
  $('.comparison').innerHTML=comparisonTable()
  return
 }else{
  if(page===2)return calculateOutputs(samples[sample])
  graphs[page].forEach(n=>n.done=true)
  filter=0
  notify('Конвейер выполнен · демоданные')
 }
 render()
}
function download(){
 if(live&&page===2)return exportModel()
 if(live&&page===1&&!samplingReady())return notify("Запустите конвейер выборки")
 if(page===2&&!samples[sample]?.done)return notify('Сначала запустите реконструкцию')
 if(page===3&&!comparison.length)return notify('Выберите готовые реконструкции')
 const payload=page===3?comparison.map(i=>results[i]):page===1?(live?samples:branchSamples()):samples[sample]
 const a=document.createElement('a')
 a.href=URL.createObjectURL(new Blob([JSON.stringify({dataset:data.name,labels,payload},null,2)],{type:'application/json'}))
 a.download='image-selector-'+page+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)
}
function viewer(s,resultIndex=-1){
 const src=id===9?'model'+s.view:data.img
 return `<section class="panel viewer" data-result="${resultIndex}">${bar(tag('3D-Модель'),'<em>'+esc(s.name)+'</em>')}
 <div class="scene ${id===9?'temple':''}" data-initial="${s.view}" data-view="${s.view}" data-zoom="100" onwheel="event.preventDefault();zoom(this,event.deltaY<0?10:-10)">
 <div class="object">${img(src)}</div>${axes()}
 <div class="modes">${['Камеры','Разреженное облако','Плотная модель'].map((m,i)=>btn(m,'mode(this,'+i+')',i===2?'light':'')).join('')}</div>
 <div class="details">Приближение: <b>100%</b><br>Камер: ${s.values[0]}</div>
 <div class="controls">${['Автовращение','Перемещение','Масштаб','Сброс','Полный экран'].map((c,i)=>'<button title="'+c+'" onclick="control(this,'+i+')">'+icon(3299+2*i,c)+'</button>').join('')}</div></div></section>`
}
function mode(b,i){
 const scene=b.closest('.scene')
 scene.dataset.mode=i
 for(const el of b.parentNode.children)el.classList.toggle('light',el===b)
}
function scrollRatio(el){
 const distance=el.scrollWidth-el.clientWidth
 if(distance>0)el.nextElementSibling.value=100*el.scrollLeft/distance
}
function comparisonViewer(i){return live?realComparison(i):viewer(results[i],i)}
function analysis(){
 if(!samples.length)return '<section class="panel no-output">'+bar('Реконструкции','0')+'<p>Нет выборок для реконструкции.</p>'+btn('← В студию выборки','go(1)','white')+'</section>'
 if(!results.length)return '<section class="panel no-output">'+bar('Реконструкции','0')+'<p>Добавьте выход в студии реконструкции.</p>'+btn('← В студию реконструкции','go(2)','white')+'</section>'
 return `<section class="top">${source()}<div>${btn('←　В студию реконструкции','go(2)','white')}${actions()}</div></section>
 <section class="panel results">${bar(icon(2106)+'　Реконструкции из студии реконструкции: по выборкам','<span class="count">'+checked.length+'/'+results.length+'</span>')}
 <div onscroll="scrollRatio(this)">${results.map((s,i)=>sampleCard(s,i,checked.includes(i))).join('')}</div>
 <input aria-label="Прокрутить реконструкции" type="range" min="0" max="100" value="0" oninput="const row=this.previousElementSibling;row.scrollLeft=(row.scrollWidth-row.clientWidth)*this.value/100"></section>
 ${results.some(s=>s.done)?'':'<p class="analysis-hint">Запустите реконструкцию в студии, чтобы добавить выборку в сравнение.</p>'}
 <div class="models">${comparison.map(comparisonViewer).join('')}</div>
 <div class="comparison">${comparisonTable()}</div>`
}
function comparisonTable(){
 if(!comparison.length)return ''
 const list=comparison.map(i=>results[i])
 const best=labels.map((_,j)=>{
  const values=list.map(s=>s.values[j]).map(v=>parseFloat(String(v).replace(/[ :]/g,'')))
  return (j===1||j>=5?Math.min:Math.max)(...values)
 })
 return `<h4>${tag('ТАБЛИЦА')}  ТАБЛИЦА СРАВНЕНИЯ РЕКОНСТРУКЦИЙ РАЗНЫХ ВЫБОРОК</h4>
 <div class="table-wrap"><table><thead><tr><th>Критерии<br>Выборка</th>${labels.map(t=>'<th>'+t.replace('Время ','Время<br>')+'</th>').join('')}</tr></thead>
 <tbody>${list.map(s=>'<tr><th>Реконструкция:<br>'+esc(s.name)+'</th>'+s.values.map((v,j)=>'<td class="'+(parseFloat(String(v).replace(/[ :]/g,''))===best[j]?'best':'')+'">'+v+'</td>').join('')+'</tr>').join('')}</tbody></table></div>${btn(icon(1421)+'　Экспортировать результат в CSV','exportCSV()','white csv')}`
}
const presets=[null,['Равномерная выборка + маска','Графовый отбор через cuts','Графовый отбор MST','Test 1','Статический оптический поток','Dynamic Flow Test','Отбор по резкости'],['COLMAP реконструкция','Реконструкция с парами']]
function initialPreset(name,i){
 const steps=page===2?[i?'Выбранные пары':recon[0],...recon.slice(1)]:[
 [input,dup,scale,mask,uniform],[...defaults[1]],[input,dup,'Verified MST','Iter-MV & MST'],defaults[1],[input,dup,'Optical Flow','Удаление смазанных'],[input,dup,flow],[input,'Выборка по резкости']
 ][i]
 const nodes=prepareSteps(steps.map(node))
 if(page===1)addOutputs(nodes,leaves(nodes).filter(s=>s.name!==mask))
 else{
  if(i)nodes[1].params[1]='Пары: Пары выборки'
  addOutputs(nodes,leaves(nodes))
 }
 return {name,nodes,explicitOutputs:true,star:i===0||i===3||page===2}
}
function saved(){
 return read((live?'realPipes':'pipes')+page,live?[{name:page===1?'Равномерная выборка':'SIFT → COLMAP → Visual Hull',nodes:realDefault(page),explicitOutputs:true,reconstructionOutputs:true}]:presets[page].map(initialPreset)).map(p=>{
  const nodes=prepareSteps(p.nodes)
  // Preserve the outputs of pipelines saved before explicit output nodes existed.
  if(page===1&&!p.explicitOutputs&&!outputSteps(nodes).length){
   addOutputs(nodes,leaves(nodes).filter(s=>isGraphStep(s)||libraries[1][2].slice(2).includes(s.name)))
  }
  if(page===2&&!p.reconstructionOutputs&&!outputSteps(nodes).length)addOutputs(nodes,leaves(nodes).filter(n=>isDense(n)||isSfm(n)))
  return {...p,nodes,explicitOutputs:true,reconstructionOutputs:page===2}
 })
}
function saveGraph(){
 dialog('Сохранить конвейер','<div class="field"><input id="title" maxlength="60" placeholder="Название конвейера" value="Конвейер '+(saved().length+1)+'"></div>',cancel()+btn('СОХРАНИТЬ','storeGraph()','primary'))
}
function storeGraph(){
 const name=$('#title').value.trim()
 if(!name)return
 save((live?'realPipes':'pipes')+page,[{name,nodes:graphs[page],explicitOutputs:true,reconstructionOutputs:page===2},...saved()]);modal.close();notify('Конвейер сохранён')
}
let pipes,index,showYaml
function recent(){
 pipes=saved();index=0;showYaml=false
 dialog('<s>RECENT</s>　Недавние конвейеры',`<em>■　Сохранено ${pipes.length} ${page===1?'конвейеров':'конвейера'}</em>
 <h2>${page===1?'РАНЕЕ ИСПОЛЬЗОВАННЫЕ<br><small><u>></u> Загрузите сохраненный конвейер выборки<br>или начните сборку с нуля</small>'+tag('КОНВЕЙЕРЫ'):'КОНВЕЙЕРЫ '+tag('РЕКОНСТРУКЦИИ')}</h2>
 <div class="filters"><label class="search"><input placeholder="ПОИСК КОНВЕЙЕРА..." oninput="listPipes()"><i></i></label>
 ${['Все','Недавние','Избранное'].map((t,i)=>btn(icon(4989+i,t),'filterPipes(this,'+i+')',i?'':'on')).join('')}</div>
 <div class="history"><div id="list"></div><div id="pipelinePreview"></div></div>`,
 btn('＋ НАЧАТЬ С ПУСТОГО КОНВЕЙЕРА','loadGraph(true)','outline empty')+cancel()+btn(icon(4996)+'　ЗАГРУЗИТЬ КОНВЕЙЕР','loadGraph(false)','primary'))
 listPipes()
}
function filterPipes(b,i){
 for(const el of document.querySelectorAll('.filters button'))el.classList.toggle('on',b===el)
 $('#list').dataset.filter=i;listPipes()
}
function listPipes(){
 const q=$('.filters input').value.toLowerCase(),f=$('#list').dataset.filter
 const visible=pipes.map((p,i)=>i).filter(i=>pipes[i].name.toLowerCase().includes(q)&&(f!=='2'||pipes[i].star))
 if(f==='1')visible.reverse()
 if(!visible.includes(index))index=visible[0]
 $('#list').innerHTML=visible.map(i=>{
  const p=pipes[i]
  return btn('<b>'+esc(p.name)+'</b> '+(live?'':'<em>■　Успех</em> ')+(p.star?icon(4991,'Избранное'):'')+'<small>'+p.nodes.length+' модулей'+(live?'':' • запуск '+(12+i*20)+' мин. назад')+'</small>'+p.nodes.slice(page===1?1:0,page===1?4:3).map(n=>'<span>'+(n.name===recon[2]?'SFM':n.name)+'</span>').join(''),'index='+i+';listPipes()',i===index?'chosen':'')
 }).join('')
 previewPipeline()
}
function previewChains(steps){
 const ends=outputSteps(steps)
 if(!ends.length)return '<p class="description">Нет подключённых выходов</p>'
 return ends.map((end,i)=>{
  const chain=ancestry(steps,end)
  const label=page===1?' · Выборка':' · Реконструкция'
  return '<div class="chain"><b>Цепь '+(i+1)+label+'</b>'+chain.map((n,j)=>
   '<div><em>'+String(j+1).padStart(2,'0')+'</em><span title="'+esc(n.name)+'">'+esc(n.name)+'<small>'+esc(n.params.join('　'))+'</small></span></div>'
  ).join('')+'</div>'
 }).join('')
}
function previewPipeline(){
 const p=pipes[index]
 $('#pipelinePreview').innerHTML=p?bar(tag('КОНВЕЙЕР'),switcher(showYaml,'showYaml'))+`<h5>${esc(p.name)}</h5><small>${page===1?'selection_nth_mask':'reconstruction_colmap'}_v1_pipeline.yaml</small>
 <section>${showYaml?yamlBlock(p.nodes):previewChains(p.nodes)}</section>
 ${live?stats(['Модулей','Выходов'],[p.nodes.length,outputSteps(p.nodes).length]):stats(['Запусков','Среднее время на 100 кадров',page===1?'Выходных выборок':'Средняя ошибка'],page===1?[404,'00:01:37',outputSteps(p.nodes).length]:[404,'32:10:00','1.32px'])}
 ${btn('ДУБЛИРОВАТЬ КОНВЕЙЕР','modify(false)','outline')}${btn(icon(5195,'Удалить'),'modify(true)','outline')}`:'Конвейеры не найдены'
}
function modify(remove){
 if(remove)pipes.splice(index,1)
 else pipes.unshift({...pipes[index],name:pipes[index].name+' (копия)'})
 save((live?'realPipes':'pipes')+page,pipes);recent()
}
function loadGraph(empty){
 if(!empty&&!pipes[index])return
 graphs[page]=prepareSteps(empty?[node(defaults[page][0])]:structuredClone(pipes[index].nodes))
 modal.close();render()
}
selectDataset(id);go(0);loadMounted()

function yamlBlock(nodes){
 return '<div class="yaml">'+btn('Копировать YAML','copyYaml(this)','outline')+'<pre>'+esc(toYaml(nodes))+'</pre></div>'
}
async function copyYaml(button){
 const pre=button.nextElementSibling
 try{
  await navigator.clipboard.writeText(pre.textContent)
 }catch{
  const range=document.createRange()
  range.selectNodeContents(pre)
  const selection=window.getSelection()
  selection.removeAllRanges()
  selection.addRange(range)
  if(!document.execCommand('copy')){button.textContent='Нажмите Ctrl/Cmd + C';return}
  selection.removeAllRanges()
 }
 button.textContent='Скопировано'
 setTimeout(()=>button.textContent='Копировать YAML',1600)
}
function exportCSV(){
 const rows=[['Выборка','Реконструкция','Режим пар','Пар',...labels],...comparison.map(i=>[results[i].sampleName,results[i].label,results[i].mode,results[i].pairCount,...results[i].values])]
 const csv=rows.map(row=>row.map(v=>'"'+String(v).replaceAll('"','""')+'"').join(',')).join('\r\n')
 const link=document.createElement('a')
 link.href=URL.createObjectURL(new Blob(['\uFEFF',csv],{type:'text/csv;charset=utf-8'}))
 link.download='comparison.csv'
 link.click()
 setTimeout(()=>URL.revokeObjectURL(link.href),1000)
}

// Enumerate unordered pairs in lexicographic order without materialising N² rows.
function beforeRow(i){return (i-1)*(2*total-i)/2}
function pairAt(rank){
 let lo=1,hi=total
 while(hi-lo>1){
  const mid=Math.floor((lo+hi)/2)
  if(beforeRow(mid)<=rank)lo=mid
  else hi=mid
 }
 return [lo,lo+1+rank-beforeRow(lo)]
}
function selectedRanks(){
 return new Set(branchSamples().flatMap(s=>s.pairs.map(([i,j])=>beforeRow(i)+j-i-1)))
}
function pairList(){
 const kept=selectedRanks(),ranks=[...kept].sort((a,b)=>a-b)
 const all=total*(total-1)/2
 const count=filter===1?kept.size:filter===2?all-kept.size:all
 const size=30,pages=Math.max(1,Math.ceil(count/size))
 pairPage=clamp(pairPage,0,pages-1)
 const offset=pairPage*size
 const rows=range(Math.min(size,count-offset)).map(n=>{
  let rank=offset+n-1
  if(filter===1)rank=ranks[rank]
  if(filter===2){
   for(const skip of ranks){if(skip>rank)break;rank++}
  }
  const [i,j]=pairAt(rank)
  return btn(thumb(i)+thumb(j)+'<span>('+i+', '+j+')</span><u>'+(kept.has(rank)?'✓':'×')+'</u>',
   'previewPair('+i+','+j+')','pair '+(kept.has(rank)?'kept':'rejected'))
 }).join('')
 return `<div class="pairs">
 <div class="pagination"><span>Пар: ${count}</span>
 <button aria-label="Предыдущая страница" ${pairPage?'':'disabled'} onclick="pairPage--;refreshFrames()">‹</button>
 <label><input aria-label="Страница пар" type="number" min="1" max="${pages}" value="${pairPage+1}" onchange="pairPage=Math.trunc(+this.value)-1;refreshFrames()"> / ${pages}</label>
 <button aria-label="Следующая страница" ${pairPage+1<pages?'':'disabled'} onclick="pairPage++;refreshFrames()">›</button></div>
 <div class="pair-list">${rows||'Нет пар кадров'}</div></div>`
}
function previewPair(i,j){
 dialog('Пара кадров ('+i+', '+j+')','<div class="pair-preview">'+[i,j].map(f=>'<figure>'+img(photo(f))+'<figcaption>Кадр '+f+'</figcaption></figure>').join('')+'</div>',btn('Закрыть','modal.close()','outline'))
}
