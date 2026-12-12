function renameOutput(i){
 const n=graphs[page][i]
 const title=page===1?'Название выборки':'Название реконструкции'
 dialog('Имя выхода','<label>'+title+'<div class="field"><input id="output-name" maxlength="60" placeholder="По имени модуля"></div></label>',
  cancel()+btn('СОХРАНИТЬ','applyOutputName('+i+')','primary'))
 const field=$('#output-name')
 field.value=n.outputName||''
 field.select()
 field.onkeydown=e=>{if(e.key==='Enter')applyOutputName(i)}
}
function applyOutputName(i){
 graphs[page][i].outputName=$('#output-name').value.trim()
 modal.close()
 if(page===1)save('selectionGraph'+id,graphs[1])
 refreshGraph()
}

function snapshotOf(items,active){
 return {dataset:live.name,fingerprint:live.fingerprint,graph:graphs[1],sample:active,
  samples:items.map(s=>{
   const {outputs,launching,done,...rest}=s
   const jobs=Object.fromEntries((outputs||[]).filter(r=>r.job).map(r=>[r.output,r.job.id]))
   return {...rest,jobs}
  })}
}
function attachJobs(s){
 s.outputs=[]
 reconcileOutputs(s)
 for(const r of s.outputs){
  const jobId=s.jobs?.[r.output]
  if(jobId)r.job={id:jobId,status:'queued',frames:s.frames,folder:s.folder,progress:{}}
 }
 delete s.jobs
}
function rememberDemo(){
 const key='history:'+id
 save(key,[{studio:page,created_at:new Date().toISOString(),snapshot:{graph:graphs[1],samples,sample}},...read(key,[])])
}
async function showHistory(studio=page){
 const context=id
 try{
  const entries=live?await api('studio?'+new URLSearchParams({dataset:live.name,fingerprint:live.fingerprint})):read('history:'+id,[])
  if(context!==id)return
  const rows=entries.filter(row=>row.studio===studio)
  const tabs=[1,2].map(n=>btn(titles[n],'showHistory('+n+')',studio===n?'primary':'outline')).join('')
  dialog('История запусков · '+esc(data.name),'<div class="run-tabs">'+tabs+'</div><div class="run-list">'+
   (rows.map(({snapshot:s,created_at,items,graph,statuses},i)=>{
    if(s){
     items=(studio===1?s.samples:[s.samples[s.sample]]).map(t=>({name:t.name,count:t.frames.length}))
     graph=studio===1?s.graph:s.samples[s.sample].pipeline
    }
    if(live&&studio===1)renameSharpness(graph)
    const names=items.map(t=>esc(t.name)+' · '+t.count+' кадр.').join(' / ')
    const namesOfOutputs=studio===2?outputSteps(graph).map(n=>n.outputName).filter(Boolean):[]
    const state=statuses?.map(v=>({done:'Готово',running:'В работе',queued:'В очереди',failed:'Ошибка'})[v]).join(' · ')
    return '<button type="button"><small>№ '+(rows.length-i)+'　'+new Date(created_at).toLocaleString('ru-RU')+'　·　'+outputSteps(graph).length+' вых.'+(state?'　'+state:'')+'</small><b>'+names+'</b>'+(namesOfOutputs.length?'<span>'+esc(namesOfOutputs.join(' / '))+'</span>':'')+'<span>'+graph.filter(n=>n.name!==outlet).map(n=>esc([n.name,...n.params].join(' · '))).join(' → ')+'</span></button>'
   }).join('')||'<p>Здесь появятся конвейеры и результаты после запуска.</p>')+'</div>',cancel())
  modal.querySelectorAll('.run-list button').forEach((el,i)=>el.onclick=async()=>{
   try{
    const entry=live?await api('studio/'+rows[i].id):rows[i]
    if(context===id&&el.isConnected)restoreRun(entry)
   }catch(e){notify(e.message)}
  })
 }catch(e){notify(e.message)}
}
function restoreRun({studio,snapshot}){
 graphs[1]=snapshot.graph
 samples=snapshot.samples
 sample=snapshot.sample
 if(live){
  upgradeSampling()
  for(const s of samples){s.key=samplingKey();attachJobs(s)}
 }
 graphs[2]=samples[sample]?.pipeline||graphs[2]
 filter=pairPage=pairOutput=stageIndex=0;pairMode=false;checked=[];comparison=[];results=[]
 save('selectionGraph'+id,graphs[1])
 save('samples'+id,samples)
 go(studio,true)
 if(live)for(const s of samples)for(const r of s.outputs)if(r.job)watchResult(id,s,r.job.id)
}
