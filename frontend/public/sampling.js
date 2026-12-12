// Fields: API key, display label, default, min, max, increment.
const neighbourField=['neighbours','Окно соседей',6,1,50,1]
const selectors={
 'Настройка экспозиции':{
  module:'exposure',icon:1510,preprocess:true,
  fields:[['ev','Экспозиция, EV',0.5,-5,5,.1]],
  help:'Меняет экспозицию в линейном свете. +1 EV удваивает яркость, −1 EV уменьшает её вдвое. Результат сохраняется в папке с суффиксом _exposure.'
 },
 'Масштабирование':{
  module:'scale',icon:1472,preprocess:true,
  fields:[['percent','Масштаб, %',50,1,400,1]],
  help:'Изменяет ширину и высоту в процентах от предыдущего этапа с сохранением пропорций. Папка результата получает суффикс _scale.'
 },
 'Поворот':{
  module:'rotate',icon:3299,preprocess:true,
  fields:[['angle','Угол, °',90,-360,360,1]],
  help:'Положительный угол вращает кадр по часовой стрелке. Кадр сохраняется целиком, свободные области заполняются чёрным. Папка получает суффикс _rotate.'
 },
 'Устранение дисторсии':{
  module:'undistort',icon:1472,preprocess:true,
  fields:[['fx','Fx, пикс.',0,0,100000,.01],['fy','Fy, пикс.',0,0,100000,.01],
   ['cx','Cx, пикс.',-1,-1,100000,.01],['cy','Cy, пикс.',-1,-1,100000,.01],
   ...['k1','k2','k3'].map(k=>[k,k,0,-10,10,.000001]),...['p1','p2'].map(k=>[k,k,0,-1,1,.000001])],
  help:'Введите калибровку объектива для текущего разрешения. При Fx = 0 берётся длинная сторона, при Fy = 0 используется Fx. Значение −1 задаёт центр кадра. Нулевые коэффициенты сохраняют геометрию.'
 },
 'Шумоподавление':{
  module:'denoise',icon:1510,preprocess:true,
  fields:[['strength','Сила',30,1,255,1],['radius','Радиус, пикс.',3,1,10,1]],
  help:'Двусторонний фильтр сглаживает шум с сохранением контуров. Сила задаёт допустимое различие цветов.'
 },
 'Маскирование':{
  module:'mask',icon:1472,preprocess:true,
  fields:[['left','Левая граница, %',10,0,100,.1],['right','Правая граница, %',90,0,100,.1],
   ['top','Верхняя граница, %',10,0,100,.1],['bottom','Нижняя граница, %',90,0,100,.1],['invert','Инверсия',0,0,1,1]],
  help:'Кадры дополняются чёрным справа и снизу до общего размера. Границы прямоугольника отсчитываются от левого верхнего угла. 0 сохраняет область внутри, 1 закрашивает её чёрным.'
 },
 'Удаление смазанных':{
  module:'blur',icon:1665,filter:true,
  fields:[['sharpness','Мин. резкость',10,0,1000000,.1]],
  help:'Удаляет снимки с дисперсией лапласиана ниже порога. Длинная сторона при оценке — до 640 пикселей.'
 },
 'Пересвет/недосвет':{
  module:'clipping',icon:1510,filter:true,
  fields:[['dark','Недосвет',5,0,254,1],['bright','Пересвет',250,1,255,1],['clipped','Допустимо, %',90,0,100,.1]],
  help:'Исключает кадры, если суммарная доля пикселей с яркостью на нижней границе и ниже либо на верхней и выше превышает заданный процент.'
 },
 'Удаление дубликатов':{
  module:'duplicates',icon:1664,filter:true,
  fields:[['similarity','Сходство, %',99,0,100,.1]],
  help:'Оставляет первое вхождение. Сравнивает с каждым сохранённым кадром по средней абсолютной разнице яркости миниатюр 64 × 64. 100% означает совпадение миниатюр.'
 },
 'Оптический поток':{
  module:'optical_flow',icon:1664,
  fields:[['threshold','Сдвиг, пикс.',12,0.5,640,.5]],
  help:'По Hanari и др. (2024). Сравнивает кадр с последним сохранённым. Оставляет его, если медианный сдвиг отслеживаемых точек достигает порога. Длинная сторона кадра при оценке — до 640 пикселей.'
 },
 'Отбор по резкости':{
  module:'sharpest',icon:1665,
  fields:[['window','Кадров в окне',3,1,10000,1]],
  help:'По мотивам IVS3D (2021). В каждом последовательном окне сохраняет один кадр с наибольшей дисперсией лапласиана. Последнее неполное окно тоже учитывается.'
 },
 DEAL:{
  module:'deal',icon:1780,pairs:true,
  fields:[['budget','Бюджет пар',0,0,1000000,1],neighbourField,['beta','Множитель β',5,1,100,.1],['gamma','Затухание γ',1,0,10,.1]],
  help:'Im и Choi (2026). Приоритет у пар, соединяющих компоненты и поддерживающих кадры с малым числом связей. Ноль задаёт бюджет в две пары на кадр. Если проверенных кандидатов меньше, выбираются все доступные.'
 },
 'Graph Cuts':{
  module:'graph_cuts',icon:1783,pairs:true,fields:[neighbourField],
  help:'По Fuse и Harada (2016). Удаляет пары минимального разреза между первым и последним кадрами компоненты. Вес учитывает число, долю и покрытие геометрически согласованных точек. Граф может распасться на части.'
 },
 'View-Graph · Min-Cost Flow':{
  module:'min_cost',icon:1782,pairs:true,
  fields:[['flow','Единицы потока',4,1,10000,1],neighbourField],
  help:'По Shah и др. (2018). Отбирает пары потоком минимальной стоимости через граф кадров. Число единиц потока задаёт число путей, а не пар.'
 }
}
function samplingParams(name){
 return selectors[name].fields.map(([,label,value])=>label+': '+value)
}
function samplingStep(n){
 if(n.name===uniform)return {module:'uniform',stride:numberParam(n,0),start:numberParam(n,1)}
 const entry=selectors[n.name]
 if(!entry)throw Error('Модуль недоступен для этого набора')
 const step={module:entry.module}
 entry.fields.forEach(([key],i)=>step[key]=numberParam(n,i))
 return step
}

// Keep saved pipelines from the previous module name usable.
function renameSharpness(nodes){
 for(const node of nodes)if(node.name==='IVS3D · Резкость')node.name='Отбор по резкости'
 return nodes
}

function upgradeSampling(){
 const oldKey=samplingKey()
 renameSharpness(graphs[1])
 for(const s of samples){
  if(s.key===oldKey)s.key=samplingKey()
  if(s.name==='IVS3D · Резкость'&&!graphs[1].find(n=>n.uid===s.leaf)?.outputName)s.name='Отбор по резкости'
 }
}
