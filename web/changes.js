// The feed is read-only. Only a click on a review action can commit to this ledger.
const channel='/*CHANNEL*/'
const feedPath='/*FEED*/'
let feed={changes:[],context:[],sources:{},at:''},feedError='',pendingPacket=null
let lastReview=null,loadingFeed=false
function validDecisions(o){
    const a=o.decisions,b=o.routes
    return (!a||Array.isArray(a)&&a.every(t=>t&&typeof t.id==='string'&&typeof t.pid==='string'&&typeof t.skip==='boolean'&&(t.annotation===undefined||typeof t.annotation==='string')&&validCorrections(t.corrections)&&validKRDecision(t)))&&
        (!b||Array.isArray(b)&&b.every(t=>t&&typeof t.thread==='string'&&typeof t.pid==='string'))
}
const actionName={reminder:'提醒待确认',goal:'目标原话',commitment:'本人安排',detail:'技术依据',report:'工具报告',feedback:'收到反馈',decision:'范围决定',schedule:'调整安排',risk:'待核实',accept:'本人验收',wait:'进展变更',update:'进展变更',ongoing:'进展变更'}
const actor=e=>e.by==='user'?'本人原话':'模型报告'
const shortStamp=e=>e.at.slice(5,10).replace('-','/')+' '+e.at.slice(11,16)
const origin=e=>[e.source,actor(e),seed.replay?'回放':'',e.at.slice(0,16).replace('T',' '),'#'+e.ref].filter(Boolean).join(' · ')

