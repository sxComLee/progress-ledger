// Edits apply to a specific interpretation of a receipt, never to the receipt.
// Storage validation runs at startup, before top-level constants in this file initialize.
function correctableTopics(){return ['goal','decision','result','questions']}
const correctionKey=(e,topic)=>e.id+'/'+topic
function validCorrections(list){
    return list===undefined||Array.isArray(list)&&list.length<=2&&list.filter(x=>x?.topic!=='questions').length<=1&&
        list.every(x=>x?.v===1&&correctableTopics().includes(x.topic)&&typeof x.removed==='boolean'&&
            ['original','originalNote','text','note'].every(k=>typeof x[k]==='string')&&
            !!x.original.trim()&&(x.removed||!!x.text.trim()))&&new Set(list.map(x=>x.topic)).size===list.length
}
function savedCorrections(decisions){
    const out=new Map()
    for(const d of decisions)for(const x of d.corrections||[])out.set(correctionKey(d,x.topic),x)
    return out
}
function correctedPart(e,no,clip,edits){
    const key=correctionKey(e,clip.topic),edit=edits.get(key)
    const base=edit?{...clip,summary:edit.original,context:edit.originalNote}:clip
    const c=edit&&!edit.removed?{...base,summary:edit.text,context:edit.note}:base
    return {e,c,base,no,key,keys:[key],withdrawn:edit?.removed?edit.text:'',edited:!!edit&&!edit.removed,removed:!!edit?.removed}
}
function partsOf(info){
    return [...sectionOrder.flatMap(k=>info.bins[k]),...info.suggestions]
}
function activeCorrections(info,edits){
    const current=new Map()
    for(const part of partsOf(info))for(const key of part.keys){
        const x=edits.get(key)
        if(x)current.set(key,x.removed?{...x,text:'',note:''}:x)
    }
    return current
}
function decisionRecord(e,pid,skip,at,edits,action,notes){
    const row={id:e.id,pid,skip,at}
    if(action==='confirm'){
        row.confirmed=true
        if(notes.has(e.id))row.annotation=notes.get(e.id)
    }
    const corrections=correctableTopics().map(k=>edits.get(correctionKey(e,k))).filter(Boolean)
    if(corrections.length)row.corrections=corrections
    return row
}
function editCount(info){
    const parts=partsOf(info)
    const edits=parts.filter(x=>x.edited).length,removed=parts.filter(x=>x.removed).length
    return [edits?'已改 '+edits+' 条':'',removed?'已删 '+removed+' 条':''].filter(Boolean).join(' · ')
}
function correctionSummary(info){
    const parts=partsOf(info)
    const first=parts.find(x=>x.edited&&['decision','result'].includes(x.c.topic))
    const counts=sectionOrder.filter(k=>['decision','result','feedback','risk'].includes(k)).map(k=>{
        const n=info.bins[k].filter(x=>!x.removed).length
        return n?sectionNames[k]+' '+n+' 条':''
    }).filter(Boolean)
    return first?'本人修订　'+first.c.summary:counts.join('，')||'已核对 '+info.ordered.length+' 条来源'
}
function lineAction(op,label,part){
    return '<button type="button" data-line-action="'+op+'" aria-label="'+label+personalLabels[part.c.topic]+'（原文 '+part.no+'）">'+label+'</button>'
}
function correctionBody(part,allow,editing=false){
    const {e,c,no,base,edited,removed}=part,isQuestion=c.topic==='questions'
    const action=(op,label)=>lineAction(op,label,part)
    const src=(base.technical?'技术依据 · ':'')+(e.by==='user'?'本人':'模型')+' · '+shortStamp(e)
    const label=isQuestion?'问题依据 · 原文 '+no:src+'　原文 '+no
    const controls=!allow?'':editing?action('finish','完成修改')+action('cancel','取消'):
        removed?action('restore','恢复'):((edited?action('reset','还原'):'')+action('edit','修改')+action('remove','删除'))
    const compare=(editing||edited||removed)?
        '<div class="beforeEdit"><small>原提取</small><p>'+esc(base.summary)+'</p>'+
        (base.context?'<p class="citationNote">'+esc(base.context)+'</p>':'')+'</div>':''
    const field=(field,name,value)=>'<label>'+name+'<textarea data-line-field="'+field+'" rows="2"'+(field==='text'?' required':'')+'>'+esc(value)+'</textarea></label>'
    const main=editing?'<div class="lineEditor">'+field('text','修改'+personalLabels[c.topic],c.summary)+
        (base.context?field('note','补充说明',c.context||''):'')+'</div>':
        removed?'<p class="excluded">'+(allow?'已从本次合并中删除':'已从合并结果中删除')+'，原文保留</p>':
        '<p class="currentExtract">'+(edited?'<small class="revisedByMe">本人修订</small>':'')+esc(c.summary)+'</p>'+
            (c.context?'<p class="citationNote">'+esc(c.context)+'</p>':'')
    return main+(controls?'<div class="lineActions">'+controls+'</div>':'')+
        '<details class="sourceQuote'+(base.technical?' technical':'')+'" '+(editing?'open':'')+'><summary>'+
        esc(label)+'</summary>'+compare+viewQuote(e)+'</details>'
}
function renderCorrection(part,allow){
    const question=part.c.topic==='questions'
    const start=question?'<li class="questionLine"':'<div class="receiptFact" data-ref="'+esc(part.e.id)+'"'
    return start+' data-review-line="'+esc(part.key)+'" data-removed="'+part.removed+'">'+correctionBody(part,allow)+savedControls(part)+(question?'</li>':'</div>')
}
// Keep the inputs, scroll and unrelated field choices intact as one row changes.
function bindCorrections(form,info,r,edits,refresh){
    const parts=new Map(partsOf(info).map(x=>[x.key,x]))
    const nodes=form.querySelectorAll('[data-review-line]')
    const refreshControls=()=>{
        const box=form.querySelector('.goalSelection')
        if(box){
            const prior=form.elements.adoptGoal
            const selected=prior?.tagName==='SELECT'||prior?.checked?prior.value:''
            box.innerHTML=selectGoal(info.bins.goal.filter(x=>!x.removed),r)
            const next=form.elements.adoptGoal
            if(next?.tagName==='SELECT')next.value=selected
            else if(next)next.checked=next.value===selected
        }
        const qs=info.suggestions.filter(q=>!q.removed&&q.c.summary.trim()&&!linesOf(r.review).includes(q.c.summary))
        const use=form.elements.addQuestions
        if(use){
            if(!qs.length)use.checked=false
            use.disabled=!qs.length
            use.closest('label').hidden=!qs.length
        }
        for(const el of form.querySelectorAll('[data-total]')){
            const count=info.bins[el.dataset.total].filter(x=>!x.removed).length
            el.textContent=String(count)
        }
        refresh()
    }
    for(const node of nodes){
        const part=parts.get(node.dataset.reviewLine)
        if(!part)continue
        let previous,wasOpen=false
        const set=x=>{
            for(const key of part.keys)if(x)edits.set(key,x);else edits.delete(key)
            part.removed=!!x?.removed
            part.edited=!!x&&!part.removed
            part.c=part.edited?{...part.base,summary:x.text,context:x.note}:part.base
            node.dataset.removed=String(part.removed)
        }
        const edit=(text,note,removed=false)=>({v:1,topic:part.base.topic,original:part.base.summary,originalNote:part.base.context||'',text,note,removed})
        const read=()=>{
            const input=node.querySelector('[data-line-field=text]')
            const text=input.value.trim(),note=node.querySelector('[data-line-field=note]')?.value.trim()||''
            input.setCustomValidity(text?'':'请填写内容，或取消后点「删除」。')
            set(text===part.base.summary&&note===(part.base.context||'')?null:edit(text,note))
        }
        node.oninput=ev=>{
            if(!ev.target.dataset.lineField)return
            // An empty intermediate value must not erase an existing opt-in.
            read()
            if(!node.querySelector('[data-line-field=text]').value.trim())return
            refreshControls()
        }
        node.onclick=ev=>{
            const op=ev.target.closest('[data-line-action]')?.dataset.lineAction
            if(!op)return
            const top=node.getBoundingClientRect().top
            const editing=op==='edit'
            switch(op){
            case 'edit':
                previous=edits.get(part.key)
                wasOpen=node.querySelector('details').open
                break
            case 'finish':
                read()
                if(!node.querySelector('[data-line-field=text]').reportValidity())return
                break
            case 'cancel':set(previous);break
            case 'reset':set(null);break
            case 'remove':set(edit(part.c.summary,part.c.context||'',true));break
            case 'restore':{
                const old=edits.get(part.key)
                set(old&&(old.text!==old.original||old.note!==old.originalNote)?{...old,removed:false}:null)
                break
            }
            default:return
            }
            const expanded=['finish','cancel'].includes(op)?wasOpen:node.querySelector('details').open
            const note=node.querySelector('.draftNote')
            node.innerHTML=correctionBody(part,true,editing)
            if(note)node.querySelector('.sourceQuote').append(note)
            if(expanded)node.querySelector('details').open=true
            refreshControls()
            pane.scrollTop+=node.getBoundingClientRect().top-top
            const focus=node.querySelector(editing?'[data-line-field=text]':'[data-line-action=edit],[data-line-action=restore]')
            focus?.focus({preventScroll:true})
            if(editing){
                const header=form.querySelector('.head').getBoundingClientRect().bottom
                const footer=form.querySelector('.tailbtn').getBoundingClientRect().top
                const pos=node.getBoundingClientRect()
                if(pos.bottom>footer||pos.top<header)pane.scrollTop+=pos.top-header-12
            }
        }
    }
}
