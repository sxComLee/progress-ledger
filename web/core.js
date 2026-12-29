const esc=s=>String(s??'').replace(/[&<>"']/g,t=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[t]))
const iso=d=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-'), today=()=>iso(new Date()), shift=(d,n)=>{let p=new Date(d+'T12:00');p.setDate(p.getDate()+n);return iso(p)},showdate=s=>s?s.slice(5).replace('-',' 月 ')+' 日':'',fmt=s=>showdate(s)+' 周'+'日一二三四五六'[new Date(s+'T12:00').getDay()]
const states=['收件箱','进行中','已安排','等反馈','待确认','已完成','已暂停'], colors=['#34856a','#bd8250','#617cb3','#8967ab','#5b838d','#b56468','#9d8c49']
const uid=()=>crypto.randomUUID?.()||'x'+Date.now()+''+Math.random().toString().slice(2)
let data=structuredClone(seed),view='changes',area='',sub='',filter='',query='',chosen=today(),storage=true,notice='',toastId,undo=null,focusid='',rawAt=null, lastTouch=""
// Ledger snapshots stay v2. An inbox is only persisted alongside an explicit save.
function validInbox(rows){
    return Array.isArray(rows)&&rows.every(e=>e&&typeof e.id==='string'&&/^[a-f0-9]{28}$/.test(e.id)&&
        ['at','source','text','thread','evidence','kind','by','ref'].every(k=>typeof e[k]==='string')&&
        ['project','hint','next','blocker','status','date','reason','question','context'].every(k=>e[k]==null||typeof e[k]==='string')&&
        (e.kind!=='reminder'||validAlarmSource(e.reminder))&&
        (!e.status||['进行中','等反馈'].includes(e.status))&&(!e.date||/^\d{4}-\d\d-\d\d$/.test(e.date)))&&
        new Set(rows.map(e=>e.id)).size===rows.length
}
function validExtras(o){
    const opt=(a,fn)=>a===undefined||Array.isArray(a)&&a.every(fn)
    return (o.inbox===undefined||validInbox(o.inbox))&&
        opt(o.aliases,x=>x&&typeof x.name==='string'&&typeof x.pid==='string')&&
        opt(o.projectLogs,x=>x&&['id','area','sub','at','summary'].every(k=>typeof x[k]==='string')&&
            Array.isArray(x.events)&&x.events.every(e=>typeof e==='string'))
}
function valid(o){const texts=['area','sub','title','state','goal','fact','block','act','src','date','time','review','owner','checkpoint','link','apple']
return o?.v===2&&o.edition===seed.edition&&validDecisions(o)&&validExtras(o)&&(!o.directions||Array.isArray(o.directions)&&o.directions.every(d=>d&&typeof d.name==="string"&&typeof d.goal==="string"))&&Array.isArray(o.items)&&o.items.length>0&&o.items.length<5000&&new Set(o.items.map(r=>r.id)).size===o.items.length&&o.items.every(r=>r&&validAlarms(r)&&(r.longGoal===undefined||typeof r.longGoal==='string')&&(r.reviewReady===undefined||typeof r.reviewReady==='boolean')&&typeof r.id==='string'&&/^[A-Za-z0-9_-]+$/.test(r.id)&&texts.every(k=>typeof r[k]==='string')&&r.area.trim()&&r.sub.trim()&&r.title.trim()&&(!r.time||r.date)&&states.includes(r.state)&&(!r.time||/^([01]\d|2[0-3]):[0-5]\d$/.test(r.time))&&(!r.date||/^\d{4}-\d{2}-\d{2}$/.test(r.date)&&!isNaN(Date.parse(r.date)))&&Array.isArray(r.steps)&&r.steps.every(t=>typeof t.label==='string'&&typeof t.done==='boolean')&&Array.isArray(r.history)&&r.history.every(x=>Array.isArray(x)&&x.length>=3&&x.every(a=>typeof a==='string'))&&Array.isArray(r.notes)&&r.notes.every(x=>x&&['obs','cause','rule','scope','test','when'].every(k=>typeof x[k]==='string')&&typeof x.keep==='boolean'))}
if(!database)try{rawAt=localStorage.getItem(key);if(rawAt){let obj=JSON.parse(rawAt);if(!valid(obj))throw Error();data=obj}}catch{storage=false;notice='浏览器存储不可用或旧数据无法解析。当前只在内存操作，请导出备份。'}
const list=()=>data.items,find=id=>list().find(r=>r.id===id),uniq=l=>Array.from(new Set(l)),areas=()=>uniq(list().map(r=>r.area)),cnt=(l,f)=>l.filter(f).length,done=r=>r.state==='已完成',hold=r=>r.state==='已暂停',wait=r=>['待确认','等反馈'].includes(r.state),active=r=>!done(r)&&!hold(r),later=r=>r.review&&!r.reviewReady&&!done(r)&&!hold(r)&&!r.notes.length,need=r=>r.review&&!later(r)&&(r.reviewReady||!r.notes.length||r.notes.some(n=>!n.keep))&&!hold(r),stepCount=r=>r.steps.filter(t=>t.done).length,adm=r=>r.notes.some(n=>n.keep)
function btn(a,t,id='',cls='sub'){return '<button type="button" class="'+cls+'" data-a="'+a+'" data-id="'+esc(id)+'">'+t+'</button>'}
function toast(t){clearTimeout(toastId);$('#tip').textContent=t;toastId=setTimeout(()=>$('#tip').textContent='',3200)}
async function commit(next,msg,restoring=false){
const previous=data,undoing=next===undo
if(next?.inbox!==undefined&&!validInbox(next.inbox)){alert('收件格式异常，当前记录已保留。');return false}
const rows=knownInbox(next.inbox)
if(rows.length)next={...next,inbox:rows}
if(!restoring&&!undoing){moveAlarms(previous,next);markApproved(previous,next)}
if(!valid(next)){alert('数据格式有误，本次未保存。');return false}
if(database){
    try{await ledgerStore.save(previous,next,restoring);rawAt=JSON.stringify(next)}
    catch(err){alert(err.message);return false}
}else try{if(storage){if(localStorage.getItem(key)!==rawAt){alert('另一个窗口已更新，请先保留输入内容，再刷新本页。');return false}
let out=JSON.stringify(next);localStorage.setItem(key,out);rawAt=out}}
catch{storage=false;notice='无法写入浏览器，请立即导出备份。'}
lastReview=null;undo=data;data=next;
if(storage&&readEnabled()){if(database)updateStatus();else queueReadback(previous,next,restoring)}
feed=mergedPacket(feed);lastTouch="";pane.close();render();dueAlerts()
if(storage&&readEnabled())try{noticeCommit(restoring)}catch{setMailState('邮件未同步 · 请检查本机存储')}
toast(storage?msg:'当前为临时保存，请导出备份');return true}
async function change(id,op,msg){let d=structuredClone(data);op(d.items.find(r=>r.id===id));let ok=await commit(d,msg);if(ok)lastTouch=id;return ok}
function select(name,opts,x){return '<select aria-label="'+esc(name)+'" name="'+esc(name)+'">'+opts.map(v=>'<option value="'+esc(v)+'" '+(x===v?'selected':'')+'>'+esc(v||'全部状态')+'</option>').join('')+'</select>'}
function pop(head,body,tail='',save){
pane.innerHTML='<form><div class="head between"><b>'+esc(head)+'</b>'+'<button type="button" data-a="close" aria-label="关闭">'+icon('close')+'</button>'+'</div><article>'+body+'</article>'+(tail?'<div class="tailbtn row">'+tail+'</div>':'')+'</form>'
if(!pane.open)pane.showModal();pane.scrollTop=0; pane.setAttribute("aria-label",head)
pane.querySelector('form').onsubmit=e=>{e.preventDefault();if(save)save(Object.fromEntries(new FormData(e.target)),e.submitter?.value)}
}
const field=(k,t,v='',type='text',req=false)=>'<label>'+esc(t)+(type==='area'?'<textarea rows="3"':'<input type="'+type+'" value="'+esc(v)+'"')+' name="'+k+'" '+(req?'required ':'')+(['area','sub'].includes(k)?'list="opt'+k+'"':'')+'>'+(type==='area'?esc(v)+'</textarea>':'')+'</label>'
const savebtn=(t,v='ok')=>'<button class="fill" type="submit" value="'+v+'">'+t+'</button>'
function anchor(r){
try{let url=new URL(r.link);if(['https:','http:'].includes(url.protocol)||url.protocol==='file:'&&!url.host&&url.pathname.startsWith('/'))return '<a href="'+esc(url.href)+'" target="_blank" rel="noopener noreferrer">原始材料 ↗</a>'}catch{}return ''}
