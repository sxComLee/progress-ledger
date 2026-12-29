// A rule belongs to one item. An inbound proposal is inert until the user confirms this form.
const alarmFreq={once:'仅一次',hourly:'每小时',daily:'每天',weekly:'每星期',monthly:'每月',yearly:'每年',dates:'自定义日期'}
const alarmWeek=['一','二','三','四','五','六','日']
const alarmRules=r=>r.alarms||[]
const alarmTitle=r=>r.sub===r.title?r.title:r.sub+' · '+r.title
const alarmStamp=s=>s?s.replace('T',' '):''
const alarmDay=()=>Alarm.clock().slice(0,10)
function validAlarms(r){
    if(r.alarms===undefined)return true
    try{
        return Array.isArray(r.alarms)&&r.alarms.length<=100&&r.alarms.every(q=>q&&typeof q.id==='string'&&/^[a-zA-Z0-9_-]{1,80}$/.test(q.id)&&
            !Alarm.issue(q)&&typeof q.paused==='boolean'&&(q.mode!=='repeat'||q.cursor||q.exhausted)&&(!q.bound||q.freq==='once')&&
            (!q.enabledAt||Alarm.iso(q.enabledAt.slice(0,10))&&Alarm.time(q.enabledAt.slice(11))))&&
            new Set(r.alarms.map(q=>q.id)).size===r.alarms.length&&r.alarms.filter(q=>q.mode==='repeat'&&!q.exhausted).length<=1
    }catch{return false}
}
function alarmDefault(r){
    const soon=Alarm.move(Alarm.clock(),30)
    const planned=r?.date&&r.date+'T'+(r.time||'23:59')>=Alarm.clock()
    const start=planned?r.date:soon.slice(0,10)
    return {mode:'notify',kind:r?.state==='等反馈'?'follow':'plan',freq:'once',start,end:'',every:1,times:[planned&&r.time||(start===soon.slice(0,10)?soon.slice(11):'09:00')],
        calendar:'solar',leap:'regular',short:'skip',select:'date',month:+start.slice(5,7),day:+start.slice(8),nth:1,weekday:1,
        days:[new Date(start+'T12:00').getDay()||7],untilTime:'18:00',dates:[start],advance:[0]}
}
function alarmSummary(q){
    const unit={hourly:'小时',daily:'天',weekly:'周',monthly:'个月',yearly:'年'}
    const s=[q.mode==='repeat'?'重复事项':'提醒',Alarm.kinds[q.kind],q.every>1&&unit[q.freq]?'每 '+q.every+' '+unit[q.freq]:alarmFreq[q.freq]]
    if(q.freq==='weekly')s.push('周'+q.days.map(i=>alarmWeek[i-1]).join('、'))
    if(['monthly','yearly'].includes(q.freq)){
        const c=q.calendar==='lunar'?'农历'+({regular:'',both:'含闰月',leap:'仅闰月'})[q.leap]:''
        s.push(c+(q.freq==='yearly'?q.month+' 月 ':'')+(q.select==='last'?'月末':q.select==='nth'?(q.nth===-1?'最后一个':'第 '+q.nth+' 个')+'周'+alarmWeek[q.weekday-1]:q.day+' 日'))
    }
    if(q.freq==='once')s.push(q.start)
    if(q.freq==='dates')s.push(q.dates.length+' 个日期')
    s.push(q.times.join('、')+(q.freq==='hourly'?' 至 '+q.untilTime:''))
    return s.join(' · ')
}
function alarmNext(q){
    if(q.exhausted)return '已结束'
    if(q.paused)return '已暂停'
    const h=Alarm.triggers(q,Alarm.clock(),1)[0]
    return (q.cursor?'本期 '+alarmStamp(q.cursor)+'　':'')+(h?'提醒 '+alarmStamp(h.at):q.cursor?'等待完成本期':'没有后续提醒')
}
function advancePeriod(t,q,skip=false){
    const old=q.cursor,next=Alarm.upcoming(q,Alarm.move(old,1),1)[0]
    logEvent(t,skip?'跳过本期':'本期完成',alarmStamp(old),'重复事项',next?'下期　'+alarmStamp(next):'最后一期，系列已结束。')
    setMeta(t.history.at(-1),12,{kind:'period',rule:q.id,at:old,skipped:skip,checks:t.steps.map(x=>({...x}))})
    if(next){
        q.cursor=next
        t.state='进行中';t.steps=t.steps.map(x=>({...x,done:false}))
        if(!skip)t.block=''
        t.planned=false
    }else{
        delete q.cursor;q.exhausted=true;t.state='已完成'
    }
}
function moveAlarms(previous,next){
    for(const t of next.items){
        if(!t.alarms?.length)continue
        const before=previous.items.find(x=>x.id===t.id)
        if(!before)continue
        for(const q of t.alarms){
            if(q.bound&&(t.date!==before.date||t.time!==before.time)){
                if(t.date){q.start=t.date;q.times=[t.time||'09:00'];q.enabledAt=Alarm.clock();q.end=''}
                else{q.paused=true;q.bound=false}
            }
            if(before.state!==t.state&&active(t)&&!active(before))q.enabledAt=Alarm.clock()
            if(q.mode==='repeat'&&!q.exhausted&&q.cursor&&done(t)&&!done(before)&&before.alarms?.some(x=>x.id===q.id&&x.cursor===q.cursor))advancePeriod(t,q)
        }
    }
}
function alarmRows(r){
    return alarmRules(r).map((q,i)=>{
        const ref=r.id+':'+i,tag=alarmSummary(q)
        return '<div class="alarmRow"><p>'+esc(tag)+'</p><small>'+esc(active(r)?alarmNext(q):'事项已暂停或完成，停止提醒')+'</small>'+
          '<div class="row">'+(q.mode==='repeat'&&q.cursor&&active(r)?btn('alarmFinish','完成本期',ref,'text')+btn('alarmSkip','跳过本期',ref,'text'):'')+
          (q.exhausted?'':btn('alarmEdit','编辑',ref,'text')+btn('alarmPause',q.paused?'恢复':'暂停',ref,'text'))+btn('alarmRemove','移除',ref,'mute')+'</div></div>'
    }).join('')
}
function alarmDetails(r){
    const n=alarmRules(r).length
    return '<section class="alarmDetails"><div class="between">'+(n?'<b>提醒与重复 <small>'+n+'</small></b>':'')+
        btn('alarmAdd','＋ 添加提醒',r.id,'text')+btn('alarmCentre','邮件设置','','text')+'</div>'+alarmRows(r)+'</section>'
}
function alarmsOn(d){
    return list().filter(active).flatMap(r=>alarmRules(r).filter(q=>!q.exhausted).flatMap(q=>Alarm.onDay(q,d).map(at=>({r,q,at})))).sort((a,b)=>a.at.localeCompare(b.at))
}
function dayAlarms(d){
    const lines=alarmsOn(d)
    return lines.length?'<div class="between bar"><h3>提醒与重复事项</h3>'+btn('alarmCentre','管理','','text')+'</div>'+
        lines.map(({r,q,at})=>btn('open','<small>'+at.slice(11)+'　'+Alarm.kinds[q.kind]+'</small> '+esc(alarmTitle(r)),r.id,'alarmList')).join(''):''
}
async function alarmAction(k,pid,i){
    const r=find(pid),q=r?.alarms?.[i]
    if(k==='alarmCentre')return alarmCentre()
    if(k==='alarmAdd'||k==='alarmEdit')return alarmEditor(pid,q)
    if(!q)return
    if(k==='alarmRemove'&&!confirm('移除这条规则并停止后续提醒？历史记录仍会保留。'))return
    const finish=k==='alarmFinish',skip=k==='alarmSkip'
    if((finish||skip)&&(!q.cursor||!active(r)))return
    if((finish||skip)&&!confirm((skip?'跳过':'完成')+' '+alarmStamp(q.cursor)+' 这期？'+(finish&&r.block?'当前卡点将解除。':'')+' 本期核验记录会保留。'))return
    if(await change(pid,t=>{
        const u=t.alarms[i]
        if(finish||skip){if(finish)t.block='';advancePeriod(t,u,skip);if(r.block!==t.block)recordBlockChange(t,r.block,[]);return}
        if(k==='alarmRemove')t.alarms.splice(i,1)
        else{u.paused=!u.paused;u.enabledAt=Alarm.clock()}
        logEvent(t,k==='alarmRemove'?'移除提醒':u.paused?'暂停提醒':'恢复提醒',alarmSummary(u),'本人','仅影响后续提醒')
    },'已更新'))detail(pid)
}
function alarmOptions(name,caption,choices,value){
    return '<label>'+caption+'<select name="'+name+'">'+Object.entries(choices).map(([v,s])=>'<option value="'+esc(v)+'" '+(String(value)===v?'selected':'')+'>'+esc(s)+'</option>').join('')+'</select></label>'
}
function alarmEditor(pid='',existing=null,e=null){
    let r=find(pid),original=existing||e?.reminder
    const base=alarmDefault(r)
    let q={...base,...original}
    if(e&&!original.start)q.start=alarmDay()
    if(e&&original.dates&&!original.start)q.start=[...original.dates].sort()[0]
    if(e&&!original.times)q.times=['09:00']
    if(e&&original.freq==='weekly'&&!original.days)q.days=[]
    if(e&&original.freq==='dates'&&!original.dates)q.dates=[]
    const missing=e&&(!original.times||original.freq==='weekly'&&!original.days||original.freq==='dates'&&!original.dates||original.freq==='hourly'&&!original.untilTime||original.select==='nth'&&(!original.nth||!original.weekday)||!original.start&&original.freq==='once'||original.freq==='yearly'&&!original.month||['monthly','yearly'].includes(original.freq)&&!original.day&&!['last','nth'].includes(original.select))
    const pick=(name,label,options)=>alarmOptions(name,label,options,q[name])
    const input=(name,label,type='text')=>field(name,label,q[name]??'',type)
    const pairOf=(a,b)=>'<div class="alarmPair">'+a+b+'</div>'
    const choices='<label>对应事项<select required id="alarmTarget">'+itemChoices(pid,!!e)+'</select></label>'
    const source=e?'<div class="alarmSource"><h2>'+esc(e.text)+'</h2><p>'+esc(e.evidence)+'</p><small>'+esc(origin(e))+'</small>'+(missing?'<p class="warn">日期或时间不完整，部分值为建议，请核对后再保存。</p>':'')+'</div>':''
    const preview='<div class="alarmForecast" aria-live="polite"></div>'
    const html=source+(!existing?choices:'<h2>'+esc(alarmTitle(r))+'</h2>')+
        (e?'<div id="compactRule"></div>'+preview+'<details id="adjustRule" '+(missing?'open':'')+'><summary>修改规则</summary>':'')+
        '<div class="alarmForm">'+pairOf(pick('mode','处理方式',{notify:'提醒同一事项',repeat:'每期独立完成'}),pick('kind','时间含义',Alarm.kinds))+
        '<small id="modeHelp"></small>'+pairOf(pick('freq','频率',alarmFreq),'<div id="interval">'+input('every','间隔','number')+'</div>')+
        '<div id="dayOptions">'+alarmWeek.map((d,i)=>'<label><input type="checkbox" name="dow" value="'+(i+1)+'" '+(q.days.includes(i+1)?'checked':'')+'><span>'+d+'</span></label>').join('')+'</div>'+
        '<div id="monthOptions">'+pairOf(pick('calendar','历法',{solar:'公历',lunar:'农历'}),pick('select','日期规则',{date:'指定日期',last:'每月最后一天',nth:'第几个星期几'}))+
        pairOf(input('month','月份','number'),input('day','日','number'))+
        pairOf(pick('nth','次序',{1:'第一个',2:'第二个',3:'第三个',4:'第四个',5:'第五个','-1':'最后一个'}),pick('weekday','星期',Object.fromEntries(alarmWeek.map((d,i)=>[i+1,'星期'+d]))))+
        pairOf(pick('leap','闰月',{regular:'仅普通月',both:'普通月和闰月',leap:'仅闰月'}),pick('short','没有这一天时',{skip:'跳过该月',last:'改为月末'}))+'</div>'+
        pairOf(input('start','开始日期 · 公历','date'),input('end','结束日期 · 可留空','date'))+
        '<div id="customDates"><label>自定义日期，每行一个，或用逗号分隔<textarea name="dates" rows="3" placeholder="2027-01-01, 2027-03-05">'+esc(q.dates.join('\n'))+'</textarea></label>'+
        '<div class="row"><input type="date" aria-label="选择自定义日期" id="anotherDate"><button class="text" type="button" id="appendDate">加入日期</button></div></div>'+
        '<div id="hourWindow">'+pairOf(field('begin','首个时点',q.times[0],'time'),input('untilTime','每日最晚','time'))+'</div>'+
        '<div id="timeOptions"><label>时间 · 北京时间，可添加多个</label><div id="timeList"></div><button type="button" class="text" id="addTime">＋ 添加时点</button></div>'+
        '<label class="tick" id="boundPlan"><input type="checkbox" name="bound" '+(q.bound?'checked':'')+'>跟随事项计划日期与时间调整</label>'+
        '<div class="alertLeads"><b>提前提醒</b><div id="leadList"></div><button type="button" class="text" id="addLead">＋ 再提醒一次</button></div>'+
        '</div>'+(e?'</details>':preview)
    pop(e?'核对提醒规则':existing?'编辑提醒':'添加提醒',html,
        savebtn(e?'确认并添加':'保存规则','alarmSave')+(e?btn('skipAlarm','忽略提议',e.id,'mute'):'')+btn(pid&&!e?'open':'close','取消',pid,'text'),async()=>{
            const fresh=read()
            if(!r||!fresh)return
            const chosen=structuredClone(data),t=chosen.items.find(x=>x.id===r.id)
            if(!t||done(t))return alert('这件事已经完成，请先重新打开事项或更换归属。')
            t.alarms??=[]
            if(fresh.mode==='repeat'&&t.alarms.some(x=>x.mode==='repeat'&&x.id!==existing?.id&&!x.exhausted))return alert('每件事只能有一个完成周期，但可以增加多条普通提醒。')
            const same=x=>JSON.stringify(significant(x))===JSON.stringify(significant(fresh))
            if(t.alarms.some(x=>x.id!==existing?.id&&same(x)))return alert('已有相同规则，无需重复添加。')
            const rule={...fresh,id:existing?.id||uid(),paused:existing?.paused||false,enabledAt:Alarm.clock()}
            if(rule.mode==='repeat'){
                rule.cursor=firstPeriod(rule)
                if(!rule.cursor)return alert('没有有效的下一期。')
            }
            if(existing)t.alarms[t.alarms.findIndex(x=>x.id===existing.id)]=rule
            else t.alarms.push(rule)
            if(e){
                if(chosen.decisions?.some(d=>d.id===e.id))return
                chosen.decisions??=[];chosen.decisions.push({id:e.id,pid:r.id,skip:false,at:new Date().toISOString(),reminder:true})
            }
            logEvent(t,existing?'修改提醒':'添加提醒',e?e.evidence:alarmSummary(rule),e?origin(e):'本人',[
                existing&&'原来　'+alarmSummary(existing),alarmSummary(rule),leadText(rule),rule.end&&'结束于 '+rule.end].filter(Boolean).join('\n'))
            if(await commit(chosen,'规则已保存')){lastTouch=t.id;detail(t.id)}
        })
    const f=pane.querySelector('form'),a=f.elements,forecast=f.querySelector('.alarmForecast')
    function addInput(target,markup){
        const box=document.createElement('div');box.className='clockEdit'
        box.innerHTML=markup+'<button type="button" aria-label="移除这一行">×</button>'
        box.querySelector('button').onclick=()=>{box.remove();read()}
        $(target).append(box)
    }
    function addTime(value){addInput('#timeList','<input type="time" aria-label="提醒时点" value="'+esc(value)+'">')}
    function addLead(n){
        const unit=n&&n%1440===0?1440:n&&n%60===0?60:1
        addInput('#leadList','<input type="number" min="0" aria-label="提前量" value="'+n/unit+'">'+
            '<select aria-label="提前单位">'+[1,60,1440].map((v,i)=>'<option value="'+v+'" '+(unit===v?'selected':'')+'>'+['分钟','小时','天'][i]+'</option>').join('')+'</select>')
    }
    q.times.forEach(addTime);q.advance.forEach(addLead)
    $('#addTime').onclick=()=>{addTime('18:00');read()}
    $('#addLead').onclick=()=>{addLead(30);read()}
    $('#appendDate').onclick=()=>{const d=$('#anotherDate').value;if(d){a.dates.value=(a.dates.value.trim()+'\n'+d).trim();read()}}
    if(e)f.querySelector('[data-a=skipAlarm]').onclick=()=>{if(confirm('忽略这条提醒建议？可以在已忽略中恢复。'))recordDecision(e.id,'skip')}
    function significant(v){
        return [v.mode,v.kind,v.freq,v.start,v.end,v.times,v.advance,v.bound,v.every,v.freq==='weekly'&&v.days,v.freq==='dates'&&v.dates,v.freq==='hourly'&&v.untilTime,
            ['monthly','yearly'].includes(v.freq)&&[v.calendar,v.select,v.short,v.leap,v.freq==='yearly'&&v.month,v.select==='date'&&v.day,v.select==='nth'&&[v.nth,v.weekday]]]
    }
    function firstPeriod(v){
        const prev=existing?.cursor
        if(prev&&Alarm.upcoming(v,prev,1)[0]===prev)return prev
        return Alarm.upcoming(v,Alarm.clock(),1)[0]
    }
    function read(){
        const value=k=>a.namedItem(k).value
        r=existing?r:find($('#alarmTarget').value)
        const freq=value('freq'),cycle=['monthly','yearly'].includes(freq),hourly=freq==='hourly',one=freq==='once'
        const show=(name,yes)=>a.namedItem(name).closest('label').hidden=!yes
        $('#dayOptions').hidden=freq!=='weekly';$('#monthOptions').hidden=!cycle
        $('#customDates').hidden=freq!=='dates';$('#interval').hidden=one||freq==='dates'
        $('#timeOptions').hidden=hourly;$('#hourWindow').hidden=!hourly
        show('month',freq==='yearly');show('day',value('select')==='date')
        show('nth',value('select')==='nth');show('weekday',value('select')==='nth')
        show('short',value('select')==='date');show('leap',value('calendar')==='lunar')
        show('end',!one)
        $('#modeHelp').textContent=value('mode')==='repeat'?'完成本期后进入下一期，保留每期记录。':'反复提醒同一件事，事项完成后停止。'
        $('#boundPlan').hidden=!one||!r?.date
        const bound=!$('#boundPlan').hidden&&a.bound.checked
        a.start.disabled=bound;$('#timeList').hidden=bound;$('#addTime').hidden=bound
        if(bound)a.start.value=r.date
        const v={mode:value('mode'),kind:value('kind'),freq,start:value('start'),end:one?'':value('end'),bound,
            every:one||freq==='dates'?1:+value('every'),
            days:[...f.querySelectorAll('[name=dow]:checked')].map(x=>+x.value),
            times:bound?[r.time||'09:00']:hourly?[value('begin')]:[...f.querySelectorAll('#timeList input')].map(el=>el.value).sort(),
            untilTime:value('untilTime'),month:+value('month'),day:+value('day'),nth:+value('nth'),weekday:+value('weekday'),
            select:value('select'),calendar:value('calendar'),short:value('short'),leap:value('leap'),
            dates:value('dates').trim().split(/[\s,，;；]+/).filter(Boolean).sort(),
            advance:[...f.querySelectorAll('#leadList .clockEdit')].map(x=>x.querySelector('input').valueAsNumber*+x.querySelector('select').value).sort((l,h)=>h-l)}
        try{
            const reason=Alarm.issue(v);if(reason)throw Error(reason)
            if(e){
                const extra=[leadText(v),one?'':'从 '+v.start+' 起',v.end?'至 '+v.end:'',bound?'随计划改期':'',
                    cycle&&v.select==='date'&&v.day>=(v.calendar==='lunar'?30:29)?(v.short==='last'?'缺少该日改为月末':'缺少该日跳过'):'',
                    freq==='dates'?v.dates.join('、'):''].filter(Boolean)
                $('#compactRule').innerHTML='<b>'+esc(alarmSummary(v))+'</b><small>'+esc(extra.join(' · '))+'</small>'
            }
            const cursor=v.mode==='repeat'?firstPeriod(v):''
            const slots=Alarm.triggers({...v,cursor},Alarm.clock(),3,undefined,true)
            if(!slots.length&&!cursor)throw Error('没有未来的提醒时间，请核对日期、时点或提前量。')
            const rows=slots.map(x=>'<div><time>'+alarmStamp(x.at)+'</time><span>'+esc(leadLabel(x.lead))+'</span></div>').join('')
            forecast.innerHTML='<strong>接下来的提醒 · 北京时间</strong>'+rows+(cursor?'<small>本期 '+alarmStamp(cursor)+'，后续提醒以完成本期为准。</small>':'')+
                '<small>'+(!r?'请先选择对应事项。':hold(r)?'事项暂停中，恢复后才会提醒。':esc(mailLabel()))+'</small>'
            f.querySelector('[value=alarmSave]').disabled=!r
            return v
        }catch(err){if(e){$('#compactRule').textContent='';$('#adjustRule').open=true}forecast.innerHTML='<small class="warn">'+esc(err.message)+'</small>';f.querySelector('[value=alarmSave]').disabled=true;return null}
    }
    f.oninput=ev=>{
        if(ev.target===a.mode&&a.mode.value==='repeat'&&a.freq.value==='once')a.freq.value='daily'
        if(ev.target===a.freq&&a.freq.value==='hourly'&&$('#timeList input'))a.begin.value=$('#timeList input').value
        read()
    }
    if(!existing)$('#alarmTarget').onchange=()=>{
        if($('#alarmTarget').value==='+')return edit('',false,{hint:e.hint||'',title:e.text,after:t=>alarmEditor(t.id,null,e)})
        read()
    }
    read()
}
const leadLabel=x=>!x?'准时':x%1440===0?'提前 '+x/1440+' 天':x%60===0?'提前 '+x/60+' 小时':'提前 '+x+' 分钟'
const leadText=q=>q.advance.map(leadLabel).join('、')
function validAlarmSource(x){
    if(!x||typeof x!=='object'||Array.isArray(x)||Object.keys(x).some(k=>!['mode','kind','freq','start','end','calendar','times','advance','days','month','day','nth','weekday','untilTime','every','leap','short','select','dates','bound'].includes(k)))return false
    if(!['notify','repeat'].includes(x.mode)||!['plan','follow','due'].includes(x.kind)||!['once','hourly','daily','weekly','monthly','yearly','dates'].includes(x.freq))return false
    const kinds={times:Alarm.time,dates:Alarm.iso,days:d=>Number.isInteger(d)&&d>0&&d<=7,advance:n=>Number.isInteger(n)&&n>=0&&n<=525600}
    return Object.entries(x).every(([k,v])=>Object.hasOwn(kinds,k)?Array.isArray(v)&&v.length>0&&v.length<=180&&v.every(kinds[k]):['string','number','boolean'].includes(typeof v))
}

