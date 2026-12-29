function download(name,s,type='text/plain'){
let a=document.createElement('a');a.download=name;a.href=URL.createObjectURL(new Blob([s],{type:type+';charset=utf-8'}));a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000)}
function markdown(kept){
let out=['# '+(kept?'已确认的经验':'个人进展与复盘')+' · '+today()]
for(let a of areas()){let items=list().filter(r=>r.area===a&&(!kept||adm(r)));if(!items.length)continue
out.push('## '+a,direction(a));for(let r of items){
out.push('### '+r.sub+' / '+r.title)
if(!kept&&board.enabled)out.push(...board.outline(data,r))
if(!kept)out.push([r.state,r.date,r.time,r.owner,r.checkpoint].filter(Boolean).join('　'),r.longGoal?'长期目标　'+r.longGoal:'','阶段目标　'+r.goal,'依据　'+r.fact+'　'+r.src,r.block?'卡点　'+r.block:'','后续　'+r.act+(nextSource(r)?'　（'+nextSource(r)+'）':''),...r.steps.map(t=>'- ['+(t.done?'x':' ')+'] '+t.label),r.link,'复盘　'+r.review,...alarmRules(r).map(q=>'提醒　'+alarmSummary(q)+'　'+leadText(q)+'　'+alarmNext(q)),...savedOutline(r),...r.history.map(h=>'• '+(revisedLog(r,h).text?'原记录　':'')+h.slice(0,5).filter(Boolean).join('　')))
for(let n of r.notes)if(!kept||n.keep)out.push('#### '+(n.keep?'经验':'草稿')+' · '+n.when,'适用　'+n.scope,'证据　'+n.obs,'解释　'+n.cause,'做法　'+n.rule,'复验　'+n.test)
}}
if(!kept)for(const item of data.projectLogs||[])out.push('### '+item.area+' / '+item.sub,item.at+'　'+item.summary)
return out.filter(Boolean).join('\n\n')+'\n'}
// In-memory union of live and restored evidence. Opening a page never changes stored decisions.
function inboxUnion(...sources){
    const byId=new Map()
    for(const rows of sources)for(const e of rows||[])if(!byId.has(e.id))byId.set(e.id,e)
    return [...byId.values()].sort((a,b)=>String(b.at||'').localeCompare(String(a.at||'')))
}
function initialPacket(p){
    if(!data.inbox?.length)return p
    return {...p,changes:inboxUnion(data.inbox)}
}
function knownInbox(extra){
    return inboxUnion(pendingPacket?.changes,feed.changes,data.inbox,extra)
}
function mergedPacket(p){
    return {...p,changes:inboxUnion(p.changes,pendingPacket?.changes,feed.changes,data.inbox)}
}
const archiveKeys={items:'id',decisions:'id',directions:'name',routes:'thread',aliases:'name',projectLogs:'id',inbox:'id'}
const archiveNames={items:'事项',decisions:'确认或忽略',directions:'领域目标',routes:'线程归属',aliases:'别名',projectLogs:'项目记录',inbox:'收件'}
const baseKey=key+'.backup.v1'
function archiveMap(d,k){
    return new Map((d[k]||[]).map(x=>{
        const id=x[archiveKeys[k]]
        return [k==='aliases'?id.trim().normalize('NFKC').toLowerCase():id,x]
    }))
}
function archiveSame(a,b){
    if(a===b)return true
    if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b))return false
    const fields=Object.keys(a)
    return fields.length===Object.keys(b).length&&fields.every(k=>Object.prototype.hasOwnProperty.call(b,k)&&archiveSame(a[k],b[k]))
}
function readBasis(){
    try{
        const b=JSON.parse(ledgerStore.get(baseKey))
        if(b?.bundle?.channel===channel&&b.bundle.kind==='full'&&b.edition===seed.edition&&b.bundle.base&&Array.isArray(b.seenIds)&&valid(b))return b
    }catch{}
    return null
}
async function saveBasis(doc){
    try{
        if(!storage)throw Error('storage')
        const base={...doc,inbox:[],seenIds:doc.inbox.map(e=>e.id)}
        await ledgerStore.set(baseKey,JSON.stringify(base))
        return true
    }catch{
        toast('完整备份仍可用。存储空间不足，未更新增量起点。')
        return false
    }
}
function archiveFull(){
    return {...structuredClone(data),inbox:knownInbox(),bundle:{v:1,kind:'full',channel,base:uid(),at:new Date().toISOString()}}
}
function archiveDelta(full,base){
    // Cumulative since a full export. Always restore that full export before the latest delta.
    const doc={v:2,edition:full.edition,replay:!!full.replay,bundle:{...full.bundle,kind:'delta',base:base.bundle.base,removed:{}}}
    const ids=new Set(base.seenIds)
    for(const k of Object.keys(archiveKeys)){
        const old=archiveMap(base,k),now=archiveMap(full,k)
        // A cumulative, additive delta cannot represent deleting previously accepted evidence.
        // Refuse it explicitly instead of claiming a future restore will reproduce an undo.
        if(k!=='inbox')for(const [id,value] of old){
            if(k==='decisions'&&!value.skip&&!archiveSame(value,now.get(id)))throw Error('undo')
            if(['items','projectLogs','directions'].includes(k)&&!now.has(id))throw Error('undo')
            if(k==='items'){
                const retained=new Set(now.get(id).history.map(h=>JSON.stringify(h)))
                if(value.history.some(h=>!retained.has(JSON.stringify(h))))throw Error('undo')
            }
        }
        doc[k]=[...now].filter(([id,v])=>k==='inbox'?!ids.has(id):!archiveSame(old.get(id),v)).map(([,v])=>v)
        // Increments can reopen ignored proposals or remove a saved association. Never delete projects or inbox evidence.
        if(['routes','aliases','decisions'].includes(k)){
            doc.bundle.removed[k]=[...old].filter(([id,v])=>!now.has(id)&&(k!=='decisions'||v.skip)).map(([id])=>id)
        }
    }
    return doc
}
function sendArchive(doc,type){
    const out=JSON.stringify(doc,null,2)
    if(new Blob([out]).size>16000000)throw Error('too large')
    download('进展簿-'+(demo?'虚构':'个人')+'-'+type+'-'+today()+'-'+doc.bundle.base.slice(0,8)+'.json',out,'application/json')
}
async function backup(incremental=false){
    const full=archiveFull(),base=incremental&&readBasis()
    if(incremental&&!base){alert('请先导出一次完整备份，建立增量起点。');return}
    try{
        sendArchive(incremental?archiveDelta(full,base):full,incremental?'增量':'完整')
        if(!incremental&&await saveBasis(full)&&pane.open)more()
    }catch(err){alert(err.message==='undo'?'完整备份后撤销了已保存的记录。请重新导出完整备份，避免恢复已撤销的内容。':'备份过大或下载不可用。当前数据已保留。')}
}
function more(){
    const base=readBasis(),inbox=knownInbox().length
    pop('数据与导出','<h2>'+(demo?'虚构示例':'本机台账')+'</h2><p>'+list().length+' 项 · '+inbox+' 条收件 · '+(data.decisions||[]).length+' 条处理记录</p>'+
        '<p class="dim">完整备份包含项目、经验、已见收件、处理结果及归属，不含链接指向的文件。'+(demo?'示例独立保存。':'内含个人原话和摘要，请妥善保管。')+'</p>'+
        '<div class="ctl">'+btn('backup','完整备份','','fill')+btn('delta','增量备份')+btn('import','导入与合并')+'</div>'+
        '<p class="dim">'+(base?'增量起点 '+esc(base.bundle.base.slice(0,8))+'。迁到另一台设备时先导入同编号完整备份，再导入最后一份增量。':'先下载完整备份，之后可只导出相对它的变化。')+' 导入前会预览，冲突保留当前值。</p>'+
        '<div class="ctl">'+btn('routing','管理项目归属')+(undo?btn('undo',icon('undo')+'撤销最近一次保存'):'')+'</div>'+
        (readEnabled()?'<div class="ctl">'+btn('agentView','Agent 读取')+'<small data-bridge-state>'+esc(bridgeStatus())+'</small></div>':'')+
        '<hr><h3>文字记录</h3><div class="ctl">'+btn('md','全部 Markdown')+btn('book','已确认经验')+'</div>'+
        '<h3>日程文件</h3><p>导出今天起有日期的进行中、已安排和待确认事项。等反馈的回看日期只留在本簿。不含闹钟，重复导入可能产生重复日程。</p><div class="ctl">'+btn('ics','下载 ICS 日程')+'</div>')
}
function archiveCheck(doc){
    const meta=doc?.bundle
    if(doc?.v===1&&!meta)doc.v=2
    if(doc?.v!==2||doc.edition!==seed.edition||!!doc.replay!==!!seed.replay)throw Error('edition')
    if(meta!==undefined&&(meta?.v!==1||!['full','delta'].includes(meta.kind)||meta.channel!==channel||
        typeof meta.base!=='string'||!/^[a-zA-Z0-9_-]{8,80}$/.test(meta.base)||!Array.isArray(doc.inbox)))throw Error('workspace')
    if(!meta&&doc.inbox!==undefined)throw Error('workspace')
    const delta=meta?.kind==='delta'
    if(!Array.isArray(doc.items)||!valid({...doc,items:delta&&!doc.items.length?seed.items:doc.items}))throw Error('schema')
    for(const [k,field] of Object.entries(archiveKeys)){
        const rows=doc[k]||[]
        if(!Array.isArray(rows)||rows.some(v=>!v||typeof v[field]!=='string'||!v[field])||archiveMap(doc,k).size!==rows.length)throw Error('ids')
    }
    if(delta){
        const base=readBasis()
        if(!base||base.bundle.base!==meta.base)throw Error('base')
        for(const [k,ids] of Object.entries(meta.removed||{})){
            if(!['routes','aliases','decisions'].includes(k)||!Array.isArray(ids)||ids.some(id=>typeof id!=='string'))throw Error('schema')
        }
        return base
    }
    return seed
}
function mergeHistory(local,incoming){
    if(local.length<=incoming.length&&local.every((h,i)=>archiveSame(h,incoming[i])))return incoming.slice()
    const out=local.slice(),anchor=new Set(local),seen=new Set(out.map(h=>JSON.stringify(h)))
    for(const h of incoming){
        const signature=JSON.stringify(h)
        if(seen.has(signature))continue
        const at=out.findIndex(x=>anchor.has(x)&&(x[5]&&h[5]?Date.parse(x[5])>Date.parse(h[5]):
            /^\d{4}-\d\d-\d\d$/.test(x[0])&&x[0]>=h[0]))
        out.splice(at<0?out.length:at,0,h)
        seen.add(signature)
    }
    return out
}
function planRestore(doc){
    const base=archiveCheck(doc),next=structuredClone(data),conflicts=[],counts={}
    // Use the same vetted migration as the page loader for pre-migration v2 backups.
    if(!doc.bundle&&!doc.importedInboxV1&&typeof withApprovedInbox==='function')doc=withApprovedInbox(doc)
    next.inbox=knownInbox()
    const lockedIds=new Set(),lockedItems=new Set()
    const conflict=(k,id)=>conflicts.push(archiveNames[k]+' · '+String(id).slice(0,60))
    // Inspect decisions before importing their project history. A rejected event cannot update its item via a backup.
    for(const k of ['inbox','decisions','items','directions','routes','aliases','projectLogs']){
        const here=archiveMap(next,k),original=archiveMap(base,k),incoming=archiveMap(doc,k)
        const count=counts[k]={added:0,updated:0,removed:0}
        if(k==='decisions'){
            // Assess the entire batch first. Never import half a bundled approval while its history is withheld.
            for(const [id,row] of incoming){
                const mine=here.get(id),prior=original.get(id)
                const reopened=doc.bundle?.kind==='delta'&&prior?.skip&&archiveSame(mine,prior)
                if(mine&&!archiveSame(mine,row)&&!reopened)lockedIds.add(id)
            }
            const localLogs=archiveMap(next,'projectLogs')
            for(const log of doc.projectLogs||[]){
                const hereLog=localLogs.get(log.id)
                if(log.events.some(i=>lockedIds.has(i))||hereLog&&!archiveSame(hereLog,log))
                    for(const eventId of log.events)lockedIds.add(eventId)
            }
            for(const [id,row] of incoming)if(lockedIds.has(id)&&!row.skip&&row.pid)lockedItems.add(row.pid)
            for(const [id,row] of incoming)if(!row.skip&&lockedItems.has(row.pid))lockedIds.add(id)
        }
        for(const [id,row] of incoming){
            const mine=here.get(id),prior=original.get(id)
            if(archiveSame(row,mine))continue
            if(k==='decisions'&&lockedIds.has(id)){conflict(k,id);continue}
            if((k==='items'&&lockedItems.has(id))||(k==='projectLogs'&&row.events.some(i=>lockedIds.has(i)))){
                conflict(k,row.title||row.sub);continue
            }
            if(!mine){here.set(id,row);count.added++;continue}
            if(k==='inbox'){lockedIds.add(id);conflict(k,id);continue}
            if(archiveSame(row,prior))continue
            if(k==='items'){
                const same=(obj,other)=>archiveSame({...obj,history:[]},{...other,history:[]})
                const current=prior&&same(mine,prior)&&archiveSame(mine.history,prior.history)
                const merged={...(current?row:mine),history:mergeHistory(mine.history,row.history)}
                if(!current&&!same(mine,row)&&!(prior&&same(row,prior)))conflict(k,mine.title)
                if(!archiveSame(mine,merged)){here.set(id,merged);count.updated++}
            }else if(prior&&archiveSame(mine,prior)){here.set(id,row);count.updated++}
            else conflict(k,id)
        }
        if(doc.bundle?.kind==='delta')for(const id of doc.bundle.removed?.[k]||[]){
            const mine=here.get(id)
            if(!mine)continue
            if(!archiveSame(mine,original.get(id))||k==='decisions'&&!mine.skip||incoming.has(id)){conflict(k,id);continue}
            here.delete(id);count.removed++
        }
        if(next[k]||here.size)next[k]=[...here.values()]
    }
    if(!valid(next))throw Error('result')
    return {next,counts,conflicts}
}
function previewRestore(doc){
    const plan=planRestore(doc),isDelta=doc.bundle?.kind==='delta',header=isDelta?'增量备份':doc.bundle?'完整备份':'旧版台账'
    const summary=Object.entries(plan.counts).filter(([,v])=>v.added||v.updated||v.removed)
        .map(([k,v])=>'<p>'+archiveNames[k]+'　'+[v.added?'新增 '+v.added:'',v.updated?'更新 '+v.updated:'',v.removed?'撤销 '+v.removed:''].filter(Boolean).join(' · ')+'</p>').join('')
    const issues=plan.conflicts
    const preview='<h2>'+header+' · 合并预览</h2>'+(summary||'<p>没有可追加的变化。</p>')+
        (issues.length?'<details open><summary>'+issues.length+' 处冲突，保留当前值</summary>'+issues.map(x=>'<p>'+esc(x)+'</p>').join('')+'</details>':'')+
        '<p class="dim">同一事项保留双方历史。合并前下载当前备份，不删除现有项目和收件。'+
        (doc.bundle?.kind==='full'?'此份完整备份将作为新的增量起点。':'')+'</p>'
    pop('导入与合并',preview,btn('close','取消')+savebtn('确认合并','merge'),async()=>{
        try{
            const fresh=planRestore(doc)
            if(!archiveSame(plan,fresh)){previewRestore(doc);toast('收件有变化，请重新核对。');return}
            sendArchive(archiveFull(),'合并前')
            if(await commit(fresh.next,'已合并，保留本地冲突值',true)){
                if(doc.bundle?.kind==='full')await saveBasis(doc)
                $('#phrase').value='';paintPicks();go('changes')
            }
        }catch{alert('未能完成恢复，请检查下载和备份文件。')}
    })
}
$('#restore').onchange=async e=>{
    const file=e.target.files[0];e.target.value=''
    if(!file)return
    try{
        if(file.size>16000000)throw Error()
        const doc=JSON.parse(await file.text())
        previewRestore(doc)
    }catch(err){
        alert(err.message==='base'?'请先导入同编号的完整备份，再导入最新增量。':'备份损坏、版本或工作区不匹配。当前数据已保留。')
    }
}
