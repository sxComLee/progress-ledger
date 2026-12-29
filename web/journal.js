// 兼容首版三列历史。新增列依次为原话、出处、记录时间、引用的事项 ID。
function logEvent(r,kind,raw,source,delta,from=''){
    r.history.push([today(),kind,delta,raw,source,new Date().toISOString(),from])
}
const entries=r=>r.history.filter(h=>h.length>=6)
const latest=r=>entries(r).at(-1)
const matchedEvent=r=>query&&entries(r).reverse().find(h=>h.slice(2,5).join(' ').toLowerCase().includes(query.toLowerCase()))
const recentFact=r=>entries(r).filter(h=>['收到反馈','本人验收','补充记录','工具报告','进展变更','范围决定','待核实'].includes(h[1])).at(-1)
const pair=(label,text)=>text?'<dt>'+esc(label)+'</dt><dd>'+esc(text)+'</dd>':''
function evidence(r){
    return '<dt>原记录</dt><dd>'+esc(r.fact||'暂无')+'<div><small>'+esc(r.src)+'</small>'+anchor(r)+'</div></dd>'
}
function recentList(limit){
    const rows=list().flatMap(r=>entries(r).map(h=>({r,h}))).sort((a,b)=>b.h[5].localeCompare(a.h[5]))
    if(!rows.length)return ''
    if(limit){
        const {r,h}=rows[0]
        return '<div class="lastline"><small>'+esc(h[0]===today()?'最近':dateLabel(h[0]))+'</small>'+btn('open',esc(r.sub+' · '+h[3]),r.id,'lastlink')+
            (undo&&r.id===lastTouch&&r.history.at(-1)===h?btn('undo','撤销','','text'):'')+
            (!adm(r)&&h[1]!=='调整安排'?btn('review','复盘',r.id,'text'):'')+'</div>'
    }
    return '<div class="group">'+rows.map(({r,h})=>btn('record',
        '<span><strong>'+esc(r.sub)+'</strong><small>'+esc(h[1])+'</small></span>'+
        '<span class="bodytext"><span>'+esc(h[3])+'</span><small>'+esc(h[4]+' · '+(revisedLog(r,h).text||h[2]))+'</small></span><small>'+esc(dateLabel(h[0]))+'</small>',r.id+':'+r.history.indexOf(h),'logrow')).join('')+'</div>'
}
function logItem(h,r){
    const revision=revisedLog(r,h)
    const from=h[6]&&find(h[6])
    const split=h[2].indexOf('\n\n')
    const description=split>0&&h[4]?.startsWith('合并 ')?'<p>'+esc(h[2].slice(0,split))+'</p><details><summary>原始摘录</summary><p>'+esc(h[2].slice(split+2))+'</p></details>':'<p>'+esc(h[2])+'</p>'
    return '<div class="record"><small>'+esc([h[0],h[1],h[4]].filter(Boolean).join(' · '))+'</small>'+
        (h[3]?'<p class="original">'+esc(h[3])+'</p>':'') +(revision.text?'<p>更正后　'+esc(revision.text)+'</p><details><summary>原记录</summary>'+description+'</details>':description)+logControls(r,h)+
        (from?btn('open','查看来源 · '+esc(from.sub),from.id,'text'):'')+'</div>'
}
function detail(id,scroll=0,position=-1){
    const r=find(id),current=position===-2?latest(r):r.history[position]||matchedEvent(r)||latest(r),prev=r.history.filter(h=>h!==current).reverse()
    const older=current&&current!==latest(r)
    const header='<div class="between">'+badge(r.state)+'<small>'+esc([r.owner,r.date,r.time].filter(Boolean).join('　'))+'</small></div><h2>'+esc(r.title)+'</h2>'
    const latestBox=(lastTouch===id&&undo?'<div class="between receipt"><small>'+(storage?'本次修改已保存在本机':'临时保存，请导出备份')+'</small>'+btn('undo',icon('undo')+'撤销本次',id,'text')+'</div>':'')+(current?(older?'<div class="between"><small>正在查看以前的记录</small>'+btn('latest','回到最新记录',id,'text')+'</div>':'')+logItem(current,r):'')
    const main='<dl class="info">'+pair('长期目标',r.longGoal)+pair('阶段目标',r.goal)+pair(done(r)?'后续':hold(r)?'重启条件':'下一步',r.act+(nextSource(r)?'　（'+nextSource(r)+'）':''))+pair(hold(r)?'暂停原因':'卡点',r.block)+
        evidence(r).replace('原记录',current?'原记录':'进展')+pair('核对要点',r.checkpoint)+'</dl>'
    const checks=r.steps.length?'<details><summary>核验步骤 <small>'+stepCount(r)+' / '+r.steps.length+' 步</small></summary>'+
        r.steps.map((t,i)=>'<label class="tick"><input type="checkbox" data-step="'+i+'" data-for="'+id+'" '+(t.done?'checked':'')+'>'+esc(t.label)+'</label>').join('')+'</details>':''
    const questions=r.review||r.notes.length?'<details><summary>复盘与经验 <small>'+esc(r.notes.some(n=>!n.keep)?'有草稿':r.reviewReady?'待复盘':adm(r)?'已入库':'待复盘')+'</small></summary><p>'+esc(r.review)+'</p>'+
        r.notes.map((n,i)=>'<div class="note"><small>'+esc(n.when)+' · '+(n.keep?'已确认':'草稿')+'</small><p>'+esc(n.rule)+'</p>'+btn('note','查看或修改',id+':'+i,'text')+(n.keep?btn('targets','用到另一件事',id+':'+i):'')+'</div>').join('')+'</details>':''
    const logs=prev.length?'<details><summary>其他记录 <small>'+prev.length+' 条</small></summary>'+prev.map(h=>logItem(h,r)).join('')+'</details>':''
    pop(r.area+' / '+r.sub,header+latestBox+main+alarmDetails(r)+agentEntry(r)+savedSections(r)+projectHistory(r)+related(r)+checks+questions+logs+
        (r.apple?'<details><summary>原计划快照</summary><small>'+esc(r.apple)+'</small></details>':''),
        btn('quick',icon('pen')+'记一句',id,'fill')+btn('review',r.notes.some(n=>!n.keep)?'复核草稿':'写复盘',id)+btn('edit','编辑',id,'')+btn('dupe','复制',id,'push'))
    pane.scrollTop=scroll
}
