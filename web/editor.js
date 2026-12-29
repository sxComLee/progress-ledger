function projectPicker(r){
    const groups=areas().map(a=>{
        const items=list().filter(t=>t.area===a)
        return '<optgroup label="'+esc(a)+'">'+uniq(items.map(t=>t.sub)).map(sub=>{
            const t=items.find(t=>t.sub===sub)
            return '<option value="'+t.id+'" '+(r.sub===sub&&a===r.area?'selected':'')+'>'+esc(sub)+'</option>'
        }).join('')+'</optgroup>'
    }).join('')
    return '<label>所属项目<select id="project" required><option value="">选择项目</option><option value="+">＋ 新建项目或领域</option>'+groups+'</select></label>'+
        '<div class="two" id="customProject" hidden>'+['area','sub'].map((k,i)=>field(k,i?'项目 / 小类':'领域 / 大类',r[k])+
        '<datalist id="opt'+k+'">'+uniq(list().map(x=>x[k])).map(x=>'<option value="'+esc(x)+'">').join('')+'</datalist>').join('')+'</div>'
}
function edit(id='',copy=false,from=null){
    const isDay=view==='day'&&!query
    let r=id?find(id):{area:area||'',sub:sub||'',state:isDay?'已安排':'进行中',owner:'我',date:isDay?chosen:'',steps:[]}
    if(copy){id='';r={...r,title:r.title+' · 副本',state:'进行中',date:'',time:'',fact:'',link:'',block:'',steps:r.steps.map(s=>({...s,done:false}))}}
    const when='<div class="two">'+field('date','计划日期',r.date,'date')+field('time','时间',r.time,'time')+'</div>'
    const props='<div class="two"><label>状态'+select('state',states,r.state)+'</label>'+field('owner','负责人',r.owner,'text',true)+'</div>'
    const info=field('fact','进展与依据',r.fact,'area')+field('block','卡点或等待条件',r.block)
    const details='<details id="extra"><summary>长期目标、核验与复盘</summary>'+field('longGoal','长期目标',r.longGoal||'','area')+field('steps','核验步骤，每行一步，完成的行以 + 开头',r.steps.map(s=>(s.done?'+':'')+s.label).join('\n'),'area')+field('checkpoint','验收条件或时间窗口',r.checkpoint)+field('review','要复盘的问题',r.review,'area')+'</details>'+
        '<details><summary>原始材料与备注</summary>'+field('link','文件绝对路径或网页地址',r.link)+field('memo','本次修改说明')+'</details>'
    pop(id?'编辑事项':'新建事项',field('title','事项名称',from?.title||r.title,'text',true)+projectPicker(r)+
        field('goal','阶段目标',r.goal,'area',true).replace('rows="3"','rows="2"')+
        field('act','下一步',r.act,'area').replace('rows="3"','rows="2"')+
        (id?'':'<div id="proactive"></div>')+(id?props+when+info:(isDay?when:'')+'<details id="setup"><summary>状态与安排<small>'+esc(r.state)+' · '+esc(r.owner)+'</small></summary>'+props+(isDay?'':when)+info+'</details>')+details,
        savebtn('保存事项')+btn('close','取消','',''),async o=>{
        for(const k in o)o[k]=o[k].trim()
        if(!o.area||!o.sub||!o.goal||!o.title||!o.owner)return alert('请补齐名称、项目、目标和负责人。')
        if(o.time&&!o.date)return alert('请指定计划日期。')
        if(o.link.startsWith('/'))o.link='file://'+o.link
        if(o.link&&!anchor(o))return alert('请填写有效的本地路径或网页地址。')
        if(done(o)&&o.block)return alert('请确认原卡点已解除，并清空卡点栏。')
        if(done(o)&&!o.fact)return alert('完成前请补充结果或验收依据。')
        o.steps=o.steps.split('\n').map(s=>s.trim()).filter(Boolean).map(s=>({label:s.replace(/^\+\s*/,''),done:s.startsWith('+')})).filter(s=>s.label)
        const backup=structuredClone(data),before=id?find(id):null,target=id?backup.items.find(t=>t.id===id):{id:uid(),history:[],notes:[],apple:''}
        if(!id)backup.items.unshift(target)
        const msg=!id?'创建 · '+o.state:before.state===o.state?'更新进展':before.state+' → '+o.state
        const desc=[o.memo,o.fact, o.block?'卡点　'+o.block:'', o.act?'下一步　'+o.act:'',o.date+' '+o.time].filter(a=>a.trim()).join('\n')
        delete o.memo
        if(!o.longGoal&&!before?.longGoal)delete o.longGoal
        if(before&&(before.longGoal||'')!==(o.longGoal||'')){
            if(!confirm('确认变更长期目标？原目标将留在历史中。'))return
        }
        if(before?.block&&!o.block&&!confirm('确认解除卡点？原卡点会保留在变化记录中。'))return
        const applied=practiceToAdd(o.reuseRule,{...o,id:target.id},o.act)
        delete o.reuseRule
        if(before&&before.planned&&before.state!==o.state)target.planned=false
        if(before&&!target.history.length)target.history.push(['初始记录',before.src,before.fact+'　'+before.act])
        if(before&&before.review!==o.review&&o.review&&before.notes.some(n=>n.keep)&&!before.notes.some(n=>!n.keep))target.notes.push({when:today(),obs:o.fact,cause:'',scope:o.sub,rule:'',test:o.review,keep:false})
        Object.assign(target,o,{src:before&&o.fact===before.fact?before.src:'本人更新 · '+today()})
        const changed=before?['state','goal','act','fact','review'].filter(k=>(before[k]||'')!==(target[k]||'')).map(k=>textDiff(fieldNames[k]||'进展',before[k]||'',target[k]||'')):[]
        if(changed.length)logEvent(target,'本人编辑',o.fact||msg,'本人',changed.concat(desc).join('\n'))
        else target.history.push([today(),msg,desc])
        if(before?.longGoal!==target.longGoal&&(target.longGoal||before?.longGoal))logEvent(target,'长期目标',target.longGoal||'已移除', '本人编辑',textDiff('长期目标',before?.longGoal||'',target.longGoal||''))
        if((before?.block||'')!==target.block)recordBlockChange(target,before?.block||'',[])
        if(applied){target.act=applied.act;logPractice(target,applied,o.act)}
        if(await commit(backup,'已保存')){if(target.alarms?.length)lastTouch=target.id;if(from?.after)from.after(target);else detail(target.id)}
    })
    const form=pane.querySelector('form'),picker=$('#project')
    const sync=()=>{
        const chosen=find(picker.value),create=picker.value==='+'
        $('#customProject').hidden=!create
        for(const key of ['area','sub']){
            const field=form.elements[key]
            field.required=create
            field.value=chosen?chosen[key]:key==='area'?r.area:''
        }
        if(!id)refreshPractice()
        if(create)form.elements.sub.focus()
    }
    function refreshPractice(){
        const nextArea=form.elements.area.value.trim(),nextSub=form.elements.sub.value.trim()
        $('#proactive').innerHTML=experienceHint({area:nextArea,sub:nextSub,act:form.elements.act.value})
    }
    if(!id)for(const key of ['area','sub'])form.elements[key].onchange=refreshPractice
    picker.onchange=sync
    if(from||r.area&&!r.sub)picker.value='+'
    sync()
    if(from)form.elements.sub.value=from.hint
    form.elements.title.focus()
    if(!id)form.oninput=()=>{$('#setup small').textContent=[form.elements.state.value,form.elements.owner.value].filter(Boolean).join(' · ')}
}
