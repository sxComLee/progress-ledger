function reviews(l){
    if(view==='lib'){
        return l.flatMap(r=>r.notes.map((n,i)=>n.keep?experience(r,n,i):'')).join('')||empty('复盘确认后，经验会保存在这里。')
    }
    const cards=l.map(r=>'<section class="entry"><small>'+esc(r.area+' / '+r.sub)+'</small><h3>'+esc(r.review)+'</h3>'+
        '<p>'+esc(recentFact(r)?.[3]||r.fact)+'</p><div class="between">'+btn('open','查看原事项',r.id,'text')+btn('review',r.notes.some(n=>!n.keep)?'复核草稿':'开始复盘',r.id)+'</div></section>').join('')
    const rest=list().filter(later)
    return (cards||empty('没有待复盘的问题。'))+(rest.length?'<details class="atlas"><summary>等结果再复盘 <small>'+rest.length+' 项</small></summary>'+
        rest.map(r=>'<div class="entry">'+btn('open',esc(r.sub),r.id,'text')+'　'+esc(r.review)+'</div>').join('')+'</details>':'')
}
function experience(r,n,i){
    const key=r.id+':'+i
    const applied=list().filter(t=>entries(t).some(h=>h[1]==='采用经验'&&h[6]===r.id&&h[3]===n.rule))
    return '<section class="entry book"><small>'+esc(n.when+' · '+r.area+' / '+r.sub)+'</small><h3>'+esc(n.rule)+'</h3>'+
        '<p>适用时机　'+esc(n.scope)+'</p><details><summary>查看依据与验证方法</summary><dl class="info">'+pair('依据',n.obs)+pair('解释',n.cause)+pair('下次验证',n.test)+'</dl>'+
        btn('open','回到原事项',r.id)+btn('note','修改',key,'')+btn('unkeep','退回草稿',key,'')+'</details>'+
        (applied.length?'<div class="row"><small>已写入下一步</small>'+applied.map(t=>btn('open',esc(t.sub),t.id,'text')).join('')+'</div>':'')+
        '<div class="ctl">'+btn('targets','用到另一件事',key,'sub')+'</div></section>'
}
function review(id,idx){
    const r=find(id)
    if(idx==null)idx=r.notes.findIndex(n=>!n.keep)
    const n=r.notes[idx]||{obs:r.fact,scope:r.checkpoint||r.sub,test:r.review,rule:'',cause:''}
    const h=recentFact(r),citation=h?h[0]+' · '+h[4]+'「'+h[3]+'」':''
    let obs=n.obs
    if(h&&!n.keep&&!obs.includes(citation))obs=[obs,citation].filter(Boolean).join('\n')
    pop('复盘 / '+r.sub,'<h2>'+esc(r.review||r.title)+'</h2>'+
        field('obs','事实和依据',obs,'area')+
        field('rule','下次怎么做',n.rule,'area')+
        field('scope','适用情形',n.scope)+
        field('cause','原因或假设',n.cause,'area').replace('rows="3"','rows="2"')+
        field('test','怎么验证',n.test,'area').replace('rows="3"','rows="2"'),
        savebtn('确认入库','yes')+savebtn('保存草稿','draft').replace('class="fill"','class="sub"')+btn('open','返回事项',id,''),async(o,action)=>{
            for(let k in o)o[k]=o[k].trim()
            if(action==='yes'&&Object.values(o).some(v=>!v)){
                pane.querySelector('[name='+Object.keys(o).find(k=>!o[k])+']').focus()
                return alert('还有空白项，可以先保存草稿。')
            }
            o.keep=action==='yes';o.when=today()
            const pos=idx>=0?idx:r.notes.length
            if(await change(id,t=>{
                t.notes[pos]=o
                if(o.keep&&t.reviewReady)t.reviewReady=false
                if(!t.review)t.review='回看「'+t.title+'」'
                t.history.push([today(),o.keep?'确认经验':'复盘草稿',o.rule])
            },o.keep?'经验已保存':'草稿已保存')&&o.keep){
                pop('已存入经验库',experience(find(id),o,pos),btn('close','完成','','fill')+btn('undo','撤销本次',id,'text'))
            }
        })
}
const canUse=r=>active(r)&&!r.planned&&r.state!=='收件箱'
function related(r){
    if(!canUse(r))return ''
    const links=list().filter(a=>a.area===r.area&&a.id!==r.id).flatMap(a=>a.notes.map((n,i)=>({a,n,i}))).filter(({n})=>n.keep)
    return links.length?'<details class="related" open><summary>同领域经验 <small>'+links.length+' 条</small></summary>'+
        links.map(({n,a,i})=>'<div class="note"><small>'+esc(a.sub+' · '+n.scope)+'</small><p>'+esc(n.rule)+'</p>'+
            btn('use','用到下一步',a.id+':'+i+':'+r.id)+btn('open','查看出处',a.id,'text')+'</div>').join('')+'</details>':''
}
function targets(id,i){
    const r=find(id),n=r.notes[i]
    if(!n?.keep)return
    pop('用到另一件事','<small>'+esc(r.sub+' · '+n.scope)+'</small><h2>'+esc(n.rule)+'</h2>'+
        '<input id="targetSearch" type="search" placeholder="查找进行中或等待中的事项" aria-label="查找复用事项"><div id="targets"></div>',
        btn('close','取消'))
    function draw(){
        const q=$('#targetSearch').value.trim().toLowerCase()
        const rows=list().filter(t=>t.id!==id&&canUse(t)&&(!q?t.area===r.area:searchable(t).includes(q)))
            .map(t=>match(t,n.rule+' '+n.scope)).sort((a,b)=>b.score-a.score)
        $('#targets').innerHTML='<h3>'+(q?'搜索结果':'同领域的事项')+'</h3>'+rows.map(x=>pickRow({...x,reason:x.r.area},'use',id+':'+i+':'+x.r.id)).join('')+
            (rows.length?'':empty(q?'没有符合条件的事项。':'暂无同领域事项，可用上方搜索其他领域。'))
    }
    $('#targetSearch').oninput=draw;draw()
}
function use(id,i,target){
    const src=find(id),n=src.notes[i],r=find(target)
    if(!n?.keep||r.id===id||!canUse(r))return
    const already=r.act.includes(n.rule)||entries(r).some(h=>h[1]==='采用经验'&&h[6]===id&&h[3]===n.rule&&h[2].endsWith(' → '+r.act))
    pop('用到下一步 / '+r.sub,'<h2>'+esc(r.title)+'</h2><dl class="info">'+pair('来自',src.sub+' · '+n.scope)+pair('做法',n.rule)+pair('依据',n.obs)+pair('原下一步',r.act)+'</dl>'+
        (already?'<p class="dim">这条经验已经用在当前下一步里。</p>':field('append','在原下一步后补充，可按这里的情况改写',n.rule,'area',true)+
        '<small>只改下一步，保留原安排。采用后仍要看实际结果。</small>'),
        (already?'':savebtn('确认采用'))+btn('open','查看目标事项',target,'')+btn('targets','换一件',id+':'+i,'text'),async o=>{
            const add=o.append?.trim()
            if(!add||already||r.act.includes(add))return alert('请填写一条新的做法。')
            const newAct=[r.act,add].filter(Boolean).join('\n')
            if(await change(target,t=>{
                t.act=newAct
                logEvent(t,'采用经验',n.rule,src.sub+' · '+n.scope,textDiff('下一步',r.act,newAct),id)
            },'下一步已更新'))detail(target)
        })
}

