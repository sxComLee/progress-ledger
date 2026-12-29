// 匹配仅用于排列候选。是否改变事实由选定事项后的独立判断决定。
const norm=s=>s.toLowerCase().replace(/[\s，。！？、：:|｜“”「」【】《》,!.?；;—\-]/g,'')
const stripEnd=s=>s.trim().replace(/[。！!，,\s]+$/,'')
function contentOf(r,raw){
    let s=raw.trim()
    for(const n of [r.title,r.sub].sort((a,b)=>b.length-a.length)){
        for(const prefix of [n,'【'+n+'】','「'+n+'」']){
            if(s.startsWith(prefix)&&s.length>prefix.length)
                return stripEnd(s.slice(prefix.length).replace(/^[\s，,:：|｜—\-]+/,''))
        }
    }
    const parts=s.match(/^([^\s，,:：|｜—]{2,12})[，,:：|｜—\s]+(.+)$/)
    if(parts&&!/不|没|未|说|反馈|觉得|表示/.test(parts[1])&&[r.sub,r.title].some(k=>k.includes(parts[1])))return stripEnd(parts[2])
    return stripEnd(s)
}
function classify(r,raw){
    const s=contentOf(r,raw)
    const schedule=s.match(/^(?:改到|改为|挪到|安排在|计划|定在|就)?(今天|明天|后天)(?:进行|继续|做|再做|处理|安排|验证|联调|开始|再看|再试|见面)?$/)
    if(schedule&&!(s==='今天'))return {kind:'调整安排',date:shift(today(),['今天','明天','后天'].indexOf(schedule[1]))}
    if(/^(?:我|本人|我确认|本人确认|本轮|确认|我已|已经|已)?(?:符合预期|验收通过|已验收|完成了?|做完了?|办完了?|干完了?|搞完了?)$/.test(s))return {kind:'本人验收'}
    if(/^(?:我|决定|先|这件事)?(?:暂停|先放一放|先不推|不推进|暂缓|不转了|先搁置)(?:了)?$/.test(s))return {kind:'暂停事项'}
    if(/她说|他说|对方|同事|朋友|反馈|转述|好评|很好|不错|满意|说符合|评价/.test(s))return {kind:'收到反馈'}
    return {kind:'补充记录'}
}
function match(r,raw){
    const s=norm(raw),project=norm(r.sub),name=norm(r.title)
    let score=0,reason='仅供选择'
    const take=(n,label)=>{if(n>score){score=n;reason=label}}
    if(project&&s.includes(project))take(120+project.length,'提到了项目名')
    if(name&&s.includes(name))take(135+name.length,'提到了事项名')
    const evidence=norm(r.fact+' '+r.goal+' '+r.checkpoint+' '+r.steps.map(t=>t.label).join(' '))
    if(s.length>1&&evidence.includes(s))take(84,'原记录有相同表述')
    if(s.length>1&&r.history.some(x=>x[3]&&norm(x[3])===s))take(86,'记过这句话')
    if(/很好|好评|不错|满意/.test(raw)){
        if(/很好|好评|不错|满意/.test(r.fact))take(76,'已记过好评')
        if(pending(r))take(29,'正在等反馈')
    }
    if(/符合预期|验收通过|完成/.test(raw)){
        if(/本人验收|本人确认|符合预期/.test(evidence))take(60,'含验收依据或步骤')
        if(r.state==='待确认')take(25,'需要确认')
    }
    const tomorrow=/明天|后天|今天/.exec(raw)
    if(tomorrow&&active(r)){
        let day=shift(today(),['今天','明天','后天'].indexOf(tomorrow[0]))
        if(r.date===day)take(48,'已排在'+tomorrow[0])
        else if(r.state==='已安排'&&r.date)take(12,'有计划日期')
    }
    // 没有项目名时，只用连续字词作线索，不将它们当作确认。
    let text=norm(raw.replace(/明天|今天|后天|进行|反馈|很好|符合预期|她说|他说|完成|安排/g,'')).slice(0,120)
    for(let len=Math.min(6,text.length);len>=2;len--){
        for(let i=0;i<=text.length-len;i++){
            const w=text.slice(i,i+len)
            if(project.includes(w)||name.includes(w))take(54+len*5,'标题含“'+w+'”')
            else if(evidence.includes(w))take(30+len*5,'记录含“'+w+'”')
        }
    }
    return {r,reason,score:score-(r.planned&&score<55?60:0)}
}
const pickRow=({r,reason},action='pick',id=r.id)=>btn(action,
    '<span><strong>'+esc(r.sub)+'</strong><small>'+esc(reason)+'</small></span>'+
    '<span class="bodytext"><span>'+esc(r.title)+'</span><small>'+esc([r.state,r.date,r.fact||r.goal].filter(Boolean).join(' · '))+'</small></span>'+icon('chevron'),id,'pick')
