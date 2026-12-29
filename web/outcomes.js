// Optional, local review layer. All durable actions use the existing v2 transaction.
function validKRDecision(d){
    const v=d.krReview
    if(v===undefined)return true
    return !!v&&!d.skip&&!d.confirmed&&['apply','evidence','keep'].includes(v.mode)&&
        typeof v.group==='string'&&/^(?:[a-f0-9-]{8,48}|x\d{13,48})$/.test(v.group)&&Number.isFinite(Date.parse(d.at))&&
        (v.rivals===undefined||Array.isArray(v.rivals)&&v.rivals.every(id=>typeof id==='string'&&/^[a-f0-9]{28}$/.test(id)))&&
        typeof v.k==='string'&&/^(KR[1-9]\d?|date)$/.test(v.k)&&
        ['value','was','ref','label'].every(k=>typeof v[k]==='string'&&v[k].length<=300)&&
        (v.k!=='date'||[v.value,v.was].every(s=>s===''||/^\d{4}-\d\d-\d\d$/.test(s)))
}
const board=(()=>{
    const config=/*OBJECTIVES*/null
    const enabled=!!config&&!demo&&!seed.replay&&config.channel===channel
    const views=enabled?['okr','portfolio','outcome','flow','checked']:[],slotKey=key+'.shortlist'
    const b=(s,t,c='text')=>btn('okr',t,s,c)
    const link=(s,t)=>b(s,esc(t)+icon('chevron'))
    const dot=r=>'<i class="ocDot" style="background:'+colors[areas().indexOf(r.area)%colors.length]+'"></i>'
    const groupItems=r=>list().filter(x=>projectOf(x)===projectOf(r))
    const cards=enabled?config.cards:{}
    const card=r=>{
        const c=cards[r?.id]
        return c&&c.name===r.sub&&c.area===r.area?c:null
    }
    function projects(){
        const rows=new Map()
        for(const r of list()){
            const k=projectOf(r)
            if(!rows.has(k)||card(r))rows.set(k,r)
        }
        return [...rows.values()]
    }
    const root=r=>r&&groupItems(r).find(x=>card(x))||r
    const rowsFor=(doc,pid)=>(doc.decisions||[]).filter(x=>x.pid===pid&&x.krReview)
    const effective=(doc,pid,k)=>rowsFor(doc,pid).filter(x=>x.krReview.k===k&&x.krReview.mode==='apply')
        .reduce((last,x)=>!last||Date.parse(x.at)>=Date.parse(last.at)?x:last,null)
    const result=(r,k,doc=data)=>effective(doc,r.id,k)?.krReview.value||card(r)?.results[k]?.base||'待核对'
    const clock=e=>e.at.slice(5,16).replace('T',' ').replace('-','/')
    const last=(r,k)=>effective(data,r.id,k)
    const asText=s=>typeof s==='string'&&!!s.trim()
    const sourceName=e=>e.source==='Antigravity'?'反重力':e.source
    const sourceList=rows=>esc(uniq(rows.map(sourceName)).join('、'))+' · '+rows.length+' 条依据'
    let selected='',prior='okr',picked={},receipt=''
    const normalize=s=>cleanName(s).replace(/\s+/g,'')
    function outline(doc,r){
        return Object.entries(card(r)?.results||{}).map(([k,v])=>k+'　'+v.label+'　'+result(r,k,doc)+(effective(doc,r.id,k)?'（已确认）':'（建议口径）'))
    }
    function shared(doc,r){
        if(!enabled||!card(r))return []
        return Object.keys(card(r).results).flatMap(k=>{
            const d=effective(doc,r.id,k)
            if(!d||!doc.inbox?.some(e=>e.id===d.id))return []
            const line=cleanShared(k+' · '+d.krReview.value,160)
            return line?[line]:[]
        })
    }
    // A candidate must come from a scoped model output or an exact, immutable legacy receipt.
    function proposal(e,r){
        if(!enabled||!r)return null
        if(e.kind==='schedule'){
            if(e.by!=='user'||!e.project||!active(r)||!e.date||e.date<today()||alarmRules(r).length)return null
            return {pid:r.id,k:'date',value:e.date,ref:'schedule',label:'计划日期',was:r.date}
        }
        if(!['update','ongoing','wait','risk','accept'].includes(e.kind)||e.kind==='accept'&&e.by!=='user')return null
        const c=card(r)
        if(!c||r.id!==e.project)return null
        let k=e.kr,v=e.value,ref=e.factKey
        const clip=config.clips?.[e.id]
        if(!k&&clip&&clip.pid===r.id&&clip.text===e.text&&clip.evidence===e.evidence){
            k=clip.kr;v=clip.value;ref=clip.ref
        }
        if(!/^KR[1-9]\d?$/.test(k)||!c.results[k]||!asText(v)||v.length>60||!asText(ref)||ref.length>48)return null
        return {pid:r.id,k,value:v.trim(),ref:ref.trim(),label:c.results[k].label,was:result(r,k)}
    }
    function ledger(){
        const seen=new Map((data.decisions||[]).map(d=>[d.id,d]))
        const bySlot=new Map(),status=new Map(),all=[]
        const reviewedAgainst=new Set((data.decisions||[]).flatMap(d=>d.krReview?.rivals||[]))
        for(const e of feed.changes){
            const prev=seen.get(e.id),pid=routeEvent(e),p=proposal(e,find(pid))
            if(prev){status.set(e.id,prev.krReview?.mode==='keep'?'保留原状':prev.krReview?.mode==='evidence'?'仅附依据':prev.skip?'已忽略':'已处理');continue}
            if(!p){
                status.set(e.id,!pid?'待归属':e.kind==='feedback'?'仅反馈':e.kind==='reminder'?'核对提醒':e.kind==='schedule'?'核对安排':e.kind==='accept'?'核对验收':'项目动态')
                continue
            }
            const {k,ref,value,was}=p
            const eq=rowsFor(data,pid).some(d=>d.krReview.k===k&&normalize(d.krReview.ref)===normalize(ref)&&normalize(d.krReview.value)===normalize(value))
            if(normalize(value)===normalize(was)||eq){status.set(e.id,eq?'重复 · 已处理':'无变化');continue}
            const id=pid+'/'+k,normalized=normalize(value)
            if(!bySlot.has(id))bySlot.set(id,new Map())
            const slot=bySlot.get(id)
            if(slot.has(normalized)){
                slot.get(normalized).rows.push(e);status.set(e.id,'同一结果 · 已合并');continue
            }
            const item={...p,id:e.id,rows:[e],conflict:false}
            slot.set(normalized,item);all.push(item);status.set(e.id,'待确认')
        }
        for(const slot of bySlot.values())for(const p of slot.values()){
            p.rivals=[...slot.values()].filter(other=>other!==p).flatMap(other=>other.rows.map(e=>e.id))
            p.earlier=p.rows.some(e=>reviewedAgainst.has(e.id))
            if(slot.size>1||p.earlier){p.conflict=true;status.set(p.id,'口径有分歧')}
            p.refs=uniq(p.rows.map(e=>proposal(e,find(p.pid)).ref))
        }
        return {all,status}
    }
    const pending=()=>ledger().all
    const diff=p=>'<span class="ocDiff"><span>'+esc(p.was||'未安排')+'</span><i>→</i><strong>'+esc(p.value)+'</strong></span>'
    const label=p=>esc(find(p.pid)?.sub||'原项目')+' · '+(p.k==='date'?'改期':esc(p.k))
    function line(p){
        const r=find(p.pid)
        const text='<span class="ocTarget">'+dot(r)+'<b>'+label(p)+'</b><small>'+esc(p.label)+'</small></span>'+
            diff(p)+'<small class="ocSource">'+sourceList(p.rows)+icon('chevron')+'</small>'
        return '<div class="ocLine" data-kr-id="'+p.id+'">'+b('see:'+p.id,text,'ocReview')+
            (p.conflict?b('see:'+p.id,'核对分歧','ocConflict'):b('yes:'+p.id,'确认','ocYes'))+'</div>'
    }
    function inboxHeader(){
        const q=pending()
        return '<div class="ocLinks">'+link('flow','全部收件与归集过程')+link('okr',q.length+' 处变化待确认')+link('checked','处理记录')+'</div>'
    }
    function queueHtml(q){
        const safe=q.filter(p=>!p.conflict)
        return (q.length?'<div class="ocList">'+q.map(line).join('')+'</div>':'')+
          '<div class="between ocFooter"><div class="ocLinks">'+link('flow','查看归集过程')+link('checked','处理记录')+'</div>'+
          (safe.length>1?b('all','确认这 '+safe.length+' 处'+(q.length!==safe.length?'无分歧变化':''),'fill'):'')+'</div>'
    }
    async function remember(){
        try{await ledgerStore.set(slotKey,JSON.stringify(picked))}catch{toast('选择只在本页保留')}
        render()
    }
    function init(){
        if(!enabled)return
        document.body.classList.add('withOutcomes')
        Object.assign(names,{okr:'今天',portfolio:'全部项目',outcome:'项目目标',flow:'归集过程',checked:'处理记录',changes:'对话收件',home:'今日安排'})
        view='okr'
        try{
            const last=JSON.parse(ledgerStore.get(slotKey)||'{}')
            for(const r of projects()){
                const sel=last[r.id]
                if(sel&&['focus','later',''].includes(sel.mode))picked[r.id]={mode:sel.mode,metric:Number.isInteger(sel.metric)?sel.metric:-1,choice:Number.isInteger(sel.choice)?sel.choice:0}
            }
        }catch{}
    }
    function choice(r){
        const c=card(r),s=picked[r.id]||{},opt=c?.options?.[s.choice||0]
        return {mode:s.mode,metric:c?.metricOptions?.[s.metric],
            act:opt?.[1]||c?.suggestion?.act||r.act,check:opt?.[2]||c?.suggestion?.check||r.review}
    }
    function pickers(r){
        const s=choice(r),c=card(r)
        return '<div class="ocLinks">'+(s.mode==='focus'?link('okr','回到今天'):b('focus:'+r.id,'带回今天','fill'))+
         (c?.options?b('choose:'+r.id,'换个方案','sub'):'')+
         (s.mode?b('unpick:'+r.id,'撤回选择'):b('later:'+r.id,'稍后再看'))+'</div>'
    }
    function todayPage(){
        const q=pending(),proj=projects(),count=q.length
        $('#heading').textContent=feedError?'收件读取异常':!feed.at?'正在读取收件':count?count+' 处变化待确认':'暂无新增结果待确认'
        $('#summary').textContent=fmt(today())
        const pickedHere=proj.filter(r=>choice(r).mode==='focus')
        const later=proj.filter(r=>choice(r).mode==='later')
        const ideas=proj.filter(r=>!choice(r).mode&&active(r)&&!r.planned&&r.state!=='已安排'&&card(r)?.suggestion&&!rowsFor(data,r.id).some(x=>x.krReview.mode==='apply'&&!card(r)?.options&&!config.clips?.[x.id])).reverse()
        const plan=r=>'<div class="ocPlan">'+b('project:'+r.id,'<b>'+esc(r.sub)+'</b>　'+esc(choice(r).act),'ocTitle')+b('unpick:'+r.id,'撤回')+'</div>'
        const summary=feedError?esc(feedError):feed.at?esc(uniq(feed.changes.map(sourceName)).join('、')||'本机')+' · '+feed.changes.length+' 条收件　'+esc(clock(feed))+' 更新':''
        const alerts=bundles().filter(g=>g.main.kind==='reminder'||g.main.kind==='accept'||g.main.kind==='schedule'&&!proposal(g.main,find(g.pid)))
        const more=alerts.length?'<div class="ocMore">'+link('changes','另有 '+alerts.length+' 组提醒、验收或安排需单独核对')+'</div>':''
        const latest=receipt&&find(receipt)
        return '<div class="ocWrap"><div class="between ocTop"><small>'+summary+'</small>'+b('reload','重新读取')+'</div>'+
        (latest?'<div class="ocNote between"><strong>已确认 · '+esc(latest.sub)+'</strong>'+link('project:'+latest.id,'查看项目')+'</div>':'')+
        queueHtml(q)+more+
        (pickedHere.length?'<section class="ocNote"><strong>我选的下一步</strong>'+pickedHere.map(plan).join('')+'</section>':'')+
        '<div class="between ocSection"><h2>'+(ideas.length?'还有 '+ideas.length+' 件事可决定':'项目')+'</h2>'+link('portfolio',proj.length+' 个项目')+'</div>'+
        ideas.map(r=>b('project:'+r.id,dot(r)+'<span><small>'+esc(r.sub)+'　'+(choice(r).metric?esc(choice(r).metric[0]):'')+'</small><b>'+esc(card(r).suggestion.q)+'</b></span>'+icon('chevron'),'ocIdea')).join('')+
        (later.length?'<details><summary>稍后再看 · '+later.length+'</summary>'+later.map(plan).join('')+'</details>':'')+
        '<div class="ocFooter between">'+link('changes','收件与分项核对')+link('home','今日安排和待办')+link('rev','待复盘')+'</div></div>'
    }
    function portfolio(){
        const rows=projects(),q=pending()
        $('#summary').textContent=areas().length+' 个领域 · '+rows.length+' 个项目 · '+list().length+' 项'
        return '<div class="ocWrap">'+areas().map(a=>'<section class="ocArea"><h3>'+btn('area',esc(a)+icon('chevron'),a,'text')+'</h3><div class="ocTags">'+rows.filter(r=>r.area===a).map(r=>{
            const n=q.filter(p=>projectOf(find(p.pid))===projectOf(r)).length
            const count=feed.changes.filter(e=>projectOf(find(routeEvent(e)))===projectOf(r)).length
            return b('project:'+r.id,esc(r.sub)+(n?'<small>'+n+' 待确认</small>':count?'<small>'+count+'</small>':''),n?'ocYes':'ocChip')
        }).join('')+'</div></section>').join('')+
        '<div class="ocFooter between"><small>数字为匹配收件数，变化单独标明。</small>'+link('okr','回到今天')+'</div></div>'
    }

    function projectPage(r){
        if(!r)return empty('项目已变动，请回到全部项目。')
        const c=card(r),items=groupItems(r),ids=new Set(items.map(i=>i.id))
        const events=feed.changes.filter(e=>ids.has(routeEvent(e)))
        const q=pending().filter(p=>ids.has(p.pid))
        const history=logs().filter(d=>ids.has(d.pid))
        const s=choice(r)
        $('#heading').textContent=r.sub
        $('#summary').textContent=r.area+' · '+(items.length>1?items.length+' 个事项':r.state)
        const switcher='<select id="ocSwitch" aria-label="切换项目"><option value="">切换项目</option>'+areas().map(a=>'<optgroup label="'+esc(a)+'">'+projects().filter(x=>x.area===a).map(x=>'<option value="'+x.id+'">'+esc(x.sub)+'</option>').join('')+'</optgroup>').join('')+'</select>'
        const back='<div class="between">'+link(prior,'返回'+names[prior])+switcher+'</div>'
        const results=Object.entries(c?.results||{}).map(([k,v])=>{
            const d=last(r,k),mode=c.metricOptions&&k==='KR2'
            const extras=history.filter(x=>x.krReview.k===k&&x.krReview.mode==='evidence')
            const name=mode&&s.metric?v.label+' · '+s.metric[0]:v.label
            const status=d?result(r,k):mode&&s.metric?'指标已选 · 待核':v.base
            return '<details class="ocResult" data-k="'+esc(k)+'"><summary><small>'+esc(k)+'</small><b>'+esc(name)+'</b><span class="'+(d?'ocVerified':'')+'">'+esc(status)+'</span>'+icon('down')+'</summary>'+
            '<p>'+(d?'已确认　'+esc(d.krReview.value):esc(v.note))+'</p><div class="ocLinks">'+
            (d?link('log:'+d.krReview.group,'核对依据与变更'):'')+
            extras.map(x=>link('log:'+x.krReview.group,'补充依据 · '+clock(x))).join('')+
            (mode?link('metric:'+r.id,s.metric?'调整衡量指标':'选择衡量指标'):'')+
            (events.length?link('receipts:'+r.id,'项目收件'):'')+'</div></details>'
        }).join('')
        const when=items.length===1&&r.date?'　'+r.date+(r.time?' '+r.time:''):''
        const actual=history.filter(x=>x.krReview.mode==='apply'&&x.krReview.k!=='date'&&last(r,x.krReview.k)?.krReview.group===x.krReview.group)
        const more=actual.map(d=>'<p class="ocVerified">'+esc(d.krReview.k+'　'+d.krReview.value)+'</p>').join('')
        const original=items.length>1?items.length+' 项原安排，完成情况以各事项为准。':r.fact
        const pendingRows=events.filter(e=>!data.decisions?.some(d=>d.id===e.id))
        const clips=pendingRows.map(e=>guide.clips?.find(x=>x.pid===r.id&&matchesClip(x,e))).filter(Boolean)
        const output=clips.find(x=>x.topic==='result'),risk=clips.find(x=>x.topic==='risk')
        const recent=pendingRows.find(e=>e.kind==='update'&&!proposal(e,r))
        const newest=(output||recent)&&!more?'<p><small class="ocCaption">收件摘要 · 待核对</small>'+esc(output?.summary||recent?.text)+'</p>':''
        const block=uniq(items.map(x=>x.block).filter(Boolean)).join(' · ')
        const gap=risk?'<p>'+esc(risk.summary)+'</p><small>来自收件，待核对</small>':''
        const groupid=bundles().find(g=>g.pid===r.id)
        const doc=items.map(x=>btn('open',esc((items.length===1?'查看事项':(x.date?dateLabel(x.date)+'　':'')+x.title))+icon('chevron'),x.id,'text')).join('')
        const next=(s.mode==='focus'?'已选下一步':s.mode==='later'?'稍后再看':r.state==='已安排'?'原有安排':!active(r)?'下次复盘':'建议下一步')
        return '<div class="ocWrap">'+back+
            '<div class="ocMission"><small>'+(r.longGoal?'长期目标':c?'目标建议':'目标')+'</small><h2>'+esc(r.longGoal||c?.objective||r.goal)+'</h2></div>'+
            (q.length?'<div class="ocPending"><small>下方结果仍为原值，确认后才更新</small>'+q.map(line).join('')+'</div>':'')+
            (results?'<div class="between ocSection"><h3>关键结果</h3><small>按现有记录提炼 · 绿色为本人确认</small></div>'+results:'<p class="dim">项目尚无关键结果定义。原事项和收件仍可使用。</p>')+
            (c?.metricOptions?'<div class="ocLinks">'+link('metric:'+r.id,s.metric?'调整衡量指标':'选择衡量指标')+'</div>':'')+
            '<div class="ocFact"><h3>进展</h3><div>'+more+newest+(more||newest?'<small class="ocCaption">原台账　'+esc(original)+'</small>':'<p>'+esc(original)+'</p>')+'<small>'+esc(when)+'</small><div class="ocLinks">'+
            (events.length?link('receipts:'+r.id,events.length+' 条收件'):'')+
            (history.length?link('records:'+r.id,'处理记录 · '+history.length):'')+
            (groupid?btn('inspect','分项核对',groupid.id,'text'):'')+'</div></div></div>'+
            '<div class="ocFact"><h3>卡点</h3><div>'+gap+(risk&&block?'<small class="ocCaption">原台账　'+esc(block)+'</small>':esc(block||(risk?'':'未记录未解决的卡点')))+'</div></div>'+
            '<div class="ocNote"><strong>'+next+'</strong><p>'+esc((!active(r)?r.review||r.act:s.act)||'暂无安排')+'</p>'+
            (active(r)&&s.check?'<small>复盘　'+esc(s.check)+'</small>':'')+(active(r)?pickers(r):btn('review','复盘',r.id,'text'))+'</div>'+
            '<div class="ocLinks ocFooter">'+doc+agentEntry(r)+'</div></div>'
    }
    function logs(){
        const seen=new Set()
        return [...(data.decisions||[])].reverse().filter(d=>{
            if(!d.krReview||seen.has(d.krReview.group))return false
            seen.add(d.krReview.group);return true
        })
    }
    const historyRows=g=>(data.decisions||[]).filter(d=>d.krReview?.group===g)
    const modeName=v=>({apply:'已确认',keep:'保留原状',evidence:'仅附依据'})[v.mode]
    function logRow(d){
        const v=d.krReview,r=find(d.pid)
        return '<div class="ocLine">'+b('log:'+v.group,'<span><b>'+esc(r?.sub||'原项目')+' · '+esc(v.k==='date'?'改期':v.k)+'</b>　<small>'+modeName(v)+'</small></span>'+
          (v.mode==='apply'?diff(v):'<span>'+esc(v.value)+'</span>'),'ocReview')+
          (r?link('project:'+r.id,'查看项目'):'')+'</div>'
    }
    function historyPage(){
        const rows=logs()
        return '<div class="ocWrap"><div class="between">'+link('okr','返回今天')+link('recent','全部历史')+'</div><p class="dim">点开记录可核对原文或撤回。其他分项确认保留在原事项里。</p>'+
          (rows.map(logRow).join('')||empty('还没有处理过关键结果变化。'))+'</div>'
    }
    function trace(){
        const {all,status}=ledger()
        const items=feed.changes.map(e=>{
            const d=data.decisions?.find(x=>x.id===e.id),p=all.find(p=>p.rows.some(z=>z.id===e.id))
            const pid=d?.pid||routeEvent(e),r=find(pid),k=d?.krReview?.k||p?.k
            const cmd=p?'see:'+p.id:d?.krReview?'log:'+d.krReview.group:'source:'+e.id
            return b(cmd,'<small>'+esc(sourceName(e))+'<br>'+esc(clock(e))+'</small><span><b>'+esc(r?.sub||e.hint||'待归属')+(k?' · '+esc(k==='date'?'安排':k):'')+'</b><span>'+esc(e.text)+'</span></span><small>'+esc(status.get(e.id))+'</small>'+icon('chevron'),'ocTrace')
        })
        return '<div class="ocWrap"><div class="between">'+link('okr','返回今天')+link('changes','原始分项核对')+'</div>'+
         '<div class="ocNote"><strong>按关键结果核对</strong><p>会话模型提交项目、结果编号与依据。本机合并相同结果，只将差异送到今天。没有结果编号的收件留在项目动态，归属不明时单列。</p></div>'+
         sourceStatus()+items.join('')+'</div>'
    }
    function page(v){
        return v==='okr'?todayPage():v==='portfolio'?portfolio():v==='outcome'?projectPage(find(selected)):v==='flow'?trace():historyPage()
    }
    function refresh(){
        const details=new Set([...document.querySelectorAll('.ocResult[open]')].map(e=>e.dataset.k))
        render()
        for(const el of document.querySelectorAll('.ocResult'))if(details.has(el.dataset.k))el.open=true
    }
    function selectOption(r,isMetric){
        const c=card(r),options=isMetric?c?.metricOptions:c?.options
        if(!options)return
        const fieldName=isMetric?'metric':'choice'
        const index=picked[r.id]?.[fieldName]??(isMetric?-1:0)
        const rows=options.map((o,i)=>'<label class="ocOption"><input type="radio" name="pick" value="'+i+'" '+(index===i?'checked':'')+' required><span><b>'+esc(o[0])+'</b><p>'+esc(o[1])+'</p><small>'+esc(o[2])+'</small></span></label>').join('')
        pop(isMetric?'选择观察指标':'下一步先做什么',rows+'<p class="dim">仅作为这台设备上的个人选择。不会执行任务、改变验收状态或覆盖原有安排。</p>',
            savebtn(isMetric?'选这个指标':'带回今天')+(isMetric?b('clearMetric:'+r.id,'暂不设置'):'')+btn('close','取消','','text'),o=>{
                const n=Number(o.pick)
                if(!options[n])return
                picked[r.id]={...picked[r.id],[fieldName]:n,mode:isMetric?picked[r.id]?.mode||'':'focus'}
                pane.close();remember();if(!isMetric)go('okr')
            })
    }
    function showChange(p){
        const clash=pending().filter(x=>x.pid===p.pid&&x.k===p.k&&x.id!==p.id)
        const info=p.k==='date'?'只修改安排日期。时间、项目状态和关键结果保持不变。':'只更新这条关键结果并保留来源。下一步、项目状态与卡点均保持原样。'
        const content='<div class="ocWrap"><h2>'+esc(p.label)+'</h2>'+diff(p)+'<p class="dim">'+info+'</p>'+
          (clash.length?'<div class="ocWarning">同一项有不同提议。请核对时间和来源，未采用的提议可单独保留原状。'+clash.map(x=>link('see:'+x.id,x.value)).join('')+'</div>':p.earlier?'<div class="ocWarning">这条提议与之前确认的结果有分歧。确认会替换当前值，也可以保留原状。</div>':'')+
          '<div class="between"><h3>'+sourceList(p.rows)+'</h3>'+link('project:'+p.pid,'查看项目')+'</div>'+
          p.rows.map(viewQuote).join('')+'</div>'
        pop(label(p).replace(/&amp;/g,'&'),content,
            b('accept:'+p.id,'确认这处变化','fill')+b('keep:'+p.id,'保留原状','sub')+(p.k!=='date'?b('move:'+p.id,'调整归属'):'')+btn('close','取消','','text'))
    }
    function viewLog(d){
        const v=d.krReview,items=historyRows(v.group).map(z=>rowById(z.id)).filter(Boolean)
        pop('处理记录 · '+modeName(v),'<div class="ocWrap"><h2>'+esc(v.label)+'</h2>'+
            (v.mode==='apply'?diff(v):'<p>关键结果和项目状态没有改动。</p>')+items.map(viewQuote).join('')+'</div>',
            link('project:'+d.pid,'查看项目')+b('reverse:'+v.group,'撤回这次处理','sub')+btn('close','关闭','','text'))
    }
    function showOriginal(e){
        const pid=routeEvent(e),g=bundles().find(g=>g.events.some(z=>z.id===e.id))
        pop('收件依据',viewQuote(e),(g?btn('inspect','分项核对',g.id,'fill'):'')+
            (g&&!requiresSeparate(e)?b('move:'+e.id,'附到关键结果'):'')+(pid?link('project:'+pid,'查看项目'):'')+btn('close','关闭','','text'))
    }
    function attach(rows){
        const options=projects().filter(card).map(r=>'<optgroup label="'+esc(r.sub)+'">'+Object.entries(card(r).results).map(([k,v])=>'<option value="'+r.id+':'+k+'">'+k+'　'+esc(v.label)+'</option>').join('')+'</optgroup>').join('')
        const text='<label>项目和关键结果<select name="target" required><option value="">请选择</option>'+options+'</select></label><p class="dim">只附上这些原始收件，保留目标位置的数值和判断。不会把原提议的数值带到另一个项目。</p>'+rows.map(viewQuote).join('')
        pop('调整归属',text,savebtn('仅附依据')+btn('close','取消','','text'),o=>{
            const [pid,k]=o.target.split(':'),r=find(pid),v=card(r)?.results[k]
            if(!v)return
            const ref=rows[0].id
            apply([{pid,k,rows,ref,label:v.label,was:result(r,k),value:rows[0].text.slice(0,120)}],'evidence')
        })
    }

    async function apply(groups,mode){
        if(!groups.length)return
        if(!storage)return alert('浏览器无法保存，未处理收件。请先检查本机存储。')
        if(pendingPacket?.changes.some(e=>!rowById(e.id)&&groups.some(g=>routeEvent(e)===g.pid||g.rows.some(x=>x.thread===e.thread)))){
            return alert('核对期间收到相关进展。请先关闭窗口，查看最新差异。')
        }
        const next=structuredClone(data),at=new Date().toISOString()
        next.decisions??=[]
        for(const p of groups){
            const r=next.items.find(t=>t.id===p.pid)
            if(!r||p.rows.some(e=>!rowById(e.id)||next.decisions.some(x=>x.id===e.id)))return toast('收件已变化，请重新核对')
            const group=uid(),tag=p.k==='date'?'改期':p.k
            if(mode==='apply'){
                if(p.k==='date'){
                    if(r.date!==p.was||p.value<today())return toast('原安排已变化，请重新核对')
                    r.date=p.value
                }else if(result(r,p.k,next)!==p.was)return toast('结果已更新，请重新核对')
            }
            const label=mode==='apply'?tag+'　'+(p.was||'未安排')+' → '+p.value:mode==='keep'?'未采纳提议，保留原状':'仅附依据，保留原状'
            if(mode!=='keep')logEvent(r,p.k==='date'?'调整安排':'关键结果',label,p.rows.length+' 条收件',p.label)
            for(const e of p.rows){
                const ref=mode==='evidence'?e.id:proposal(e,r)?.ref||p.ref
                const rivals=mode==='apply'&&p.rivals?.length?p.rivals:[]
                next.decisions.push({id:e.id,at,pid:r.id,skip:false,krReview:{mode,group,k:p.k,ref,value:p.value,was:p.was,label:p.label,rivals}})
            }
        }
        const old=receipt
        receipt=mode==='apply'?groups.at(-1).pid:''
        if(!await commit(next,mode==='apply'?'已确认 '+groups.length+' 处变化':mode==='keep'?'已保留原状':'已附到关键结果'))receipt=old
    }
    function reverse(d){
        const v=d.krReview,next=structuredClone(data),r=next.items.find(x=>x.id===d.pid)
        if(!r||!storage)return toast('无法保存撤回，请检查项目与本机存储。')
        if(v.mode==='apply'&&v.k==='date'){
            if(r.date!==v.value||!v.was&&r.time||alarmRules(r).length||effective(next,r.id,'date')?.krReview.group!==v.group)return alert('这项安排已有其他变化，请到原事项核对。')
            r.date=v.was
        }
        next.decisions=next.decisions.filter(x=>x.krReview?.group!==v.group)
        if(v.mode!=='keep')logEvent(r,'撤回核对',v.label,'保留原收件','仅撤回这组处理，保留后续记录。')
        receipt=''
        commit(next,'已撤回这组处理，重新比对当前结果')
    }
    function act(command){
        const [a,id]=command.split(':'),r=find(id),e=rowById(id)
        if(['okr','portfolio','checked','flow','changes','home','rev'].includes(a)){pane.close();return go(a)}
        if(a==='reload')return readFeed()
        if(a==='project'&&r){
            if(view!=='outcome')prior=['okr','portfolio','checked','flow','changes','home','rev'].includes(view)?view:'okr'
            selected=root(r).id;pane.close();return go('outcome')
        }
        if(a==='receipts'&&r){
            const rows=feed.changes.filter(e=>projectOf(find(routeEvent(e)))===projectOf(r))
            return pop(r.sub+' · 原始收件',rows.map(e=>'<div>'+viewQuote(e)+link('source:'+e.id,'核对归属')+'</div>').join(''),btn('close','关闭','','text'))
        }
        if(a==='source'&&e)return showOriginal(e)
        if(a==='records'&&r)return pop('处理记录',logs().filter(d=>projectOf(find(d.pid))===projectOf(r)).map(logRow).join(''),btn('close','关闭','','text'))
        if(a==='log'||a==='reverse'){
            const d=logs().find(d=>d.krReview.group===id)
            if(d)return a==='log'?viewLog(d):reverse(d)
            return
        }
        if(a==='choose'||a==='metric')return selectOption(r,a==='metric')
        if(['focus','later','unpick','clearMetric'].includes(a)&&r){
            const sel=picked[id]??={mode:'',metric:-1}
            if(a==='clearMetric')sel.metric=-1
            else sel.mode=a==='unpick'?'':a
            pane.close();remember();if(a==='focus'||a==='later')go('okr')
            return
        }
        const q=pending()
        if(a==='all')return apply(q.filter(x=>!x.conflict),'apply')
        const p=q.find(x=>x.id===id)
        if(a==='move'&&e)return attach(p?.rows||[e])
        if(!p)return toast('收件已更新，请重新核对')
        if(a==='see'||p.conflict&&a==='yes')return showChange(p)
        if(['yes','accept','keep'].includes(a))return apply([p],a==='keep'?'keep':'apply')
    }
    document.addEventListener('change',e=>{
        if(enabled&&e.target.id==='ocSwitch'&&find(e.target.value))act('project:'+e.target.value)
    })
    return {enabled,views,init,projects,proposal,pending,outline,inboxHeader,page,act,refresh,shared}
})()
