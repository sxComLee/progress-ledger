// Mail is an independent opt-in channel. No credentials or source quotes in the ledger.
const mailKey=key+'.mail-prefs.v1'
function mailPrefs(){
    const init={enabled:false,alerts:false,daily:false,at:'08:30',since:Alarm.clock(),id:'',target:''}
    try{return {...init,...JSON.parse(ledgerStore.get(mailKey)||'{}')}}catch{return init}
}
function mailModel(opts=mailPrefs()){
    const items=[]
    if(opts.enabled)for(const r of list().filter(active)){
        const alarms=alarmRules(r).filter(q=>!q.paused&&!q.exhausted).map(q=>{
            const fields=['id','kind','mode','freq','start','end','times','calendar','leap','short','select','month','day','nth','weekday','days','untilTime','dates','every','advance','cursor','enabledAt']
            return Object.fromEntries(fields.filter(k=>Object.hasOwn(q,k)).map(k=>[k,q[k]]))
        })
        if(alarms.length||opts.daily&&r.date)
            items.push({id:r.id,title:alarmTitle(r).replace(/[\r\n\t]+/g,' ').slice(0,180),date:opts.daily?r.date:'',time:opts.daily?r.time:'',wait:wait(r),alarms})
    }
    const yesterday=Alarm.move(Alarm.clock(),-1440).slice(0,10)
    const recent=opts.enabled&&opts.daily?list().filter(r=>r.history.some(h=>h[0]===yesterday&&h[5])).length:0
    const pending=opts.enabled&&opts.daily?bundles().reduce((n,g)=>n+g.events.length,0):0
    return {enabled:opts.enabled,alerts:opts.alerts,daily:opts.daily,at:opts.at,since:opts.since,items,stats:{date:alarmDay(),pending,recent}}
}
let mailState='',mailSending=false,mailAgain=false,lastSentModel=''
function mailLabel(){
    return mailState||(mailPrefs().enabled?'邮件等待连接':'仅在进展簿显示，邮件尚未启用')
}
function setMailState(s){
    mailState=s
    for(const el of document.querySelectorAll('[data-mail-status]'))el.textContent=s
    const warn=$('#mailWarning')
    if(warn)warn.hidden=!s.includes('未同步')&&!s.includes('异常')
}
let currentMailLookup
function mailDescriptor(){
    if(!currentMailLookup)currentMailLookup=readMailEndpoint().finally(()=>{currentMailLookup=null})
    return currentMailLookup
}
function readMailEndpoint(){
    return new Promise((resolve,reject)=>{
        const tag=document.createElement('script')
        let completed=false
        const finish=d=>{
            if(completed)return
            completed=true;tag.remove();delete window.progressMail
            if(d?.channel===channel&&Number.isInteger(d.port)&&d.port>=1024&&d.port<=65535&&/^[0-9a-f]{64}$/.test(d.key))resolve(d)
            else reject(Error('未连接'))
        }
        window.progressMail=finish
        tag.src=feedPath.replace(/feed\.js$/,'mail-live.js')+'?'+nonce()
        tag.onerror=()=>finish(null);document.head.append(tag)
        setTimeout(()=>finish(null),2400)
    })
}
async function mailSession(){
    const d=await mailDescriptor()
    const enc=new TextEncoder()
    const key=await crypto.subtle.importKey('raw',new Uint8Array(d.key.match(/../g).map(x=>parseInt(x,16))),{name:'HMAC',hash:'SHA-256'},false,['sign'])
    const mac=async s=>Array.from(new Uint8Array(await crypto.subtle.sign('HMAC',key,enc.encode(s))),n=>n.toString(16).padStart(2,'0')).join('')
    async function request(path,obj){
        const payload=JSON.stringify({...obj,nonce:nonce()})
        const auth=await mac(path+':'+payload)
        const r=await fetch('http://127.0.0.1:'+d.port+'/'+path,{method:'POST',body:auth+'\n'+payload,mode:'cors',credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(4800)})
        const text=await r.text(),i=text.indexOf('\n')
        if(!r.ok||i!==64||text.slice(0,i)!==await mac(auth+':'+text.slice(i+1)))throw Error('连接未通过核验')
        return JSON.parse(text.slice(i+1))
    }
    const info=await request('status',{})
    return {info,send:async obj=>request('snapshot',obj)}
}
function mailReadiness(info){
    if(info.reason==='locked')return '暂时无法读取钥匙串或加密日程，已暂停发送'
    if(info.ready===false)return '登录自启已就绪 · 请先运行「配置邮件提醒.command」'
    return ''
}
async function probeMail(){
    if(!readEnabled()||mailSending||mailPrefs().enabled||mailPrefs().stop)return
    const node=pane.querySelector('.mailSection [data-mail-status]')
    if(!node)return
    try{
        const {info}=await mailSession()
        if(!node.isConnected||mailSending||mailPrefs().enabled)return
        node.textContent=mailReadiness(info)||(info.enabled?'另一个浏览器正在管理邮件':(info.auto?'登录自启已就绪':'本次手动运行')+' · 邮件未启用')
    }catch{
        if(node.isConnected&&!mailSending&&!mailPrefs().enabled)node.textContent='未连接本机邮件程序 · 请运行「配置邮件提醒.command」'
    }
}
async function sendMailModel(force=false){
    if(!readEnabled())return
    const prefs=mailPrefs()
    if(!prefs.enabled&&!prefs.stop)return
    if(mailSending){mailAgain=true;return}
    mailSending=true
    try{
        if(ledgerStore.get(key)!==rawAt)throw Error('台账已变化，请刷新')
        const model=mailModel(prefs),signature=JSON.stringify(model)
        if(!force&&lastSentModel===signature)return
        const link=await mailSession()
        const wait=mailReadiness(link.info)
        if(wait)throw Error(wait)
        if(link.info.target!==prefs.target||!prefs.id||(link.info.account||'')!==(prefs.account||''))throw Error('请重新核对邮箱并保存设置')
        if(ledgerStore.get(key)!==rawAt||JSON.stringify(prefs)!==JSON.stringify(mailPrefs())){mailAgain=true;return}
        if(link.info.owner&&link.info.owner!==prefs.id)throw Error('已绑定另一个浏览器')
        const status=await link.send({owner:prefs.id,target:prefs.target,version:link.info.version,model})
        if(!status.ok)throw Error('另一个窗口已更新')
        lastSentModel=signature
        if(!prefs.enabled&&prefs.stop&&mailPrefs().stop)await ledgerStore.set(mailKey,null)
        setMailState(status.uncertain?'投递异常，请核对收件箱和邮箱授权':status.offline?'连接异常，已安排重试':prefs.enabled?'已连接 · '+prefs.target+(status.auto?' · 登录自启':' · 仅本次运行')+(prefs.alerts?'':' · 仅发每日汇总'):'已停止邮件提醒')
    }catch(err){setMailState('邮件未同步 · '+(err.message==='未连接'||err.name==='TypeError'?'请检查本机登录项或打开「配置邮件提醒.command」':err.message))}
    finally{mailSending=false;if(mailAgain){mailAgain=false;void sendMailModel(true)}}
}
function noticeCommit(restoring){
    const prefs=mailPrefs()
    if(database&&restoring&&prefs.stop){void sendMailModel();return}
    if(!prefs.enabled)return
    if(restoring){
        prefs.enabled=false;prefs.stop=true
        localStorage.setItem(mailKey,JSON.stringify(prefs))
    }
    void sendMailModel()
}
function initNotices(){
    $('.top').insertAdjacentHTML('afterend','<div id="dueAlarms" role="status" hidden></div>')
    dueAlerts()
    setInterval(()=>{if(!document.hidden)dueAlerts()},15000)
    document.addEventListener('visibilitychange',()=>{if(!document.hidden)dueAlerts()})
    $('.top').insertAdjacentHTML('afterend','<button type="button" id="mailWarning" class="text" data-a="alarmCentre" hidden><span data-mail-status></span> · 查看</button>')
    if(readEnabled()){
        void sendMailModel(true)
        setInterval(()=>{if(!document.hidden)void sendMailModel(true)},60000)
        document.addEventListener('visibilitychange',()=>{if(!document.hidden){void sendMailModel(true);void probeMail()}})
        window.addEventListener('focus',()=>{if(!document.hidden)void probeMail()})
    }
    if(location.hash==='#reminders'&&!pane.open)alarmCentre()
    window.addEventListener('hashchange',()=>{if(location.hash==='#reminders'&&!pane.open)alarmCentre()})
}
function refreshPendingAlarms(){
    const box=$('#pendingAlarms')
    if(!box)return
    const pending=bundles().filter(g=>g.main.kind==='reminder')
    box.innerHTML=pending.length?'<h3>来自对话 · 待确认</h3>'+pending.map(g=>btn('inspect',esc(g.main.text),g.id,'alarmList')).join(''):''
}
function alarmCentre(){
    const prefs=mailPrefs()
    const current=list().filter(r=>alarmRules(r).length)
    const count=current.reduce((sum,r)=>sum+alarmRules(r).filter(q=>active(r)&&!q.paused&&!q.exhausted).length,0)
    const intro='<div class="between"><h2>我的提醒 <small>'+count+' 条启用</small></h2>'+btn('alarmAdd','＋ 添加提醒','','sub')+'</div>'
    const entries=current.flatMap(r=>alarmRules(r).map(q=>({r,q,order:active(r)&&!q.exhausted&&!q.paused?(Alarm.triggers(q,Alarm.clock(),1)[0]?.at||q.cursor||'8'):'9'})))
        .sort((a,b)=>a.order.localeCompare(b.order)).map(({r,q})=>btn('open','<b>'+esc(alarmTitle(r))+'</b><small>'+esc(active(r)?alarmNext(q):'已停止')+'</small><small class="alarmLine">'+esc(alarmSummary(q))+'</small>',r.id,'alarmList')).join('')
    const received='<div id="pendingAlarms"></div>'
    const notice='<section class="mailSection"><h3>邮件通知</h3><p class="dim" data-mail-status>'+esc(mailLabel())+'</p>'+
        '<label class="tick"><input type="checkbox" name="enabled" '+(prefs.alerts?'checked':'')+'>发送已确认的到期与提前提醒</label>'+
        '<div class="between"><label class="tick"><input type="checkbox" name="daily" '+(prefs.daily?'checked':'')+'>每日一封日程汇总</label>'+
        '<input aria-label="每日汇总时间" type="time" name="at" value="'+esc(prefs.at)+'"></div>'+
        '<details class="digestPreview"><summary>预览今日日程邮件</summary><p></p></details>'+
        '<small>使用北京时间。汇总包括计划、截止、跟进和逾期项目，仅发送事项标题、时间和统计数字。首次使用请打开同目录的「配置邮件提醒.command」，然后在此核对收件地址并保存。登录自启后可关闭网页和终端。电脑关机、休眠或退出登录时无法准时发送。</small></section>'
    pop('提醒与邮件',intro+(entries||'<p class="dim">从事项添加提醒，或在对话里告诉 Agent 何时提醒你。</p>')+received+notice,
        savebtn('保存邮件设置','saveMail')+btn('close','关闭','','text'),async(o)=>{
            const alerts=!!o.enabled,daily=!!o.daily,enabled=alerts||daily
            if(daily&&!Alarm.time(o.at))return alert('请填写每日日程的发送时间。')
            if(!readEnabled())return alert('此页面只提供预览。请从本机个人版入口启用邮件。')
            if(!enabled&&!prefs.enabled&&!prefs.stop){pane.close();return}
            const next={...prefs,enabled,alerts,daily,at:o.at||'08:30',id:prefs.id||nonce(),since:prefs.enabled?prefs.since:Alarm.clock(),stop:!enabled}
            const form=pane.querySelector('form')
            const button=form.querySelector('[value=saveMail]')
            button.disabled=true
            try{
                if(enabled){
                    const link=await mailSession()
                    if(!pane.open||!form.isConnected)return
                    if(link.info.owner&&link.info.owner!==next.id)throw Error('另一个浏览器已接管邮件。')
                    const wait=mailReadiness(link.info)
                    if(wait)throw Error(wait)
                    next.account=link.info.account||''
                    if(next.account!==(prefs.account||''))next.since=Alarm.clock()
                    next.target=link.info.target
                    if(!confirm('核对收件地址\n'+next.target+'\n\n'+[alerts?'发送已确认规则的到期与提前提醒':'',daily?'每天 '+next.at+' 发送日程汇总':''].filter(Boolean).join('，')+'。'+(link.info.auto?'登录后会自动运行，日程加密保存在本机。':'本次需保持发送窗口运行。')+'是否启用？'))return
                }
                if(ledgerStore.get(key)!==rawAt)throw Error('请先刷新台账。')
                await ledgerStore.set(mailKey,JSON.stringify(next))
                setMailState('正在同步邮件设置…')
                await sendMailModel(true)
                if(pane.open&&form.isConnected)alarmCentre()
            }catch(err){if(form.isConnected)alert('尚未启用邮件。\n'+err.message)}
            finally{button.disabled=false}
        })
    pane.querySelector('.digestPreview p').textContent=Alarm.digest(mailModel({...prefs,enabled:true,daily:true}),Alarm.clock())
    refreshPendingAlarms()
    void probeMail()
}