let showAll=false
function initCapture(){
    $('#composer').innerHTML='<div class="write">'+icon('pen')+'<input id="phrase" type="text" autocomplete="off" aria-label="记一句进展" placeholder="记一句进展，或粘贴反馈…" maxlength="3000"><button type="button" data-a="erase" aria-label="清空原句" hidden>'+icon('close')+'</button></div>'+
    '<div class="picks" hidden><div class="between"><small id="prompt"></small><input id="narrow" type="search" autocomplete="off" aria-label="筛选原项目" placeholder="按项目名或关键词筛选"></div><div class="picksList"></div><div id="morePicks"></div></div>'
    $('#phrase').oninput=()=>{$('#narrow').value='';showAll=false;paintPicks()}
    $('#narrow').oninput=()=>{showAll=false;paintPicks()}
    for(const el of [$('#phrase'),$('#narrow')])el.onkeydown=e=>{
        if(e.isComposing)return
        if(e.key==='Escape'){capture('');return}
        if(e.key==='Enter'){
            e.preventDefault()
            const picks=document.querySelectorAll('.picksList .pick')
            if(picks.length===1)picks[0].click()
            else if(picks.length)picks[0].focus()
        }
    }
}
function syncFocus(){
    $('#content').hidden=!$('#composer').hidden&&!!$('#phrase').value.trim()
}
function paintPicks(){
    const raw=$('#phrase').value.trim(),filter=$('#narrow').value.trim().toLowerCase()
    $('.picks').hidden=!raw;$('#composer [data-a=erase]').hidden=!raw
    syncFocus()
    if(!raw)return
    const hits=list().filter(r=>!filter||searchable(r).includes(filter)).map(r=>match(r,raw)).sort((a,b)=>b.score-a.score)
    const hinted=hits.filter(x=>x.score>0)
    const candidates=showAll||filter||!hinted.length?hits:hinted
    const shown=showAll?candidates:candidates.slice(0,3)
    $('#prompt').textContent=filter?'请选择要更新的事项':hits[0]?.score>=110?'核对原事项后再保存':'无法仅凭这句话确定项目，请选择'
    $('.picksList').innerHTML=shown.map(x=>pickRow(x)).join('')||empty('没有找到，可以换个关键词。')
    $('#morePicks').innerHTML=hits.length>shown.length?btn('morePicks','查看全部 '+hits.length+' 项','','text'):''
}
function capture(s){
    go('home');$('#phrase').value=s;$('#phrase').dispatchEvent(new Event('input'));$('#phrase').focus()
}
function quick(id,raw=''){
    const r=find(id)
    pop('记一句 / '+r.sub,'<h2>'+esc(r.title)+'</h2><p class="dim">'+esc(r.fact||r.goal)+'</p>'+field('raw','进展、反馈或安排',raw,'area',true),savebtn('核对变化')+btn('open','返回',id,''),o=>{
        if(o.raw.trim())preview(id,o.raw.trim(),false)
    })
    pane.querySelector('[name=raw]').focus()
}
function textDiff(label,before,after){
    return before===after?'':label+'　'+(before||'未设')+' → '+(after||'未设')
}
const detailsField=(k,caption,content,kind='text')=>'<details class="optional"><summary>'+caption+'</summary>'+field(k,'',content,kind).replace(' name=', ' aria-label="'+caption+'" name=')+'</details>'
function preview(id,raw,home){
    const r=find(id),v=classify(r,raw),plan=v.kind==='调整安排',confirming=v.kind==='本人验收',praise=v.kind==='收到反馈',pause=v.kind==='暂停事项'
    const blocked=(plan||pause||confirming)&&(hold(r)||done(r))&&!(confirming&&done(r))
    const hasBlock=confirming&&!done(r)&&!!r.block
    const last=recentFact(r)
    const previous=last&&r.fact!==last[3]?pair('上次记录',last[3]+'（'+last[0]+' · '+last[4]+'）'):''
    const body='<div class="between"><span>'+esc(r.area)+' / '+esc(r.sub)+'</span>'+badge(r.state)+'</div><h2>'+esc(r.title)+'</h2>'+
        '<blockquote class="quote">'+esc(raw)+btn('backquick',home?'换项目或改原句':'重写原句',id,'text')+'</blockquote>'+
        '<div id="decision" class="delta" aria-live="polite"></div>'+
        (plan&&!blocked?'<div class="two">'+field('date','改到',v.date,'date',true)+field('time','时间',r.time,'time')+'</div>':'')+
        (hasBlock?'<label class="tick"><input name="cleared" type="checkbox">我确认下方卡点已解除</label>':'')+
        '<dl class="info">'+(confirming?pair('目标',r.goal):'')+evidence(r)+previous+(!plan?pair('卡点',r.block):'')+
        (confirming&&r.steps.some(t=>!t.done)?pair('未核验',r.steps.filter(t=>!t.done).map(t=>t.label).join('、')):'')+'</dl>'+
        '<details><summary>查看项目详情<small>'+esc(r.owner)+(r.steps.length?' · '+stepCount(r)+' / '+r.steps.length+' 步':'')+'</small></summary>'+
        '<dl class="info">'+(!confirming?pair('目标',r.goal):'')+(plan?pair('卡点',r.block):'')+pair('下一步',r.act)+(!confirming?pair('未核验',r.steps.filter(t=>!t.done).map(t=>t.label).join('、')):'')+'</dl></details>'+
        (!plan&&!confirming&&!pause&&!done(r)&&!hold(r)?detailsField('act','调整下一步',r.act,'area'):'')+
        (!plan&&!praise&&!pause&&!confirming?'<label class="tick"><input type="checkbox" name="summary">同时把原句设为最新进展</label>':'')+
        (!blocked?detailsField('source','注明出处（可选）',''):'')
    pop('核对变化',body,'<button class="fill" type="submit" value="apply"></button><button class="sub" type="submit" value="log" hidden>只存原话</button>'+btn('open','查看事项',id,''),(_,action)=>save(action))
    const form=pane.querySelector('form'),ok=form.querySelector('[value=apply]'),only=form.querySelector('[value=log]')
    form.querySelector('[data-a=backquick]').onclick=()=>{if(home){pane.close();$('#phrase').focus()}else quick(id,raw)}
    if(form.elements.source){
        form.elements.source.placeholder='例如同事消息、原线程标题或链接'
        form.elements.source.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();form.elements.source.blur()}}
    }
    function proposal(logOnly=false){
        const f=Object.fromEntries(new FormData(form)),patch={},delta=[]
        let kind=v.kind,what='',why='',label='',stop=false
        const put=(k,t,val)=>{
            if(r[k]===val)return
            patch[k]=val;delta.push(textDiff(t,r[k],val))
        }
        if(blocked){
            what='当前'+r.state+'，保留原状';why='如要重新启动，请先在事项里编辑状态。';stop=true
        }else if(logOnly){
            kind='补充记录';label='只存原话';why='未确认验收或状态变化。'
        }else if(plan){
            what='只改日程';label='保存安排'
            put('date','日期',f.date);put('time','时间',f.time)
            why='保留进展、负责人和核验步骤。'+(r.state==='等反馈'?'仍在等反馈，日期仅在本簿日程中显示。':'')
            if(!delta.length){what='已经安排在 '+r.date+' '+r.time;why='无需重复保存。';stop=true}
        }else if(confirming){
            what=done(r)?'已完成，仅补记本人验收':'按本人验收完成本轮'
            label=done(r)?'补记本人验收':'我已验收，确认完成'
            why='仅当这是你对整个目标的判断时确认。不会代勾任何步骤。'
            if(!done(r)){
                put('state','状态','已完成')
                if(hasBlock&&!f.cleared){stop=true;why='尚有卡点。请核实是否已解除，或只保留这句原话。'}
                if(f.cleared)put('block','卡点','')
                put('act','下一步','本轮验收完成。')
            }
        }else if(pause){
            what='暂停此事项';label='确认暂停';why='保留日期与进展，从日程中隐藏。'
            put('state','状态','已暂停');put('block','暂停原因',raw)
        }else{
            what=praise?'只记反馈':'只记原话'
            why=praise?'保留原话，不勾选核验步骤。':'保留状态和进度。'
            if(praise&&/好评|很好/.test(raw)&&/好评|很好/.test(r.fact))why='已有好评记录。同一条可以跳过。'
            if(praise&&/独立/.test(r.block)&&/很好|好评/.test(raw))why=(/好评|很好/.test(r.fact)?'已记过好评。':'')+'独立使用和复用仍待核实。'
            label=praise?'记下反馈':'保存记录'
            if(f.summary){what='更新进展摘要';put('fact','进展',raw);put('src','依据',f.source.trim()||'手动记录 · '+today())}
            if('act' in f&&f.act.trim()!==r.act){put('act','下一步',f.act.trim());what=praise?'记反馈并调整下一步':'保存记录和修改'}
        }
        const src=f.source?.trim()||({本人验收:'本人确认',收到反馈:'手动转记',调整安排:'本人安排'}[kind]||'手动记录')
        if(!stop&&!delta.length&&r.history.some(h=>h[0]===today()&&h[1]===kind&&h[3]===raw&&h[4]===src)){
            what='这句今天已经记过';why='没有其他变化，无需重复保存。';stop=true
        }
        return {what,why,kind,label,stop,src,patch,delta:delta.join('\n')}
    }
    function refresh(){
        const a=proposal()
        $('#decision').innerHTML='<strong>'+esc(a.what)+'</strong>'+(a.delta?'<p>'+esc(a.delta)+'</p>':'')+'<p>'+esc(a.why)+'</p>'
        ok.textContent=a.label;ok.disabled=a.stop;ok.hidden=a.stop&&(!hasBlock||form.elements.cleared?.checked)
        only.hidden=blocked||!(confirming||pause)||proposal(true).stop
    }
    async function save(action){
        const a=proposal(action==='log')
        if(a.stop)return
        if(await change(id,t=>{
            Object.assign(t,a.patch)
            logEvent(t,a.kind,raw,a.src,a.delta||'只补充记录，事项内容未变。')
            if(t.block!==r.block)recordBlockChange(t,r.block,[])
        },'已保存')){
            if(home){$('#phrase').value='';paintPicks();render();$('#phrase').focus()}
            else detail(id)
        }
    }
    form.oninput=refresh;refresh()
}