// Optional, private build input. Both aliases and earlier proposals remain suggestions.
const guide=/*LOCAL_GUIDE*/{}
const projectOf=r=>r&&JSON.stringify([r.area,r.sub])
const cleanName=s=>String(s||'').trim().normalize('NFKC').toLowerCase()
const fieldNames={longGoal:'长期目标',goal:'阶段目标',review:'待复盘',state:'状态',date:'日期',block:'卡点',act:'下一步'}
const rowById=id=>feed.changes.find(x=>x.id===id)
function staticRoute(e){
    if(e.project)return {pid:find(e.project)?.id||'',why:'本轮指定'}
    const name=cleanName(e.hint)
    if(!name)return null
    const exact=list().filter(r=>[r.sub,r.title].some(k=>cleanName(k)===name))
    if(exact.length===1)return {pid:exact[0].id,why:'名称一致'}
    const saved=(data.aliases||[]).find(a=>cleanName(a.name)===name)
    if(saved&&find(saved.pid))return {pid:saved.pid,why:'已记住的别名'}
    if(exact.length>1)return {pid:'',why:'同名事项'}
    const preset=(guide.aliases||[]).find(a=>cleanName(a.name)===name)
    if(preset&&find(preset.pid))return {pid:preset.pid,why:'项目目录'}
    return null
}
function mixedThread(thread,target=''){
    const seen=new Set(target?[target]:[])
    for(const ev of feed.changes){
        if(!thread||ev.thread!==thread)continue
        const d=data.decisions?.find(t=>t.id===ev.id)
        if(d?.skip)continue
        const pid=d?.pid||staticRoute(ev)?.pid
        if(pid)seen.add(pid)
        if(seen.size>1)return true
    }
    return false
}
function routingFor(e){
    const direct=staticRoute(e)
    if(direct&&(direct.pid||e.project))return direct
    const prior=e.thread&&data.routes?.find(t=>t.thread===e.thread)?.pid
    if(prior&&find(prior)&&(!direct||[find(prior).sub,find(prior).title].some(s=>cleanName(s)===cleanName(e.hint)))&&!mixedThread(e.thread,prior))return {pid:prior,why:'已记住的线程'}
    return {pid:'',why:'选择归属'}
}
const routeEvent=e=>routingFor(e).pid
function sameFact(e,r){
    if(!r)return false
    if(e.kind==='schedule'&&e.date===r.date)return true
    return r.history.some(h=>h[3]===e.evidence&&h[4]===origin(e))
}
const requiresSeparate=e=>['schedule','accept','reminder'].includes(e.kind)
const changesKind=e=>['ongoing','wait','update','risk','decision'].includes(e.kind)
function bundles(){
    const decided=new Set((data.decisions||[]).map(t=>t.id)),byProject=new Map()
    for(const e of feed.changes){
        if(decided.has(e.id))continue
        const pid=routeEvent(e)
        const routed=board.enabled&&board.proposal(e,find(pid))
        if(routed&&routed.k!=='date')continue
        if(e.kind!=='reminder'&&sameFact(e,find(pid)))continue
        const dest=pid||JSON.stringify([e.thread||e.id,cleanName(e.hint),e.project||''])
        // A date or acceptance always needs its own review, even within a project.
        const key=requiresSeparate(e)?'single-'+e.id:'group-'+dest
        if(!byProject.has(key))byProject.set(key,{key,pid,events:[]})
        byProject.get(key).events.push(e)
    }
    const all=Array.from(byProject.values())
    for(const g of all){
        g.events.sort((a,b)=>b.at.localeCompare(a.at))
        g.main=g.events.find(e=>e.by==='user')||g.events[0]
        g.id=g.main.id
        g.siblings=all.filter(o=>o!==g&&o.pid&&o.pid===g.pid).flatMap(o=>o.events)
        g.plan=planFor(g,find(g.pid),g.events)
        g.priority=g.main.kind==='reminder'?1:g.plan.conflicts.length?0:g.events.some(e=>e.kind==='risk')?1:g.events.some(e=>e.by==='user'&&e.kind!=='feedback')?2:g.plan.lines.length?3:4
    }
    return all.sort((a,b)=>a.priority-b.priority||b.events[0].at.localeCompare(a.events[0].at))
}
const bundle=id=>bundles().find(g=>g.id===id)
function changeSpec(e,r){
    const patch={},labels={state:'状态',date:'日期',block:'卡点',act:'下一步'}
    let headline=actionName[e.kind]||'新增记录',help='',review=true
    if(!r)return {patch,headline:'选择项目',help:'',review:true,lines:[]}
    if(e.kind==='reminder')return {patch,headline,help,review,lines:[]}
    if(e.kind==='schedule'&&e.by==='user'&&active(r)&&e.date>=today()){
        patch.date=e.date;headline='日期改到 '+e.date+(r.time?' '+r.time:'')
        help='保留原时间、状态和负责人。'
    }else if(e.kind==='schedule'){
        headline='只记安排';help='事项已结束、暂停或日期已过，保留现有安排。'
    }else if(e.kind==='accept'&&e.by==='user'&&active(r)){
        Object.assign(patch,{state:'已完成',block:'',act:'本轮验收完成。'})
        headline='确认验收范围';help='核验步骤保持原样。'
    }else if(e.kind==='feedback'){
        headline='只记反馈';help='反馈不代表独立使用或验收通过。';review=false
    }else if(e.by==='user'&&['ongoing','wait'].includes(e.kind)&&active(r)){
        const next=e.kind==='wait'?'等反馈':'进行中'
        if(r.state!==next){patch.state=next;headline=r.state+' → '+next}
        else headline='补充进展'
        help='保留原卡点和核验步骤。'
    }else{
        headline=({decision:'记录决定',risk:'记录卡点',accept:'补充验收依据'})[e.kind]||'补充进展'
        help=e.by==='agent'?'模型报告只作为依据，保留当前状态和核验步骤。':'保留当前状态和核验步骤。'
    }
    for(const k in patch)if(patch[k]===r[k])delete patch[k]
    return {patch,headline,help,review,lines:Object.entries(patch).map(([k,v])=>textDiff(labels[k],r[k],v))}
}
function historicSuggestion(rows,r){
    if(!r)return null
    // A previous proposal can only describe its exact sources and original ledger, never new inputs.
    return (guide.reviews||[]).find(p=>p.pid===r.id&&rows.length===p.refs.length&&
        rows.every(e=>p.refs.includes(e.id)&&!(guide.clips||[]).some(c=>c.pid===r.id&&c.id===e.id&&!matchesClip(c,e)))&&Object.entries(p.before).every(([k,v])=>r[k]===v)&&
        r.history.length===p.nHistory)
}
function choiceFor(rows){
    return (guide.choices||[]).find(c=>c.refs.length===rows.length&&rows.every(e=>c.refs.includes(e.id)))
}
function newFromRows(rows,p,form,settings){
    const a=form.elements
    const attrs=['area','sub','title','goal'].map(k=>a['draft'+k].value.trim())
    if(attrs.some(v=>!v))return alert('请补齐领域、项目、事项和目标。')
    const [area,sub,title,goal]=attrs
    if(list().some(r=>r.area===area&&r.sub===sub&&r.title===title))return alert('此事项已存在，请直接选已有事项。')
    const r={area,sub,title,goal,id:uid(),state:'收件箱',owner:'我',fact:'',act:'',date:'',time:'',review:'',block:'',src:'本人确认归属',checkpoint:'',link:'',apple:'',notes:[],history:[],steps:[]}
    saveRows(rows,r,'create',p.summary,{},settings)
}
function newChoice(c){
    const r=find(c?.pid)
    if(!c||c.pid&&!r)return ''
    if(r)return '<div class="delta"><strong>建议只记到「'+esc(r.sub)+'」的项目动态</strong><p>不修改具体事项。</p></div>'
    return '<div class="delta"><strong>建议新建　'+esc(c.area+' / '+c.sub)+'</strong><p>'+esc(c.title)+'</p><p>仅加入收件箱，不安排日期。</p></div>'+
        '<details class="draftFields"><summary>查看和调整新事项</summary><div class="two">'+field('draftarea','领域',c.area)+field('draftsub','项目',c.sub)+'</div>'+field('drafttitle','事项',c.title)+field('draftgoal','目标',c.goal,'area')+'</details>'
}
function planFor(g,r,rows){
    const first=rows.find(e=>e.by==='user')||rows[0]
    const single=changeSpec(first,r),draft=historicSuggestion(rows,r)
    const conflicts=[],patch={},titles=fieldNames
    const among=rows.filter(changesKind)
    const promises=uniq(rows.filter(e=>e.kind==='commitment'&&e.by==='user').map(e=>e.evidence))
    const guess=!r&&choiceFor(rows)
    let summary=draft?.summary||guess?.summary||first.text
    if(!draft&&!guess&&rows.length>1){
        const latest=rows.find(e=>e.kind==='risk'&&e!==first)||rows.find(e=>e.by==='agent'&&e!==first)
        if(first.by==='user'&&latest)summary=first.text+'　'+latest.text
    }
    const past=rows.some(e=>e.at.slice(0,10)<today())
    const protectedItem=r&&(!active(r)||r.planned)
    const sensitive=requiresSeparate(first)
    const manual=!!(r&&(among.length||promises.length)&&!protectedItem&&!sensitive)
    const groups=uniq(rows.map(e=>e.thread))
    const onlyProject=!!r&&!sensitive&&(draft?.projectOnly||groups.length>1&&!draft&&rows.length>1)
    const statuses=uniq(among.flatMap(e=>[e.status,e.by==='user'?({ongoing:'进行中',wait:'等反馈'})[e.kind]:null]).filter(s=>['进行中','等反馈'].includes(s)))
    const latest=rows.map(e=>Date.parse(e.at)).filter(Number.isFinite)
    const changedLater=r&&latest.length&&r.history.some(h=>h[5]?Date.parse(h[5])>Math.max(...latest):/^\d{4}-\d\d-\d\d$/.test(h[0])&&h[0]>rows[0].at.slice(0,10))
    if(changedLater&&r&&!draft&&(manual||sensitive))conflicts.push('事项在这些消息之后有更新，先核对当前值。')
    if(r&&first.kind==='schedule'&&g.siblings.some(e=>e.kind==='schedule'&&e.date!==first.date))conflicts.push('收到不止一个日期，请单独核对本次安排。')
    if(r&&first.kind==='accept'&&g.siblings.some(e=>e.kind==='risk'||e.kind==='wait'||e.kind==='ongoing'))conflicts.push('还有其他进展或卡点待核对，谨慎确认验收。')
    if(sensitive&&r)Object.assign(patch,single.patch)
    if(manual){
        for(const [k,choices] of Object.entries({state:statuses,act:promises.length?promises:uniq(among.map(e=>e.next).filter(Boolean)),block:uniq(among.map(e=>e.blocker||(!draft&&e.kind==='risk'?e.text:'')).filter(Boolean))})){
            if(choices.length>1)conflicts.push(titles[k]+'有不同说法，可在来源中取消勾选或手动修改。')
            else if(choices.length===1)patch[k]=choices[0]
        }
        if(draft?.patch)Object.assign(patch,draft.patch)
        if(conflicts.length)for(const k of Object.keys(patch))delete patch[k]
    }
    if(r)for(const k in patch)if(patch[k]==null||patch[k]===r[k])delete patch[k]
    const lines=Object.entries(patch).map(([k,v])=>textDiff(titles[k],r[k],v))
    const headline=!r?'选择归属':conflicts.length?'需要核对':onlyProject?'仅归到项目':patch.state?textDiff('状态',r.state,patch.state):sensitive?single.headline:patch.act?'更新下一步':patch.block?'更新卡点':rows.length>1?'合并依据':single.headline
    const committed=!!patch.act&&promises.includes(patch.act)
    return {patch,summary,committed,lines,headline,conflicts,onlyProject,manual,sensitive,help:single.help,past}
}
function needsCheck(g){
    return !!g.main.context||!g.pid||g.events.length>1||!g.main.project||g.main.kind!=='feedback'
}
function changeRow(g){
    const r=find(g.pid),e=g.main,p=g.plan,more=needsCheck(g),count=g.events.length
    const guess=!r&&choiceFor(g.events)
    const label=r?.sub||guess?.sub||e.hint||'待选项目'
    const action=e.kind==='reminder'?'核对提醒':!r?'归类':p.conflicts.length?'看差异':p.onlyProject?'核对范围':more?'核对':'确认'
    const next=!p.onlyProject&&!p.conflicts.length&&p.patch.act?'<p class="stepLine">'+(p.committed?'本人安排':'AI 建议')+'　'+esc(p.patch.act)+'</p>':''
    return '<section class="proposal" data-event="'+esc(e.id)+'">'+
        '<div class="proposalName">'+btn('inspect',esc(label),g.id,'plainTitle')+'<small>'+esc(r?.area||(guess?.pid?'建议记入 '+(find(guess.pid)?.sub||'项目'):guess?.area?'建议新建 · '+guess.area:e.source))+'</small></div>'+
        '<div class="proposalText">'+btn('inspect',esc(p.summary),g.id,'originalLine')+next+
        '<div class="sourceLine"><span class="'+(p.conflicts.length?'warn':'')+'">'+esc(p.headline)+'</span><small>'+esc(count>1?count+' 条来源':e.by==='user'?'本人消息':'模型报告')+' · '+esc(shortStamp(g.events[0]))+'</small></div></div>'+
        '<div class="proposalActions">'+btn(more?'inspect':'acceptChange',action,g.id,'sub')+
        (count===1?btn('skipChange','忽略',g.id,'mute'):'')+'</div></section>'
}
function sourceStatus(){
    let problems=0
    const counts=Object.entries(feed.sources||{}).map(([name,x])=>{
        const lines=[['received','已送达'],['silent','未提交'],['failed','提交被拒'],['interrupted','已取消'],['abnormal','异常结束'],['unknown','结束情况不明'],['cleared','已撤回'],['canceled','旧版异常或取消']]
        problems+=(Number(x.failed)||0)+(Number(x.abnormal)||0)+(Number(x.unknown)||0)
        return '<p><strong>'+esc(name)+'</strong>　'+lines.filter(([k])=>x[k]||k==='received').map(([k,label])=>label+' '+(+x[k]||0)+' 轮').join(' · ')+'</p>'
    }).join('')
    const label=feedError||(seed.replay?'回放样本':counts?'收件检查 · '+shortStamp(feed)+(problems?' · '+problems+' 轮需留意':''):'等待首个轮次信号')
    const help=seed.replay?'只有隔离回放数据。':'这里统计有回执的轮次。未提交可能没有变化，也可能漏报。钩子没有触发的轮次无法统计。'
    return '<details class="sourceStatus" '+(feedError?'open':'')+'><summary>'+esc(label)+'</summary><div class="sourceExplain">'+counts+'<p>'+help+'</p>'+btn('reloadFeed','重新读取','','text')+btn('routing','管理归属','','text')+'</div></details>'
}
function changePage(groups){
    const known=groups.filter(g=>g.pid),unknown=groups.filter(g=>!g.pid)
    const urgent=known.filter(g=>g.priority<4),rest=known.filter(g=>g.priority===4)
    const ignored=(data.decisions||[]).filter(d=>d.skip).map(d=>rowById(d.id)).filter(Boolean)
    const undoLine=lastReview&&undo?'<div class="receipt between"><span>'+esc(lastReview)+'</span>'+btn('undo',icon('undo')+'撤销','','text')+'</div>':''
    const fold=(id,label,rows,open=false)=>rows.length?'<details class="unrouted" id="'+id+'" '+(open?'open':'')+'><summary>'+label+' <small>'+rows.length+' 组</small></summary>'+rows.map(changeRow).join('')+'</details>':''
    const blocked=list().filter(r=>active(r)&&!r.planned&&r.state!=='已安排'&&r.state!=='收件箱'&&r.block&&(!r.date||r.date<=today())&&!groups.some(g=>g.pid===r.id))
    return undoLine+(urgent.length?'<div class="proposals">'+urgent.map(changeRow).join('')+'</div>':!groups.length?empty(feedError||(!feed.at?'正在读取…':'没有待核对的变化。')):'')+
        fold('unlinked','待选项目',unknown,!urgent.length&&unknown.length>0)+
        fold('forReference','其他动态',rest,!urgent.length&&!unknown.length)+
        (blocked.length?'<details id="blocklist" class="unrouted"><summary>原有卡点 <small>'+blocked.length+' 项</small></summary>'+group(blocked)+'</details>':'')+
        (ignored.length?'<details class="unrouted" id="ignored"><summary>已忽略 <small>'+ignored.length+' 条</small></summary>'+ignored.map(e=>'<div class="between"><span>'+esc(e.text)+'</span>'+btn('reopen','重新查看',e.id,'text')+'</div>').join('')+'</details>':'')+sourceStatus()
}
function viewQuote(e){
    const details=[e.context&&'语境（模型概括）　'+e.context,e.question&&'复盘建议　'+e.question,e.next&&'AI 建议　'+e.next,e.blocker&&'卡点　'+e.blocker,e.status&&'状态　'+e.status].filter(Boolean)
    return '<div class="inboxQuote"><small>'+esc(origin(e))+'</small><p>'+esc(e.evidence)+'</p>'+
        (e.evidence===e.text?'':'<p class="dim">摘要　'+esc(e.text)+'</p>')+(details.length?'<small>'+esc(details.join('　'))+'</small>':'')+'</div>'
}
function itemChoices(pid,includeNew=false){
    return '<option value="">选择已有事项</option>'+(includeNew?'<option value="+">＋ 新建项目或事项</option>':'')+
        list().map(x=>'<option value="'+esc(x.id)+'" '+(pid===x.id?'selected':'')+'>'+esc(x.area+' / '+x.sub+' · '+x.title)+'</option>').join('')
}
function projectHistory(r){
    const logs=(data.projectLogs||[]).filter(x=>!r||projectOf(x)===projectOf(r)).slice().reverse()
    if(!logs.length)return ''
    const rows=logs.map(log=>'<details class="projectLog"><summary>'+esc([log.at.slice(0,10),log.sub,log.summary].join(' · '))+'</summary>'+
        displaySections(sectionsFor(log.events.map(rowById).filter(Boolean),r||find(data.decisions?.find(d=>d.id===log.events[0])?.pid)),r,{saved:true})+'</details>').join('')
    return '<details class="projectIndex" '+(r?'':'open')+'><summary>项目动态 <small>'+logs.length+' 组</small></summary>'+rows+'</details>'
}
function routing(){
    const entries=(data.aliases||[]).map((a,i)=>[a.name,a.pid,'a'+i]).concat(
        (data.routes||[]).map((t,i)=>['线程 · '+(feed.changes.find(e=>e.thread===t.thread)?.text||'已记住').slice(0,26),t.pid,'t'+i]))
    pop('管理项目归属','<p>把常用别名关联到一个事项。手动选择优先于目录建议，已确认的历史不会跟着移动。</p>'+
        field('alias','常用别名','','text',true)+'<label>关联到<select required name="pid">'+itemChoices('')+'</select></label>'+
        (entries.length?'<h3>已记住</h3>'+entries.map(([name,pid,key])=>'<div class="between mapRow"><span>'+esc(name)+'　→　'+esc(find(pid)?.sub||'找不到事项')+'</span>'+btn('forget','移除',key,'text')+'</div>').join(''):'')+
        '<details><summary>单个项目的目录建议</summary>'+((guide.aliases||[]).map(a=>'<p>'+esc(a.name)+' → '+esc(find(a.pid)?.sub)+'</p>').join('')||empty('暂无目录建议。'))+'</details>',
        savebtn('保存别名')+btn('close','关闭'),async o=>{
            if(!find(o.pid)||!o.alias.trim())return
            const next=structuredClone(data)
            if(!rememberAlias(next,o.alias,o.pid))return
            if(await commit(next,'已保存别名'))routing()
        })
    for(const button of pane.querySelectorAll('[data-a=forget]'))button.onclick=async()=>{
        const k=button.dataset.id,arr=k[0]==='a'?'aliases':'routes'
        const next=structuredClone(data);next[arr].splice(Number(k.slice(1)),1)
        if(await commit(next,'已移除归属记忆'))routing()
    }
}
function rememberAlias(next,alias,pid){
    const name=cleanName(alias)
    if(!name||name.length>80)return alert('请输入不超过 80 字的别名。')
    const exact=list().filter(r=>[r.sub,r.title].some(s=>cleanName(s)===name))
    if(exact.length===1&&exact[0].id!==pid)return alert('这个名称明确对应另一事项，请使用不同别名。')
    const old=next.aliases?.find(a=>cleanName(a.name)===name)
    if(old&&old.pid!==pid&&!confirm('将这个别名改为指向「'+find(pid).title+'」？原记录保持不变。'))return false
    next.aliases=[...(next.aliases||[]).filter(a=>cleanName(a.name)!==name),{name:alias.trim(),pid}]
    return true
}
function batchMemory(rows,r){
    if(!r)return ''
    const threads=uniq(rows.map(e=>e.thread)),hints=uniq(rows.map(e=>e.hint||''))
    const single=threads.length===1&&threads[0],hint=hints.length===1&&hints[0]
    const canAlias=hint&&!(guide.aliases||[]).some(a=>cleanName(a.name)===cleanName(hint)&&r.id===a.pid)&&!rows.some(e=>e.project)&&!data.aliases?.some(a=>cleanName(a.name)===cleanName(hint)&&r.id===a.pid)&&
        !list().some(a=>[a.sub,a.title].some(s=>cleanName(s)===cleanName(hint)))
    const canRemember=single&&!rows.some(e=>e.project)&&!mixedThread(single,r.id)&&!data.routes?.some(t=>t.thread===single&&t.pid===r.id)
    return (canAlias?'<label class="tick"><input name="alias" type="checkbox">将「'+esc(hint)+'」记作这个事项的别名</label>':'')+
        (canRemember?'<label class="tick"><input name="remember" type="checkbox">本线程未匹配到项目时，优先建议此事项</label>':'')+
        (single&&mixedThread(single,r.id)?'<small>此线程涉及多个事项，不绑定整个线程。</small>':'')
}
function editFields(plan,r){
    if(!plan.manual)return ''
    const opts=uniq([r.state,'进行中','等反馈'])
    const values=Object.assign({},r,plan.patch)
    return '<details class="manualPatch"><summary>手动调整建议</summary>'+
        '<label>状态'+select('proposedState',opts,values.state)+'</label>'+
        ('goal' in plan.patch?field('proposedGoal','阶段目标',values.goal,'area'):'')+
        field('proposedAct','下一步',values.act,'area')+field('proposedBlock','卡点',values.block,'area')+
        '<small>未修改的字段保持原样。清除卡点需另行确认。</small></details>'
}
function inspectChange(id,forced='',pick=''){
    const g=bundle(id)
    if(!g)return render()
    if(g.main.kind==='reminder')return alarmEditor(forced||g.pid,null,g.main)
    let pid=forced||g.pid, selected=new Set(Array.isArray(pick)?pick:pick?[pick]:g.events.map(e=>e.id)),mode='',dirty=false
    const edits=new Map(),notes=new Map()
    function draw(showAll=false,personal=[]){
        const rows=g.events.filter(e=>selected.has(e.id)),r=find(pid),e=rows[0],p=planFor(g,r,rows)
        const atProject=!!r&&(mode?mode==='project':p.onlyProject),multi=g.events.length>1
        const slices=byType(rows,r,p,atProject,multi,edits)
        const hasOptions=!!(r&&!atProject&&(slices.allow||p.manual||slices.info.bins.goal.length||slices.info.questions.length))
        const isDone=!atProject&&p.patch.state==='已完成'
        const ref=multi?'<details class="chooseEvidence" '+(showAll?'open':'')+'><summary>来源　'+rows.length+' / '+g.events.length+' 条 <small>取消勾选可留到下次</small></summary>'+
            g.events.map(t=>'<div class="sourceRow"><label class="tick"><input type="checkbox" data-source="'+esc(t.id)+'" '+(selected.has(t.id)?'checked':'')+'><span>'+esc(t.text)+'</span></label>'+
              '<details><summary>'+esc(origin(t))+'</summary>'+viewQuote(t)+'</details></div>').join('')+'</details>':viewQuote(e)
        const guess=!r&&choiceFor(rows)
        const fields=atProject?'':editFields(p,r)
        const changes=atProject?'':slices.rich?draftRows(p,r):p.lines.map(l=>'<p>'+esc(l)+'</p>').join('')
        const warnings=atProject?'':p.conflicts.map(w=>'<p class="warn">'+esc(w)+'</p>').join('')
        const chooseScope=r&&!p.sensitive?'<div class="scopeChoice"><button type="button" id="atItem" aria-pressed="'+!atProject+'">具体事项</button><button type="button" id="atProject" aria-pressed="'+atProject+'">只记项目动态</button></div>':''
        const label=!r?'':atProject?'记入项目':isDone?'确认本轮完成':p.lines.length?'确认更改':p.manual?'确认记录':'确认依据'
        const action=r?savebtn(label,'confirm')+(!atProject&&(p.lines.length||hasOptions)?savebtn('只存依据','log').replace('class="fill"','class="sub"'):''):guess?savebtn(guess.pid?'记入项目动态':'新建并记录','create'):''
        const warnGate=!atProject&&p.conflicts.length
        const body='<div class="between"><strong>'+esc(r?.sub||e.hint||'选择项目')+'</strong><small>'+esc(!r?'未归类':g.pid!==pid?'本次选择':routingFor(e).why)+'</small></div>'+
          '<details class="routeMenu" '+(!r?'open':'')+'><summary>'+(r?'更改归属':'关联已有事项或新建')+'</summary><select aria-label="选择项目" id="reroute">'+itemChoices(pid,true)+'</select></details>'+
          chooseScope+
          (r?'<h2>'+esc(atProject?r.sub+' · 项目动态':r.title)+'</h2>':'')+
          (Array.isArray(pick)&&pick.length<g.events.length?'<p class="dim">此链接只预选原来的 '+pick.length+' 条，其他收件可在下方「来源」查看。</p>':'')+
          (slices.rich?'':multi?'<p class="batchSummary">'+esc(p.summary)+'</p>':ref)+
          newChoice(guess)+(r?'<div class="delta">'+(atProject?'<strong>仅存到项目历史</strong><p>不会改动「'+esc(r.title)+'」或其他事项。</p>':
              '<strong>'+esc(p.lines.length?'拟更新 '+p.lines.length+' 项':p.headline)+'</strong>'+changes+warnings+
              (slices.rich?(p.lines.length?'':'<p>只记录所选依据，当前字段保持原样。</p>'):p.sensitive||!p.manual?'<p>'+esc(p.help)+'</p>':!p.lines.length?'<p>保留现有字段。需要修改时可在下方调整。</p>':'')+
              (!isDone&&r.block&&!('block' in p.patch)?'<p>保留卡点　'+esc(r.block)+'</p>':''))+'</div>':'')+
          (isDone?'<label class="tick"><input type="checkbox" name="verified">我已确认目标达成，原卡点已解除</label>':'')+
          (warnGate?'<label class="tick"><input name="resolved" type="checkbox">已对照当前记录和不同说法</label>':'')+
          (r&&!atProject?fields+(p.manual?experienceHint(r):''):'')+
          (slices.rich?'<div class="evidenceHead between"><strong>合并依据 · '+rows.length+' 条</strong>'+btn('toggleEvidence','展开原文','','text')+'</div>'+slices.html+slices.questions:'')+
          (r&&!atProject?'<details class="previous"><summary>查看当前记录与目标</summary><dl class="info">'+pair('状态',r.state)+pair('长期目标',r.longGoal)+pair('阶段目标',r.goal)+pair('下一步',r.act)+pair('卡点',r.block)+pair('日期',[r.date,r.time].filter(Boolean).join(' '))+evidence(r)+pair('未核验',r.steps.filter(t=>!t.done).map(t=>t.label).join('、'))+'</dl></details>':'')+
          (multi?ref:'')+(!atProject?batchMemory(rows,r):'')
        pop(r?'核对变化'+(multi?' · '+rows.length+' 条':''):'选择项目',body,
            action+btn('skipOne',rows.length>1?'忽略所选':'忽略这条',e.id,'mute'),(o,action)=>{
                if(!r&&guess&&action==='create'){
                    if(guess.pid)return saveRows(rows,find(guess.pid),'project',p.summary,{})
                    return newFromRows(rows,p,pane.querySelector('form'),o)
                }
                if(!r||!['confirm','log'].includes(action))return
                if(action==='confirm'&&(isDone&&!o.verified||warnGate&&!o.resolved))return
                const additions=slices.allow?readSupplements(form):[]
                if(action==='log'&&(additions.length||edits.size||notes.size)&&!confirm('只存原始依据会放弃本次修改、删除、注释和本人补充。继续吗？'))return
                const updates=action==='confirm'&&slices.allow?activeCorrections(slices.info,edits):new Map()
                if(action==='confirm'&&(updates.size<edits.size||[...notes.keys()].some(k=>!selected.has(k)))&&!confirm('未勾选的来源会留到下次，这些来源上的修订和删除不会保存。继续吗？'))return
                const effective=updates.size?sectionsFor(rows,r,updates):slices.info
                const patch=action==='log'||atProject?{}:{...p.patch}
                if(action==='confirm'&&!atProject&&p.manual){
                    for(const [k,input] of [['state','proposedState'],['act','proposedAct'],['block','proposedBlock'],['goal','proposedGoal']]){
                        if(!(input in o)){delete patch[k];continue}
                        const v=o[input].trim()
                        if(k==='goal'&&!v)return alert('阶段目标不能为空。')
                        if(r[k]===v){delete patch[k];continue}
                        if(k==='state'&&!['进行中','等反馈'].includes(v))return
                        if(k==='block'&&!v&&!confirm('确认原有卡点已经解除？'))return
                        patch[k]=v
                    }
                }
                if(action==='confirm'&&!atProject&&!acceptExtras(o,r,patch,effective,additions))return
                if(action==='confirm'&&!atProject&&p.sensitive&&patch.date&&patch.date<today())return alert('日期已过，请重新核对安排。')
                if(patch.act&&!p.sensitive)o.actSource=patch.act!==p.patch.act?'本人调整':p.committed?'本人安排':'AI 建议'
                saveRows(rows,r,atProject?'project':action,updates.size?correctionSummary(effective):p.summary,patch,o,action==='confirm'?additions:[],updates,notes)
            })
        const form=pane.querySelector('form')
        const maySwitch=(keepPersonal=false)=>{
            const count=readSupplements(form).length
            if(!keepPersonal&&(count||edits.size||notes.size))return confirm('切换归属会放弃本次修改、删除、注释和本人补充。继续吗？')
            if(!dirty)return true
            return confirm('调整范围会重新计算建议。'+(count||edits.size||notes.size?'分项修订和本人补充会保留。':'')+'放弃其他手改内容？')
        }
        const heading=form.querySelector('.head b'),caption=heading.textContent
        const manual=form.querySelector('.manualPatch')
        let jump
        if(slices.allow&&manual){
            jump=document.createElement('button')
            jump.type='button'
            jump.className='reviewFields'
            jump.textContent='单独核对上方字段 ↑'
            jump.title='修改分项不会自动改变状态、目标、卡点或下一步'
            jump.onclick=()=>{
                const delta=form.querySelector('.delta')
                const target=delta.hidden?manual:delta
                if(target===manual)manual.open=true
                pane.scrollTop+=target.getBoundingClientRect().top-heading.parentElement.getBoundingClientRect().bottom-12
            }
            form.querySelector('.tailbtn').prepend(jump)
        }
        const updateButton=()=>{
            const submit=form.querySelector('[value=confirm]')
            if(!submit)return
            submit.disabled=!!form.querySelector('[name=verified]:not(:checked),[name=resolved]:not(:checked)')
            if(hasOptions){
                const count=readSupplements(form).length
                const n=rows.filter(e=>notes.has(e.id)).length
                const corrections=[editCount(slices.info),n?'注释 '+n+' 条':''].filter(Boolean).join(' · ')
                if(jump)jump.hidden=!corrections
                heading.textContent=caption+(corrections?'　草稿 · '+corrections:'')+(count?'　本人补充 '+count+' 条':'')
                const pick=form.elements.adoptGoal
                const changed=count||corrections||(pick?.tagName==='SELECT'?pick.value:pick?.checked)||form.elements.addQuestions?.checked||form.elements.reuseRule?.checked||
                    ['proposedState','proposedAct','proposedBlock','proposedGoal'].some((k,i)=>form.elements[k]&&form.elements[k].value.trim()!==r[['state','act','block','goal'][i]])
                submit.textContent=changed?'确认更改':multi?'合并记录':'确认记录'
                form.querySelector('[value=log]').hidden=!changed
            }
        }
        const names={state:'proposedState',goal:'proposedGoal',block:'proposedBlock',act:'proposedAct'}
        form.oninput=ev=>{
            const k=ev.target.dataset.take
            if(k&&names[k]&&form.elements[names[k]]){
                dirty=true
                form.elements[names[k]].value=ev.target.checked?p.patch[k]:r[k]
                form.elements[names[k]].disabled=!ev.target.checked
                const n=form.querySelectorAll('[data-take]:checked').length
                form.querySelector('.delta strong').textContent=n?'拟更新 '+n+' 项':'不采用上方建议'
            }
            if(ev.target.name.startsWith('draft')||['reuseRule','addQuestions','adoptGoal'].includes(ev.target.name))dirty=true
            if(ev.target.name.startsWith('proposed')){
                dirty=true;form.querySelector('.delta').hidden=true
                for(const name of Object.values(names))if(form.elements[name])form.elements[name].disabled=false
            }
            updateButton()
        }
        if(slices.allow){
            bindSupplements(form,personal,updateButton)
            inputNotes(form,notes,updateButton)
            bindCorrections(form,slices.info,r,edits,updateButton)
        }
        updateButton()
        const toggle=form.querySelector('[data-a=toggleEvidence]')
        if(toggle)toggle.onclick=()=>{
            const all=form.querySelectorAll('.sourceQuote,.technical')
            const expand=toggle.getAttribute('aria-expanded')!=='true'
            for(const a of all)a.open=expand
            toggle.setAttribute('aria-expanded',String(expand))
            toggle.textContent=expand?'收起原文':'展开原文'
        }
        $('#reroute').onchange=ev=>{
            if(!maySwitch()){ev.target.value=pid;return}
            edits.clear();notes.clear()
            if(ev.target.value==='+')return edit('',false,{hint:e.hint||'',title:e.text,after:target=>inspectChange(g.id,target.id)})
            pid=ev.target.value;mode='';dirty=false;draw()
        }
        if($('#atProject'))for(const [k,v] of [['atProject','project'],['atItem','item']]){
            $('#'+k).onclick=()=>{if(atProject!==(v==='project')&&maySwitch()){edits.clear();notes.clear();mode=v;dirty=false;draw()}}
        }
        for(const box of form.querySelectorAll('[data-source]'))box.onchange=()=>{
            const old=pane.scrollTop
            if(selected.size===1&&!box.checked){box.checked=true;return toast('请至少保留一条依据')}
            const invalid=form.querySelector('[data-line-field=text]:invalid')
            if(invalid){box.checked=!box.checked;invalid.reportValidity();return}
            if(!maySwitch(true)){box.checked=!box.checked;return}
            const keep=readSupplements(form)
            if(keep.length||edits.size||notes.size)mode='item'
            if(box.checked)selected.add(box.dataset.source);else selected.delete(box.dataset.source)
            const focusId=box.dataset.source
            const top=box.getBoundingClientRect().top
            dirty=false;draw(true,keep)
            const replacement=pane.querySelector('[data-source="'+focusId+'"]')
            pane.scrollTop=old
            if(replacement){
                pane.scrollTop+=replacement.getBoundingClientRect().top-top
                replacement.focus({preventScroll:true})
            }
        }
        form.querySelector('[data-a=skipOne]').onclick=()=>{
            const count=readSupplements(form).length
            if(count||edits.size||notes.size){
                if(!confirm('忽略会放弃本次修改、删除、注释和本人补充。仍要忽略所选的 '+rows.length+' 条来源吗？'))return
            }else if(rows.length>1&&!confirm('忽略选中的 '+rows.length+' 条？可在已忽略中恢复。'))return
            saveRows(rows,null,'skip','',{})
        }
    }
    draw()
}
async function saveRows(rows,r,action,summary,patch,o={},additions=[],updates=new Map(),notes=new Map()){
    const skip=action==='skip',atProject=action==='project'
    if(!rows.length||!skip&&!r||rows.some(e=>!rowById(e.id)||data.decisions?.some(d=>d.id===e.id)))return
    if(pendingPacket&&!skip){
        const ids=new Set(feed.changes.map(e=>e.id))
        const more=pendingPacket.changes.filter(e=>!ids.has(e.id)&&(routeEvent(e)===r.id||rows.some(x=>x.thread===e.thread)))
        if(more.length&&(Object.keys(patch).length||additions.length||updates.size||notes.size)&&!confirm('核对时同项目或线程又收到 '+more.length+' 条变化。只提交刚才选中的内容？取消后可先关闭核对页查看新提议。'))return
    }
    const next=structuredClone(data),pid=r?.id||'',one=rows[0]
    const at=new Date().toISOString()
    if(atProject){
        next.projectLogs=[...(next.projectLogs||[]),{id:uid(),area:r.area,sub:r.sub,summary,at,events:rows.map(e=>e.id)}]
    }else if(!skip){
        if(action==='create')next.items.unshift(r)
        const t=next.items.find(a=>a.id===pid)
        if(o.alias&&!rememberAlias(next,one.hint,pid))return
        if(o.remember&&one.thread&&!mixedThread(one.thread,pid))next.routes=[...(next.routes||[]).filter(x=>x.thread!==one.thread),{thread:one.thread,pid}]
        const chosen=patch.act??r.act
        const practice=action==='confirm'&&practiceToAdd(o.reuseRule,r,chosen)
        if(practice)patch.act=practice.act
        const lines=Object.entries(patch).map(([k,v])=>textDiff(fieldNames[k],r[k]||'',v))
        if(additions.length)lines.push('本人补充 '+additions.length+' 条　'+uniq(additions.map(x=>personalLabels[x.topic])).join('、'))
        const annotated=action==='confirm'?rows.filter(e=>notes.has(e.id)).length:0
        if(annotated)lines.push('原文注释 '+annotated+' 条')
        if(updates.size)lines.push(editCount(sectionsFor(rows,r,updates))+'，原文见「按内容回看」。')
        const delta=lines.length?lines.join('\n'):'仅存依据，保留当前字段。'
        Object.assign(t,patch)
        if(patch.review&&patch.review!==r.review)t.reviewReady=true
        if(updates.size){
            logEvent(t,'进展变更',summary,'核对 '+rows.length+' 条来源',delta)
        }else if(rows.length===1){
            const kind=action==='log'?'补充记录':actionName[one.kind]||'补充记录'
            logEvent(t,kind,one.evidence,origin(one),[one.text,delta].join('\n'))
        }else{
            const quotes=rows.map(e=>origin(e)+'\n'+e.evidence+(e.text===e.evidence?'':'\n'+e.text)+(e.context?'\n语境　'+e.context:'')).join('\n\n')
            logEvent(t,action==='log'?'补充记录':'进展变更',summary,'合并 '+rows.length+' 条来源',delta+'\n\n'+quotes)
        }
        if(t.block!==r.block)recordBlockChange(t,r.block,rows)
        if('act' in patch&&!requiresSeparate(one)){
            const h=t.history.at(-1)
            h[7]??=''
            h[8]=JSON.stringify({v:1,kind:'next',source:practice?'采用经验':o.actSource||'本人调整',value:patch.act})
        }
        if(additions.length)recordSupplements(t,additions)
        if(practice)logPractice(t,practice,chosen)
    }
    next.decisions=[...(next.decisions||[]),...rows.map(e=>decisionRecord(e,pid,skip,at,updates,action,notes))]
    const message=(skip?'已忽略 ':atProject?'已记入「'+r.sub+'」项目动态 · ':'已记入「'+r.sub+'」 · ')+rows.length+' 条'
    if(await commit(next,message)){
        lastReview=message
        if(!skip&&!atProject)lastTouch=r.id
        render()
    }
}
function applySimple(id){
    const g=bundle(id)
    if(!g||!g.pid)return render()
    if(needsCheck(g))return inspectChange(id)
    saveRows(g.events,find(g.pid),'confirm',g.main.text,{})
}
function recordDecision(id,action,pid='',remember=false){
    const e=rowById(id)
    if(!e)return
    if(action==='skip')return saveRows([e],null,'skip','',{})
    if(action==='log'&&find(pid))return saveRows([e],find(pid),'log',e.text,{},{remember})
    const g=bundles().find(x=>x.events.some(a=>a.id===id))
    if(g)inspectChange(g.id,pid,id)
}
function reopenDecision(id){
    const next=structuredClone(data)
    next.decisions=next.decisions.filter(x=>!x.skip||x.id!==id)
    commit(next,'已恢复到待确认')
}
function receivePacket(p){
    if(p?.v!==1||p.channel!==channel||!validInbox(p.changes)||![p.changes,p.context].every(arr=>Array.isArray(arr)&&arr.every(e=>/^[a-f0-9]{28}$/.test(e.id)&&typeof e.text==='string'))){
        feedError='快照格式或版本不匹配。';render();return
    }
    p=mergedPacket(p)
    if(pane.open&&!pane.querySelector('[value=saveMail]')){pendingPacket=p;return}
    const changed=!feed.at||feed.day!==today()||JSON.stringify([feed.changes,feed.context])!==JSON.stringify([p.changes,p.context])
    const statusChanged=feed.at!==p.at||!!feedError||JSON.stringify(p.sources)!==JSON.stringify(feed.sources)
    feedError='';feed={...p,day:today()}
    if(changed&&pane.open)refreshPendingAlarms()
    if(requestedBatch)queueMicrotask(openRequestedBatch)
    if(!query&&board.views.includes(view)){if(changed)board.refresh();return}
    if(view!=='changes'||query){if(changed)paintNav();return}
    const status=$('.sourceStatus'),keep=status?.open
    if(!changed){
        if(statusChanged&&status){
            status.outerHTML=sourceStatus()
            if(keep)$('.sourceStatus').open=true
        }
        return
    }
    // Keep the item the reader is looking at in place when new rows arrive above it.
    const open=Array.from(document.querySelectorAll('details.unrouted[open]'),x=>x.id)
    const anchor=scrollY>0&&Array.from(document.querySelectorAll('.proposal')).find(x=>x.getBoundingClientRect().bottom>0)
    const top=anchor&&anchor.getBoundingClientRect().top
    render()
    for(const id of open){const el=document.getElementById(id);if(el)el.open=true}
    if(keep)$('.sourceStatus').open=true
    const row=anchor&&document.querySelector('.proposal[data-event="'+anchor.dataset.event+'"]')
    if(row)window.scrollBy(0,row.getBoundingClientRect().top-top)
}
// Resolve a local bookmark once per navigation, after the inbox is ready.
// A bookmark names a known proposal. It carries no mutations or routing overrides.
let requestedBatch=location.hash
function openRequestedBatch(){
    if(!requestedBatch||!feed.at||feedError)return
    const match=/^#review\/([a-z0-9_-]{1,64})$/.exec(requestedBatch)
    requestedBatch=''
    if(!match)return
    const target=guide.reviews?.find(x=>x.link===match[1])
    if(!target)return
    if(pane.open)return toast('请先关闭正在核对的窗口，再打开直达链接。')
    const ids=new Set(target.refs)
    const g=bundles().find(b=>b.pid===target.pid&&b.events.some(e=>ids.has(e.id)))
    const rows=g?.events.filter(e=>ids.has(e.id))||[]
    const sameSource=e=>!(guide.clips||[]).some(c=>c.pid===target.pid&&c.id===e.id&&!matchesClip(c,e))
    if(!g||!ids.size||rows.length!==ids.size||!rows.every(sameSource)){
        const title=find(target.pid)?.sub||'原项目'
        pop('这组待确认内容已变化','<h2>'+esc(title)+'</h2><p>原来的 '+ids.size+' 条来源已有处理、归属变化或缺失。请从待确认列表查看最新内容。</p>',btn('close','回到列表','','fill'))
        return
    }
    inspectChange(g.id,'',target.refs)
}
window.addEventListener('hashchange',()=>{requestedBatch=location.hash;openRequestedBatch()})
window.progressPacket=receivePacket
pane.addEventListener('close',()=>{if(pendingPacket&&!pane.open){const p=pendingPacket;pendingPacket=null;receivePacket(p)}})
function readFeed(){
    if(database)return ledgerStore.poll()
    if(loadingFeed)return
    loadingFeed=true
    const tag=document.createElement('script')
    tag.src=feedPath+'?v='+Date.now()
    tag.onload=()=>{tag.remove();loadingFeed=false}
    tag.onerror=()=>{tag.remove();loadingFeed=false;feedError='本次没有读到快照。请保持入口和数据文件在原目录。';if(view==='changes'||board.views.includes(view))render()}
    document.head.appendChild(tag)
}
