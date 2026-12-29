// The personal page receives its own database identity at build time.
// Other editions retain their independent localStorage behavior.
const database=/*LEDGER*/null
const ledgerStore=(()=>{
    let revision=0,queue={},prefs={},link,cursor,busy=false,stale=false,refreshing=false
    const unavailable='无法连接本机进展簿。请双击同目录下的「打开进展簿.command」，再重试。'
    const newer='另一个窗口已保存更改。请先复制未保存的输入，刷新后再核对。'
    function banner(msg){
        notice=msg
        $('#alert').innerHTML=msg?'<p class="notice">'+esc(msg)+'</p>':''
    }
    async function request(op,args={}){
        if(!link)link=(await localSession()).sqlite
        try{
            if(!link)throw Error('offline')
            const resp=await link({instance:database.instance,challenge:nonce(),op,...args})
            if(resp.error==='conflict'){stale=true;throw Error(newer)}
            return resp
        }catch(e){link=null;throw e}
    }
    function remember(reply){
        queue=reply.queue;prefs=reply.prefs;revision=reply.rev
    }
    async function write(op,body){
        if(stale)throw Error(newer)
        if(busy)throw Error('正在保存上一项，请稍后重试。')
        busy=true
        const stop=e=>{e.preventDefault();e.returnValue=''}
        window.addEventListener('beforeunload',stop)
        const form=pane.querySelector('form')
        if(form)form.inert=true
        try{
            const next=await request(op,{rev:revision,...body})
            if(next.rev!==revision+1)throw Error('version')
            remember(next)
            if(notice===unavailable)banner('')
        }catch(e){
            const msg=stale?newer:'未收到本机数据库的保存回执。请保留输入，重新连接后刷新核对。'
            banner(msg);throw Error(msg)
        }finally{
            busy=false
            if(form)form.inert=false
            window.removeEventListener('beforeunload',stop)
        }
    }
    async function save(previous,doc,restoring){
        const briefs={}
        for(const row of doc.items){
            if(!Object.hasOwn(readConfig.projects,row.id)||queue[row.id]?.paused)continue
            const old=briefFor(previous,previous.items.find(i=>i.id===row.id)),fields=briefFor(doc,row)
            if(!archiveSame(old,fields))briefs[row.id]={paused:!!restoring,fields:restoring?{}:fields}
        }
        await write('commit',{doc,briefs,restoring})
    }
    async function poll(){
        if(refreshing||!revision||busy||stale)return
        refreshing=true
        try{
            const reply=await request('poll',{cursor})
            if(busy)return
            if(reply.rev!==revision){
                if(reply.rev>revision){stale=true;banner(newer)}
                return
            }
            if(notice===unavailable)banner('')
            if(reply.packet)receivePacket(reply.packet)
            cursor=reply.cursor
        }catch{banner(unavailable)}
        finally{refreshing=false}
    }
    function legacyDoc(){
        try{
            const value=window.localStorage.getItem(key)
            if(!value)return
            const doc=JSON.parse(value)
            if(valid(doc))return doc
            banner('浏览器里还有一份旧记录，格式无法识别。已保留原数据。')
        }catch{ /* A browser may disable file-origin storage entirely. */ }
    }
    async function start(init){
        const box=$('#content')
        box.innerHTML='<p role="status">正在打开本机进展簿…</p>'
        let initial
        try{
            if(!readEnabled()||decodeURIComponent(location.pathname)!==database.page)throw Error('wrong-page')
            initial=await request('open')
            if(!valid(initial.doc)||!validInbox(initial.packet.changes))throw Error('format')
            remember(initial)
            data=initial.doc;rawAt=JSON.stringify(data)
            cursor=initial.cursor
        }catch(e){
            $('#heading').textContent='进展簿'
            box.innerHTML='<p class="notice">'+esc(e.message==='wrong-page'?'请从原目录打开本机进展簿。':e.message==='format'?'数据校验失败。当前记录没有被替换。':unavailable)+'</p><button type="button" class="sub" id="dbRetry">重新连接</button>'
            $('#dbRetry').onclick=()=>location.reload()
            return
        }
        feed=initial.packet
        init()
        $('#version').textContent='本机 · SQLite'
        // A previously unseen browser must not replace the authoritative ledger.
        const legacy=legacyDoc()
        if(legacy&&!archiveSame(legacy,data)){
            try{
                const receipt=await request('preserve',{doc:legacy})
                const slot=key+'.preserved.'+database.instance
                if(localStorage.getItem(slot)===receipt.saved)return
                const btn=document.createElement('button')
                btn.type='button';btn.className='text';btn.textContent='已另存浏览器旧副本 · 查看合并预览'
                btn.onclick=()=>{
                    try{
                        const copy=typeof withApprovedInbox==='function'?withApprovedInbox(legacy):legacy
                        const full={...copy,inbox:copy.inbox||[],bundle:{v:1,kind:'full',channel,base:uid(),at:new Date().toISOString()}}
                        previewRestore(full)
                        localStorage.setItem(slot,receipt.saved)
                    }catch{alert('暂时无法预览这份旧记录。两份原数据都已保留。')}
                }
                $('.top').after(btn)
            }catch{banner('发现浏览器旧记录，原件已保留。请先核对备份。')}
        }
    }
    function get(k){
        if(!database)return localStorage.getItem(k)
        if(k===key)return stale?null:rawAt
        if(k===queueKey)return JSON.stringify(queue)
        return JSON.stringify(prefs[k.slice(key.length)]??null)
    }
    async function set(k,value){
        if(!database){if(value==null)localStorage.removeItem(k);else localStorage.setItem(k,value);return}
        await write('preferences',{name:k.slice(key.length),value:value==null?null:JSON.parse(value)})
    }
    async function share(pid,fields,paused){
        await write('sharing',{briefs:{[pid]:{paused,fields:paused?{}:fields}}})
        updateStatus()
    }
    return {start,get,set,save,poll,share,isStale:()=>stale,revision:()=>revision}
})()