// Suggest only a confirmed practice. Prefer the same project, and preserve the source on use.
function upcomingPractice(r){
    if(!r?.area)return
    return list().filter(a=>a.id!==r.id&&a.area===r.area)
        .flatMap(a=>a.notes.map((n,i)=>({a,n,i,exact:a.sub===r.sub})))
        .filter(({a,n})=>n.keep&&n.rule&&!r.act?.includes(n.rule)&&!r.history?.some(h=>h[1]==='采用经验'&&h[6]===a.id&&h[3]===n.rule))
        .sort((a,b)=>Number(b.exact)-Number(a.exact)||b.n.when.localeCompare(a.n.when))[0]
}
function experienceHint(r){
    const hit=upcomingPractice(r)
    if(!hit)return ''
    const {a,n,i,exact}=hit
    return '<div class="reuseNow"><small>'+esc((exact?'本项目':'同领域')+'经验 · '+a.sub)+'</small><p>'+esc(n.rule)+'</p><small>适用　'+esc(n.scope)+'</small>'+
        '<details><summary>出处与验证</summary><p>'+esc(a.title+' · '+n.obs)+'</p><p>'+esc(n.test)+'</p></details>'+
        '<label class="tick"><input type="checkbox" name="reuseRule" value="'+esc(a.id+':'+i)+'">追加到下一步</label></div>'
}
function practiceToAdd(key,target,chosen){
    if(!key)return null
    const [id,index]=key.split(':'),a=find(id),n=a?.notes[Number(index)]
    if(!n?.keep||a.id===target.id||a.area!==target.area||chosen.includes(n.rule))return null
    return {id,act:[chosen,n.rule].filter(Boolean).join('\n'),note:n,from:a.sub+' · '+n.scope}
}
function logPractice(t,hit,before){
    logEvent(t,'采用经验',hit.note.rule,hit.from,textDiff('下一步',before,t.act),hit.id)
}