// In-page alerts use the same offsets as email, including reminders for tomorrow.
function dueAlerts(){
    const box=$('#dueAlarms')
    if(!box)return
    const now=Alarm.clock(),date=now.slice(0,10)
    const session=key+'.seen-alerts',due=[]
    let hidden={}
    try{hidden=JSON.parse(sessionStorage.getItem(session)||'{}')||{}}catch{}
    for(const r of list().filter(active))for(const q of alarmRules(r)){
        if(q.paused||q.exhausted)continue
        const start=[q.enabledAt||'',date+'T00:00'].sort().pop()
        if(start>now)continue
        const h=Alarm.triggers(q,start,240,now).at(-1)
        if(!h)continue
        const id=[r.id,q.id,h.at,h.when].join('/')
        if(hidden[id]!==date)due.push({id,r,q,h})
    }
    const line=({r,q,h})=>btn('open','<b>'+esc(alarmTitle(r))+'</b>　'+Alarm.kinds[q.kind]+' '+(h.when.startsWith(date)?h.when.slice(11):alarmStamp(h.when))+'　'+leadLabel(h.lead),r.id,'text')
    const content=due.length?'<div class="between"><strong>提醒 · '+due.length+'</strong><button class="mute" type="button">知道了</button></div>'+due.slice(0,3).map(line).join('')+(due.length>3?btn('alarmCentre','查看全部','','text'):''):''
    if(box.dataset.rows!==content){
        box.dataset.rows=content;box.innerHTML=content;box.hidden=!due.length
    }
    if(due.length)box.querySelector('.mute').onclick=()=>{
        const seen=Object.entries(hidden).filter(([,v])=>v===date)
        try{sessionStorage.setItem(session,JSON.stringify(Object.fromEntries([...seen,...due.slice(0,3).map(x=>[x.id,date])])))}
        catch{box.hidden=true;return}
        dueAlerts()
    }
}
