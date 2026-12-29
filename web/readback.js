// The browser sends the confirmed projection only. It never forwards a transcript or a backup.
const readConfig=/*READBACK*/null
const readFields=['longGoal','goal','state','block','act','date']
const zeroRev='0'.repeat(32),queueKey=key+'.readback.v1'
const readEnabled=()=>!!readConfig&&!demo&&!seed.replay&&storage&&location.protocol==='file:'&&
    decodeURIComponent(location.pathname)===readConfig.page&&channel===readConfig.channel
function markApproved(old,doc){
    for(const t of doc.items){
        const r=old.items.find(i=>i.id===t.id)
        if(!r||projectOf(r)!==projectOf(t)||t.history.length<=r.history.length)continue
        const fields={}
        for(const k of readFields)if((t[k]||'')!==(r[k]||''))fields[k]=t[k]||''
        if(Object.keys(fields).length)setMeta(t.history.at(-1),11,{kind:'fields',fields})
    }
}
function cleanShared(value,limit=300){
    if(typeof value!=='string')return ''
    const s=value.trim().replace(/[\r\n\t]+/g,' ')
    if(s.length>limit||/https?:\/\/|\/Users\/|\/home\/|~\/|[\w.-]+@[\w.-]+\.[a-z]+|[A-Za-z0-9_-]{27,}|(?:\d[ -]?){10,}|bearer\s|api[_ -]?key|secret\b|password|密钥|密码|验证码|私钥|身份证|银行卡号|\btoken\b|[\u0000-\u001f\u2028-\u202e\u2066-\u2069]/i.test(s))return ''
    return s
}
function briefFor(doc,r){
    if(!readConfig||!r||readConfig.projects[r.id]!==r.sub||projectOf(r)!==projectOf(seed.items.find(x=>x.id===r.id)))return {}
    const baseline=readConfig.baseline?.[r.id]||{}
    const picked={}
    const initial=seed.items.find(x=>x.id===r.id)
    for(const k of readFields)if(baseline[k]===true)picked[k]=initial[k]
    for(const h of r.history){
        const meta=metaAt(h,11)
        if(meta.kind==='fields')for(const k of readFields)if(typeof meta.fields?.[k]==='string')picked[k]=meta.fields[k]
    }
    const out={}
    for(const k of readFields){
        const v=cleanShared(picked[k])
        if(v&&picked[k]===r[k])out[k]=v
    }
    const approved=new Set((doc.decisions||[]).filter(d=>d.confirmed===true&&!d.skip&&d.pid===r.id).map(d=>d.id))
    const info=savedInfo(r,doc)
    for(const k of ['decision','result']){
        const items=info.bins[k].filter(x=>!x.removed&&approved.has(x.e.id)).map(x=>x.c.summary)
        const extras=info.personal.filter(x=>!x.removed&&x.topic===k).map(x=>x.text)
        const values=uniq([...items,...extras].map(x=>cleanShared(x,200)).filter(Boolean)).slice(k==='decision'?-4:-2)
        if(values.length)out[k]=values
    }
    const approvedResults=board.shared(doc,r)
    if(approvedResults.length)out.result=uniq([...(out.result||[]),...approvedResults]).slice(-2)
    return out
}
function nonce(){return Array.from(crypto.getRandomValues(new Uint8Array(16)),n=>n.toString(16).padStart(2,'0')).join('')}
function localReceiver(){
    return new Promise((resolve,reject)=>{
        const el=document.createElement('script')
        let ok=false
        const finish=cfg=>{
            if(ok)return
            ok=true;el.remove();delete window.progressLocal
            if(cfg?.channel===channel&&Number.isInteger(cfg.port)&&cfg.port>1023&&cfg.port<65536&&/^[a-f0-9]{64}$/.test(cfg.key))resolve(cfg)
            else reject(Error('offline'))
        }
        window.progressLocal=finish
        el.onerror=()=>finish(null)
        el.src=feedPath.replace(/feed\.js$/,'readback-live.js')+'?'+nonce()
        document.head.append(el)
        setTimeout(()=>finish(null),2000)
    })
}
async function localSession(){
    const cfg=await localReceiver(),encoder=new TextEncoder()
    const secret=await crypto.subtle.importKey('raw',new Uint8Array(cfg.key.match(/../g).map(x=>parseInt(x,16))),{name:'HMAC',hash:'SHA-256'},false,['sign'])
    const sign=async s=>Array.from(new Uint8Array(await crypto.subtle.sign('HMAC',secret,encoder.encode(s))),n=>n.toString(16).padStart(2,'0')).join('')
    async function post(path,body){
        const reply=await fetch('http://127.0.0.1:'+cfg.port+'/'+path,{method:'POST',body,mode:'cors',credentials:'omit',
            cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(3500)})
        return reply.text()
    }
    const challenge=nonce()
    if(await post('hello',challenge)!==await sign('hello:'+challenge))throw Error('offline')
    if(database){
        if(cfg.ledger!==1)throw Error('offline')
        return {sqlite:async obj=>{
            const body=JSON.stringify(obj),auth=await sign('ledger:'+body)
            const reply=await post('ledger',auth+'\n'+body)
            if(reply[64]!=='\n'||reply.slice(0,64)!==await sign('response:'+auth+':'+reply.slice(65)))throw Error('offline')
            return JSON.parse(reply.slice(65))
        }}
    }
    return async (pid,item)=>{
        // Compare the server revision before sending any field. A stale tab cannot overwrite another profile.
        const query=JSON.stringify({pid,challenge:nonce()}),sig=await sign('revision:'+query)
        const [rev,proof]=(await post('revision',sig+'\n'+query)).split('\n')
        if(!/^[a-f0-9]{32}$/.test(rev)||proof!==await sign('version:'+sig+':'+rev))throw Error('offline')
        if(rev===item.job.rev)return
        if(![item.base,item.prior].includes(rev)&&!item.force)throw Error('conflict')
        if(loadQueue()[pid]?.job?.rev!==item.job.rev)throw Error('superseded')
        const job={...item.job,base:rev}
        if(cfg.criteriaOnly===true&&board.enabled&&!item.paused&&!Object.keys(job.fields).length)job.criteriaOnly=true
        const raw=JSON.stringify(job),auth=await sign('save:'+raw)
        const receipt=await post('save',auth+'\n'+raw)
        if(receipt!==await sign('ok:'+auth))throw Error(receipt===await sign('conflict:'+auth)?'conflict':'offline')
    }
}
function loadQueue(){return JSON.parse(ledgerStore.get(queueKey)||'{}')}
function storeQueue(q){localStorage.setItem(queueKey,JSON.stringify(q))}
let busyReadback=false,syncError=''
function bridgeStatus(id=''){
    if(syncError)return syncError
    const q=loadQueue(),set=id?[q[id]].filter(Boolean):Object.values(q)
    if(set.some(x=>x.error==='conflict'))return '有版本冲突，已停止覆盖'
    if(set.some(x=>x.error==='offline'))return '尚未同步，Agent 可能仍见旧版'
    if(set.some(x=>x.job))return '等待本机同步'
    if(id&&q[id]?.paused)return '已停用'
    if(id&&!q[id]&&readConfig.baseline?.[id])return '旧版已确认'
    if(set.some(x=>x.base))return '已同步至本机'
    return '按项目读取'
}
function updateStatus(){
    for(const el of document.querySelectorAll('[data-bridge-state]'))el.textContent=bridgeStatus(el.dataset.bridgeState)
    const visible=Object.values(loadQueue()).some(x=>x.job&&x.error)
    const flag=$('#agentWarning')
    if(flag)flag.hidden=!visible&&!syncError
}
async function flushQueue(){
    if(database||!readEnabled()||busyReadback)return
    busyReadback=true
    let changed=false
    try{
        for(const [pid,item] of Object.entries(loadQueue())){
            if(!item.job||item.error==='conflict')continue
            let issue=''
            try{const send=await localSession();await send(pid,item)}catch(e){issue=e.message==='conflict'?'conflict':'offline'}
            const fresh=loadQueue()
            if(fresh[pid]?.job?.rev!==item.job.rev){changed=true;continue}
            if(issue){fresh[pid].error=issue;delete fresh[pid].force}
            else fresh[pid]={base:item.job.rev,paused:item.paused}
            storeQueue(fresh)
        }
        updateStatus()
    }catch{syncError='本机同步失败，请查看读取设置'}
    finally{busyReadback=false;if(changed)void flushQueue()}
}
function scheduleBrief(q,pid,fields,paused=false,force=false){
    const last=q[pid]||{}
    q[pid]={base:last.base||zeroRev,prior:last.job?.rev||last.prior,paused,force,
        job:{v:1,pid,name:readConfig.projects[pid],channel,fields:paused?{}:fields,rev:nonce()}}
}
function queueReadback(old,doc,restoring){
    try{
        const q=loadQueue()
        let touched=false
        for(const r of doc.items){
            if(!Object.hasOwn(readConfig.projects,r.id)||q[r.id]?.paused)continue
            const before=briefFor(old,old.items.find(x=>x.id===r.id)),after=briefFor(doc,r)
            if(archiveSame(before,after))continue
            // Opening/importing a backup is not a new approval to share it.
            scheduleBrief(q,r.id,after,restoring)
            touched=true
        }
        if(touched){storeQueue(q);void flushQueue()}
    }catch{syncError='同步未保存，请查看读取设置';setTimeout(updateStatus,0)}
}
function initReadback(){
    if(!readEnabled())return
    $('.top').insertAdjacentHTML('afterend','<button hidden class="text" id="agentWarning" data-a="agentView">Agent 摘要未同步 · 查看</button>')
    updateStatus()
    void flushQueue()
    setInterval(()=>{if(!document.hidden)void flushQueue()},15000)
    document.addEventListener('visibilitychange',()=>{if(!document.hidden)void flushQueue()})
}
function agentEntry(r){
    if(!readEnabled()||!Object.hasOwn(readConfig.projects,r.id))return ''
    return btn('agentView','Agent 读取 <small data-bridge-state="'+esc(r.id)+'">'+esc(bridgeStatus(r.id))+' ›</small>',r.id,'text agentEntry')
}
function agentPanel(id){
    if(!readEnabled())return
    const rows=list().filter(r=>Object.hasOwn(readConfig.projects,r.id)&&(!id||id===r.id)),q=loadQueue()
    const titles={...fieldNames,decision:'近期决定',result:'近期成果'}
    const html=rows.map(r=>{
        const f=briefFor(data,r),state=q[r.id]||{}
        if(!id&&!Object.keys(f).length&&!state.job&&!state.paused)return ''
        return '<section class="agentRow"><div class="between"><strong>'+esc(r.sub)+'</strong><small data-bridge-state="'+r.id+'">'+esc(bridgeStatus(r.id))+'</small></div>'+
            (state.paused?'<p class="dim">已暂停。重新启用时将同步下方内容。</p>':'')+
            (Object.keys(f).length?'<dl class="info">'+Object.entries(f).map(([k,v])=>pair(titles[k],[v].flat().join('\n'))).join('')+'</dl>':'<p class="dim">没有可读取的确认内容。</p>')+
            '<div class="row"><button data-switch="'+r.id+'" type="button" class="text">'+(state.paused?'启用并同步':'停止读取并清空摘要')+'</button>'+
            (state.error==='conflict'?'<button type="button" data-sync="'+r.id+'" class="sub">以本页为准</button>':'')+'</div></section>'
    }).join('')
    pop('Agent 读取','<p>仅在指定工作区匹配到一个项目时，提供下列已确认内容。原文、注释、复盘草稿和待确认内容留在本簿。</p><p class="dim">共用目录由 Agent 根据对话选择项目。归属不明确时跳过。近期决定最多 4 条，成果最多 2 条。超长或敏感字段跳过。</p>'+
        (Object.values(q).some(x=>x.job)?'<p class="warn">本机接收器会随工作区的新一轮对话启动。同步前，Agent 可能仍看到旧版。</p>':'')+
        (html||'<p class="dim">暂无可读内容。</p>'),'<button type="button" class="sub" id="retryBrief">重试同步</button>'+btn(id?'open':'close',id?'返回事项':'关闭',id,'text'))
    $('#retryBrief').onclick=async()=>{await flushQueue();if($('#retryBrief'))agentPanel(id)}
    for(const b of pane.querySelectorAll('[data-switch],[data-sync]'))b.onclick=async()=>{
        const pid=b.dataset.switch||b.dataset.sync,r=find(pid),pause=!!b.dataset.switch&&!q[pid]?.paused
        if(ledgerStore.get(key)!==rawAt)return alert('台账已有变化，请刷新再操作。')
        if(!confirm(pause?'停止此项目后续读取并清空本机摘要？历史对话不受影响。':'用本页显示的已确认内容更新此项目的本机摘要？'))return
        if(database){
            try{await ledgerStore.share(pid,briefFor(data,r),pause);agentPanel(id)}
            catch(e){alert(e.message)}
            return
        }
        const current=loadQueue()
        scheduleBrief(current,pid,briefFor(data,r),pause,true);storeQueue(current);agentPanel(id);void flushQueue()
    }
}
