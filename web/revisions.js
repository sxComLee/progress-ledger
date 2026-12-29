// Append-only amendments. Never mutate a receipt or the old history tuple.
function metaAt(h,i){
    try{const x=JSON.parse(h?.[i]);if(x?.v===1)return x}catch{}
    return {}
}
function setMeta(h,i,record){
    while(h.length<i)h.push('')
    h[i]=JSON.stringify({v:1,...record})
}
function revisionIndex(r){
    const byKey=new Map()
    for(const h of r.history){
        const a=metaAt(h,10)
        if(a.kind!=='revision'||!Array.isArray(a.keys)||!['text','note'].includes(a.mode)||typeof a.text!=='string')continue
        for(const key of a.keys)if(typeof key==='string')byKey.set(a.mode+':'+key,a)
    }
    return byKey
}
function approvedParts(r,receipts,decisions){
    const idx=revisionIndex(r),edits=savedCorrections(decisions)
    const info=sectionsFor(receipts,r,edits)
    for(const line of partsOf(info)){
        const a=idx.get('text:'+line.key)
        if(!a||!correctableTopics().includes(line.c.topic))continue
        for(const key of line.keys)edits.set(key,{v:1,topic:line.c.topic,original:line.base.summary,originalNote:line.base.context||'',
            text:a.text,note:typeof a.context==='string'?a.context:'',removed:a.removed===true})
    }
    const out=sectionsFor(receipts,r,edits)
    out.personal=personalHistory(r).map(item=>{
        const a=idx.get('text:'+item.key)
        return {...item,original:item.text,text:a?.text||item.text,edited:!!a,removed:a?.removed===true}
    })
    const originalNotes=new Map(decisions.map(d=>[d.id,d.annotation]))
    for(const [i,line] of [...partsOf(out),...out.personal].entries()){
        line.revId=r.id+':'+i
        line.note=idx.get('note:'+line.key)?.text??(line.e&&line.c.topic!=='questions'?originalNotes.get(line.e.id):'')
    }
    return out
}
function savedControls(line){
    if(!line.revId)return ''
    const canEdit=!line.e||correctableTopics().includes(line.c.topic)
    return (line.note?'<p class="personalNote">本人注释　'+esc(line.note)+'</p>':'')+
        '<div class="amendControls">'+(canEdit?btn('amend',line.removed?'恢复': '更正',line.revId,'text'):'')+
        btn('annotate',line.note?'修改注释':'加注释',line.revId,'text')+'</div>'
}
function logKey(h){return 'log/'+JSON.stringify([h[0],h[1],h[5]||'',h[2],h[3]||''])}
function revisedLog(r,h){
    const idx=revisionIndex(r),k=logKey(h)
    return {text:idx.get('text:'+k)?.text,note:idx.get('note:'+k)?.text}
}
function logControls(r,h){
    if(metaAt(h,10).kind==='revision')return ''
    const id=r.id+':'+r.history.indexOf(h),note=revisedLog(r,h).note
    return (note?'<p class="personalNote">本人注释　'+esc(note)+'</p>':'')+
        '<div class="amendControls">'+btn('fixLog','更正记录',id,'text')+btn('noteLog',note?'修改注释':'加注释',id,'text')+'</div>'
}
function amend(id,pos,journal,note){
    const r=find(id),info=savedInfo(r)
    const h=journal?r.history[pos]:null
    const line=journal?null:[...partsOf(info),...info.personal][pos]
    if(!h&&!line)return
    const keys=journal?[logKey(h)]:line.keys||[line.key]
    const topic=line?.c?.topic||line?.topic
    if(!journal&&!note&&!correctableTopics().includes(topic))return
    const label=journal?h[1]:personalLabels[topic]||sectionNames[topic]
    const history=journal?revisedLog(r,h):null
    const original=journal?h[2]:line.base?.summary||line.original
    const value=journal?history.text||h[2].split('\n\n')[0]:line.withdrawn||line.c?.summary||line.text
    const prior=note?(journal?history.note:line.note)||'':value
    const context=line?.c?.context||''
    const link=!note&&(topic==='goal'?'longGoal':topic==='questions'?'review':'')
    const attached=link&&!line.removed&&linesOf(r[link]).includes(value)&&!value.includes('\n')
    const title=note?'本人注释':line?.removed?'恢复记录':'更正记录'
    const compare=journal?(h[3]?'<p class="original">'+esc(h[3])+'</p>':'')+'<p>'+esc(original)+'</p>':
        (line.e?viewQuote(line.e):'')+'<p>原记录　'+esc(original)+'</p>'
    const close=()=>{detail(id);if(!journal){
        const box=pane.querySelector('.savedSlices')
        if(box){box.open=true;const anchor=box.querySelector('[data-id="'+line.revId+'"]')||box;anchor.scrollIntoView({block:'center'})}
    }}
    const extra=!note&&context?field('context','补充说明',context,'area'):''
    const control=attached?'<label class="tick"><input type="checkbox" name="attached" checked>同时更新'+(link==='longGoal'?'已采用的长期目标':'待复盘里的同一问题')+'</label>':''
    pop(title+' · '+label,field('value',note?'仅作个人备注':'更正后的内容',prior,'area')+extra+
        control+field('why','原因（选填）')+'<p class="dim">'+(note?'原文不会改变，注释仅在簿内保存。':journal?'仅更正历史说明。原文和当前事项字段不变。':'原记录保留，更正和撤回都会记入历史。')+
        '</p><details open class="sourceQuote"><summary>对照原文</summary>'+compare+'</details>',
        savebtn(note?'保存注释':line?.removed?'确认恢复':'保存更正','apply')+
        (!note&&line&&!line.removed?savebtn('撤回此项','withdraw').replace('class="fill"','class="sub"'):'')+
        '<button type="button" id="backAmend">取消</button>',async(o,submit)=>{
            const removed=submit==='withdraw'
            const text=removed?value:o.value.trim(),extra=removed?context:o.context?.trim()||''
            if(!text&&(!note||!prior))return alert('请填写内容。')
            if(text===prior&&(note||!removed&&extra===context&&!line?.removed))return close()
            if(removed&&!confirm('从当前结果中撤回这一项？原文与历史仍可查看。'))return
            const patch={}
            if(attached&&o.attached){
                const updated=uniq(linesOf(r[link]).flatMap(x=>x===value?(removed?[]:linesOf(text)):[x])).join('\n')
                if(link==='longGoal'&&!confirm('同时更正长期目标？\n\n原目标　'+r.longGoal+'\n\n更正后　'+(updated||'无')))return
                patch[link]=updated
            }
            const verb=note?'注释':removed?'撤回':line?.removed?'恢复':'更正'
            const reason=o.why.trim()
            if(await change(id,t=>{
                Object.assign(t,patch)
                logEvent(t,verb+' · '+label,text||'已清除注释','本人',
                    [prior?'原内容　'+prior:'',removed?'已撤回，原文保留':note?'仅更新个人注释':'已更正',reason&&'原因　'+reason].filter(Boolean).join('\n'))
                setMeta(t.history.at(-1),10,{kind:'revision',mode:note?'note':'text',keys,text,context:extra,removed})
            },'已保存'+verb))close()
        })
    $('#backAmend').onclick=close
    pane.querySelector('[name=value]').focus()
}
function inputNotes(form,notes,refresh){
    for(const fact of form.querySelectorAll('.receiptFact[data-ref]')){
        const ref=fact.dataset.ref,box=fact.querySelector('.inboxQuote')
        if(!box)continue
        box.insertAdjacentHTML('afterend','<div class="draftNote"><button type="button" class="text">加注释</button>'+
            '<textarea aria-label="原文注释" rows="2" '+(notes.has(ref)?'':'hidden')+' placeholder="仅在进展簿保留">'+esc(notes.get(ref)||'')+'</textarea></div>')
        const field=box.parentElement.querySelector('.draftNote textarea')
        field.previousElementSibling.onclick=()=>{field.hidden=!field.hidden;if(!field.hidden)field.focus()}
        field.oninput=ev=>{
            const text=ev.target.value.trim()
            if(text)notes.set(ref,text);else notes.delete(ref)
            refresh()
        }
    }
}
