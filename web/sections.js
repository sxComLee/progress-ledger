// Preserve every selected receipt. The source and actor determine what may be proposed.
// A summary, a changed field and a user decision are separate facts.
const sectionNames={goal:'长期目标',decision:'重要决定',commitment:'本人安排',result:'阶段成果',feedback:'反馈原话',risk:'卡点与风险',detail:'技术依据',other:'其他记录'}
const sectionOrder=['goal','decision','commitment','result','feedback','risk','other','detail']
const matchesClip=(c,e)=>c.id===e.id&&c.by===e.by&&c.kind===e.kind&&c.raw===e.text&&c.evidence===e.evidence
const clipFor=(e,r)=>{
    const c=(guide.clips||[]).find(c=>c.pid===r?.id&&matchesClip(c,e))
    if(c)return c
    const user=e.by==='user'
    const topic=e.kind==='feedback'?'feedback':e.kind==='risk'?'risk':e.kind==='detail'?'detail':
        user&&['goal','decision','commitment'].includes(e.kind)?e.kind:
        ['update','report'].includes(e.kind)?'result':'other'
    // Only the user can supply a goal or commitment. Untyped records stay visible.
    const summary=topic==='feedback'||topic==='goal'||topic==='commitment'?e.evidence:e.text
    return {topic,summary,context:user&&e.context?'语境（模型概括）　'+e.context:'',question:e.question||''}
}
function sectionsFor(rows,r,edits=new Map()){
    const bins=Object.fromEntries(sectionOrder.map(k=>[k,[]]))
    const ordered=rows.slice().sort((a,b)=>a.at.localeCompare(b.at)||Number(b.by==='user')-Number(a.by==='user'))
    const suggestions=[]
    ordered.forEach((e,i)=>{
        // An earlier personal correction keeps its topic if the guide changes later.
        const clip=clipFor(e,r)
        const prior=edits.size&&correctableTopics().find(k=>k!=='questions'&&edits.has(correctionKey(e,k)))
        const c=prior?{...clip,topic:prior}:clip
        const part=correctedPart(e,i+1,c,edits)
        ;(bins[c.topic]||bins.other).push(part)
        const question=c.question||edits.get(correctionKey(e,'questions'))?.original
        if(!question)return
        const q=correctedPart(e,i+1,{topic:'questions',summary:question,context:''},edits)
        const dup=suggestions.find(x=>x.base.summary===q.base.summary&&x.c.summary===q.c.summary&&x.removed===q.removed)
        if(dup)dup.keys.push(q.key)
        else suggestions.push(q)
    })
    const questions=uniq(suggestions.filter(x=>!x.removed).map(x=>x.c.summary))
    return {bins,questions,suggestions,ordered}
}
function quoteFold(x){
    const {e,c,no}=x
    const src=(c.technical?'技术依据 · ':'')+(e.by==='user'?'本人':'模型')+' · '+shortStamp(e)
    const head=c.topic==='feedback'?(e.by==='user'?'「'+c.summary+'」':'模型转述　'+c.summary):c.summary
    return '<div class="receiptFact" data-ref="'+esc(e.id)+'"><p>'+esc(head)+'</p>'+
        (c.context?'<p class="citationNote">'+esc(c.context)+'</p>':'')+
        '<details class="sourceQuote'+(c.technical?' technical':'')+'"><summary>'+esc(src)+'　原文 '+no+'</summary>'+viewQuote(e)+'</details>'+savedControls(x)+'</div>'
}
// Personal additions live in this dialog until the user submits. They are not incoming receipts.
const personalLabels={goal:'长期目标',decision:'重要决定',result:'阶段成果',questions:'待复盘'}
const personalHints={goal:'补充你希望长期达成的目标',decision:'你决定了什么？',result:'已经完成了什么？',questions:'你想复盘什么问题？'}
const linesOf=text=>String(text||'').split('\n').map(x=>x.trim()).filter(Boolean)
const containsGoal=(r,text)=>linesOf(text).every(x=>linesOf(r.longGoal).includes(x))
function appendLines(previous,texts){
    const known=new Set(linesOf(previous))
    const additions=uniq(texts.flatMap(linesOf)).filter(line=>!known.has(line))
    return [previous,...additions].filter(Boolean).join('\n')
}
function supplementRow(k,value=''){
    const name=personalLabels[k]
    return '<div class="supplement"><div class="between"><small>本人补充 · 确认后保存</small>'+
        '<button type="button" class="removeSupplement" aria-label="移除这条'+name+'">移除</button></div>'+
        '<textarea rows="2" aria-label="自定义'+name+'" data-personal="'+k+'" placeholder="'+personalHints[k]+'">'+esc(value)+'</textarea></div>'
}
function readSupplements(form){
    const items=[]
    for(const el of form.querySelectorAll('[data-personal]')){
        const topic=el.dataset.personal,text=el.value.trim()
        if(text&&Object.hasOwn(personalLabels,topic)&&!items.some(x=>x.topic===topic&&x.text===text))items.push({topic,text})
    }
    return items
}
function bindSupplements(form,existing,refresh){
    for(const btn of form.querySelectorAll('[data-add-personal]')){
        const k=btn.dataset.addPersonal,list=btn.closest('section').querySelector('.supplements')
        for(const item of existing.filter(x=>x.topic===k))list.insertAdjacentHTML('beforeend',supplementRow(k,item.text))
        const label=()=>{btn.textContent=list.childElementCount?'＋ 再添加':'＋ 添加'}
        label()
        btn.onclick=()=>{
            let field=Array.from(list.querySelectorAll('textarea')).find(el=>!el.value.trim())
            if(!field){
                list.insertAdjacentHTML('beforeend',supplementRow(k))
                field=list.lastElementChild.querySelector('textarea')
            }
            label()
            field.focus({preventScroll:true})
            // Sticky actions are inside the scrolling dialog and otherwise cover the last line.
            const box=field.getBoundingClientRect()
            const top=form.querySelector('.head').getBoundingClientRect().bottom+42
            const bottom=form.querySelector('.tailbtn').getBoundingClientRect().top-18
            if(box.bottom>bottom)pane.scrollTop+=box.bottom-bottom
            else if(box.top<top)pane.scrollTop+=box.top-top
        }
        list.onclick=event=>{
            const remove=event.target.closest('.removeSupplement')
            if(!remove)return
            const row=remove.closest('.supplement')
            const next=row.nextElementSibling||row.previousElementSibling
            row.remove()
            label()
            const focus=next?.querySelector('textarea')||btn
            focus.focus({preventScroll:true})
            refresh()
        }
    }
}
// Keep manual entries on their own history record field so backup, merge and undo stay atomic.
function recordSupplements(t,items){
    if(!items.length)return
    const h=t.history.at(-1)
    h[7]??=''
    h[8]??=''
    h[9]=JSON.stringify({v:1,kind:'personal',items})
}
function personalHistory(r){
    return r.history.flatMap(h=>{
        if(!h[9])return []
        try{
            const a=JSON.parse(h[9])
            if(a?.v!==1||a.kind!=='personal'||!Array.isArray(a.items))return []
            return a.items.filter(x=>x&&Object.hasOwn(personalLabels,x.topic)&&typeof x.text==='string'&&x.text.trim())
                .map((x,i)=>({topic:x.topic,text:x.text,when:h[0],key:'personal/'+h[5]+'/'+i}))
        }catch{return []}
    })
}
function topicSection(k,title,body,allow,manual=[]){
    const own=manual.filter(x=>x.topic===k)
    const extra=own.map(x=>'<div class="personalFact"><p>'+esc(x.removed?'已撤回，原文保留':x.text)+'</p><small>本人补充 · '+esc(x.when)+'</small>'+savedControls(x)+'</div>').join('')
    const add=allow?'<button type="button" data-add-personal="'+k+'" aria-label="添加'+personalLabels[k]+'" class="text addPersonal">＋ 添加</button>':''
    const host=allow?'<div class="supplements"></div>':''
    return '<section class="slice topic-'+k+(!body&&!extra?' blankTopic':'')+'"><h3>'+title+add+'</h3>'+
        '<div class="sectionContent">'+body+extra+host+'</div></section>'
}
function selectGoal(rows,r){
    const opts=rows.filter(x=>!x.removed&&x.c.summary.trim()&&!containsGoal(r,x.c.summary))
    if(!opts.length)return ''
    const pick=opts.length===1?
        '<label class="tick"><input type="checkbox" name="adoptGoal" value="'+esc(opts[0].e.id)+'">采用这条目标建议</label>':
        '<label>选择要采用的目标<select name="adoptGoal"><option value="">仅存原话</option>'+opts.map(x=>'<option value="'+esc(x.e.id)+'">'+esc(x.c.summary)+'</option>').join('')+'</select></label>'
    return '<div class="goalOption">'+pick+'<small>可单独添加自己的目标，提交时另行确认。</small></div>'
}
function displaySections(info,r,{allowGoal=false,showStage=false,saved=false,canAdopt=false}={}){
    const bins=info.bins,manual=info.personal||[]
    const goalNote=r?.longGoal?'当前　'+r.longGoal:'当前未设置'
    return sectionOrder.map(k=>{
        const arr=bins[k],own=manual.filter(x=>x.topic===k).length
        const allow=allowGoal&&Object.hasOwn(personalLabels,k)
        const facts=arr.map(x=>(correctableTopics().includes(k)?renderCorrection(x,allow):quoteFold(x))+(k==='goal'&&!x.removed&&canAdopt&&r?.id&&x.e.by==='user'&&!containsGoal(r,x.c.summary)?
            btn('adoptSaved','确认采用这项目标',r.id+':'+x.e.id,'text'):'')).join('')
        if(!arr.length&&!own&&!allow&&!(k==='goal'&&showStage))return ''
        if(k==='goal')return (arr.length||own||allow?topicSection(k,saved?'目标依据':'长期目标',
            (saved?'':'<small class="currentGoal">'+esc(goalNote)+'</small>')+facts+(allow?'<div class="goalSelection">'+selectGoal(arr,r)+'</div>':''),allow,manual):'')+
            (showStage?'<section class="slice topic-stage"><h3>阶段目标</h3><p>'+esc(r.goal)+'</p></section>':'')
        if(k==='detail')return '<details class="slice technical"><summary>技术依据　'+arr.length+'</summary>'+facts+'</details>'
        const count=arr.filter(x=>!x.removed).length+manual.filter(x=>x.topic===k&&!x.removed).length
        const title=sectionNames[k]+(arr.length+own?'<small data-total="'+k+'">'+count+'</small>':'')
        if(allow||own)return topicSection(k,title,facts,allow,manual)
        return '<section class="slice topic-'+k+'"><h3>'+title+'</h3>'+facts+'</section>'
    }).join('')
}
function questionsPanel(info,r,allow){
    const existing=linesOf(r?.review)
    const qs=info.suggestions.filter(q=>q.revId||q.removed||q.edited||!existing.includes(q.c.summary))
    const own=info.personal?.some(x=>x.topic==='questions')
    if(!qs.length&&!allow&&!own)return ''
    const canAdd=qs.some(q=>!q.removed&&!existing.includes(q.c.summary))
    const suggestions=qs.length?'<div class="suggestedQuestions"><small>AI 建议</small><ul>'+qs.map(q=>renderCorrection(q,allow)).join('')+'</ul>'+
        (allow?'<label class="tick" '+(canAdd?'':'hidden')+'><input name="addQuestions" type="checkbox">将保留的建议加入待复盘</label>':'')+'</div>':''
    return topicSection('questions','待复盘',suggestions,allow,info.personal)
}
function byType(rows,r,plan,atProject,multi=false,edits=new Map()){
    const info=sectionsFor(rows,r,edits)
    const rich=!plan.sensitive&&('act' in plan.patch||'block' in plan.patch||multi||rows.length>1||rows[0]?.context||info.questions.length||info.bins.goal.length||info.bins.commitment.length||info.bins.detail.length||info.bins.decision.length||info.bins.risk.length||info.bins.result.length)
    const allow=!!(r&&!atProject&&rich)
    const parts=rich?displaySections(info,r,{allowGoal:allow,showStage:allow&&!!info.bins.goal.length&&!plan.patch.goal}):''
    return {info,rich,allow,html:parts,questions:rich?questionsPanel(info,r,allow):''}
}
function acceptExtras(o,r,patch,info,items=[]){
    const own=k=>items.filter(x=>x.topic===k).map(x=>x.text)
    const goals=own('goal')
    if(o.adoptGoal){
        const found=info.bins.goal.find(x=>!x.removed&&x.e.by==='user'&&x.e.id===o.adoptGoal)
        if(!found)return false
        goals.unshift(found.c.summary)
    }
    const goal=appendLines(r.longGoal,goals)
    if(goal!==(r.longGoal||'')){
        if(!confirm('单独确认长期目标\n\n原目标　'+(r.longGoal||'未设置')+'\n\n确认后将保留以下目标\n'+goal+'\n\n是否采用？取消会返回核对页，尚未保存。'))return false
        patch.longGoal=goal
    }
    const questions=appendLines(r.review,[...(o.addQuestions?info.questions:[]),...own('questions')])
    if(questions!==r.review)patch.review=questions
    return true
}
function recordBlockChange(t,before,rows){
    if(before===t.block||!t.history.length)return
    const act=!t.block?'解除':!before?'新增':'变更'
    const h=t.history.at(-1)
    // Preserve the string-only history format, including legacy 3-column entries.
    if(h.length<7||h[1]==='长期目标')t.history.push([today(),'卡点'+act,textDiff('卡点',before,t.block),t.block||'已解除','本人编辑',new Date().toISOString(),''])
    t.history.at(-1)[7]=JSON.stringify({v:1,kind:'block',act,before,after:t.block,refs:rows.map(e=>e.id)})
}
function blockChanges(r){
    return r.history.flatMap(h=>{
        if(!h[7])return []
        try{
            const step=JSON.parse(h[7])
            if(step?.v!==1||step.kind!=='block'||!['新增','变更','解除'].includes(step.act)||typeof step.before!=='string'||typeof step.after!=='string')return []
            return [{...step,date:h[0]}]
        }catch{return []}
    })
}
function savedInfo(r,doc=data){
    const projects=new Set((doc.projectLogs||[]).flatMap(log=>log.events))
    const decisions=(doc.decisions||[]).filter(t=>t.pid===r.id&&!t.skip&&!t.krReview&&!projects.has(t.id))
    const accepted=new Set(decisions.map(t=>t.id))
    return approvedParts(r,(doc.inbox||[]).filter(e=>accepted.has(e.id)),decisions)
}
function savedOutline(r){
    const info=savedInfo(r),{bins,personal,suggestions}=info
    return sectionOrder.flatMap(k=>bins[k].filter(x=>!x.removed).map(({e,c,edited})=>
        '• '+(k==='goal'?'目标依据':sectionNames[k])+'　'+c.summary+(c.context?'　'+c.context:'')+'　'+(edited?'本人修订 · ':'')+origin(e)))
        .concat(suggestions.filter(q=>q.edited&&!linesOf(r.review).includes(q.c.summary)).map(q=>'• 复盘建议　'+q.c.summary+'　本人修订'))
        .concat([...partsOf(info),...personal].filter(x=>x.note).map(x=>'• 本人注释　'+x.note+'　'+(x.e?origin(x.e):x.when)))
        .concat(personal.filter(x=>!x.removed).map(x=>'• '+personalLabels[x.topic]+'　'+x.text+'　本人补充 · '+x.when))
}
function savedSections(r){
    const info=savedInfo(r),trail=blockChanges(r)
    const personalCount=info.personal.length?' · 本人补充 '+info.personal.length+' 条':''
    const memory=info.ordered.length||info.personal.length?'<details class="savedSlices"><summary>按内容回看 <small>'+info.ordered.length+' 条来源'+personalCount+'</small></summary>'+
        displaySections(info,r,{saved:true,canAdopt:true})+questionsPanel(info,r,false)+'</details>':''
    const record=trail.length?'<details class="blockTrail"><summary>卡点变化 <small>'+trail.length+' 次</small></summary>'+
        trail.slice().reverse().map(h=>'<div class="entry"><small>'+esc(h.date+' · '+h.act)+'</small><p>'+esc((h.before||'无')+' → '+(h.after||'已解除'))+'</p></div>').join('')+'</details>':''
    return memory+record
}
async function adoptSaved(id,ref){
    const r=find(id)
    if(!r)return
    const info=savedInfo(r),patch={}
    if(!acceptExtras({adoptGoal:ref},r,patch,info)||!patch.longGoal||patch.longGoal===r.longGoal)return
    const {e,c,edited}=info.bins.goal.find(v=>v.e.id===ref)
    if(await change(id,t=>{
        t.longGoal=patch.longGoal
        logEvent(t,'长期目标',edited?c.summary:e.evidence,(edited?'本人修订 · ':'')+origin(e),textDiff('长期目标',r.longGoal||'',patch.longGoal))
    },'已采用长期目标'))detail(id)
}
function draftRows(p,r){
    if(!r)return ''
    return ['state','goal','block','act'].filter(k=>k in p.patch).map(k=>{
        const label=k==='act'?'下一步':fieldNames[k]
        const text=k==='state'?r.state+' → '+p.patch[k]:p.patch[k]||'清空'
        return '<div class="proposalField"><label><input type="checkbox" data-take="'+k+'" checked>'+label+'</label><div>'+
            (k==='act'?'<em>'+(p.committed?'本人安排':'AI 建议')+'</em>':'')+esc(text)+
            (k!=='state'&&r[k]?'<small>原来　'+esc(r[k])+'</small>':'')+'</div></div>'
    }).join('')
}

function nextSource(r){
    for(const h of r.history.slice().reverse()){
        if(!h[8])continue
        try{
            const a=JSON.parse(h[8])
            if(a?.v===1&&a.kind==='next')return a.value===r.act&&['本人安排','AI 建议','本人调整','采用经验'].includes(a.source)?a.source:''
        }catch{}
    }
    return ''
}
