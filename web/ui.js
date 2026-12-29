const art={inTray:'M3 13l3-8h12l3 8v6H3zM3 13h5l1.5 3h5l1.5-3h5',
  book:'M5 20.5h14.2V3H6.7A2.7 2.7 0 0 0 4 5.7v12.6a2.2 2.2 0 0 0 2.2 2.2M4 18.8a2.5 2.5 0 0 1 2.5-2.4h12.7M9 3v13',
  find:'M17.6 10.5a7.1 7.1 0 1 0-14.2 0 7.1 7.1 0 1 0 14.2 0M16 16l5 5',
  sun:'M16.4 12a4.4 4.4 0 1 0-8.8 0 4.4 4.4 0 0 0 8.8 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5',
  list:'M8.5 5.5h12m-12 6.5h12m-12 6.5h12M3.5 5.5H4m-.5 6.5H4m-.5 6.5H4',
  cal:'M5.2 4.5h13.6a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5.2a2 2 0 0 1-2-2v-12a2 2 0 0 1 2-2zM8 2.5v4m8-4v4M3.5 9.5h17M8 13.5h1m3 0h1m-5 3h1m3 0h1',
  checked:'M21 12a9 9 0 1 1-9-9 9 9 0 0 1 9 9M8 12l2.8 2.8 5.4-5.6',
  history:'M3.3 9a9 9 0 1 1 .5 7M3 4.3v5h5M12 7.8v4.6l3 1.9',
  folder:'M3 18V6a1.6 1.6 0 0 1 1.6-1.6H10l2.5 3H20A1.4 1.4 0 0 1 21.4 9v9a1.6 1.6 0 0 1-1.6 1.6H4.6A1.6 1.6 0 0 1 3 18z',
  plus:'M5 12h14M12 5v14',close:'M6 6l12 12M18 6L6 18',
  pen:'M4 16l-.7 4.7L8 20l12.4-12.4a2 2 0 0 0 0-2.8l-1.2-1.2a2 2 0 0 0-2.8 0L4 16zm10-10 4 4',
  enter:'M20 5v10H5m5-5-5 5 5 5',menu:'M3 5.5h18m-18 6.5h18m-18 6.5h18',
  chevron:'M9 5l7 7-7 7',down:'M6 9l6 6 6-6',
  data:'M12 2.8v12m-4-4 4 4 4-4M4 14v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4',
  clock:'M21 12a9 9 0 1 1-9-9 9 9 0 0 1 9 9M12 7v5l3 2',
  undo:'M9 5l-5 5 5 5M4 10h11a5 5 0 0 1 5 5v4',
  pause:'M8 5v14m8-14v14',line:'M6 12h12'
}
const icon=k=>'<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+art[k]+'"/></svg>'
const demo=seed.edition==='sample'
const names={changes:'待确认',home:'今天',all:'全部事项',map:'领域总览',day:'日程',done:'已完成',rev:'待复盘',lib:'经验库',recent:'最近记录',wait:'等反馈',act:'待我处理',pause:'已暂停',inbox:'收件箱'}
const mine=r=>!r.planned&&(!r.date||r.date<=today())&&(r.state==='待确认'||r.owner==='我'&&(r.state==='进行中'||r.state==='已安排'&&r.date))
const pending=r=>!r.planned&&r.state==='等反馈'&&(!r.date||r.date<=today())
const filters={act:mine,wait:pending,done,pause:hold,inbox:r=>r.state==='收件箱',rev:need,lib:adm,area:r=>r.area===area}
function go(v,a=''){
    view=v;area=a;query=filter=sub='';focusid=false
    $('#search').value='';$('#rail').classList.remove('show');render();window.scrollTo(0,0)
}
let folded=true
function paintNav(){
    const item=(id,k,n)=>btn('go',icon(k)+names[id]+(n?'<small>'+n+'</small>':''),id,view===id&&!query?'on':'')
    $('#nav').innerHTML=(board.enabled?item('okr','sun',board.pending().length)+item('portfolio','folder',board.projects().length)+item('changes','inTray',feed.changes.length)+'<div class="break"></div>':item('changes','inTray',bundles().length))+item('home',board.enabled?'clock':'sun')+item('all','list')+item('day','cal')+item('done','checked')+
        '<div class="break"></div>'+item('rev','history',cnt(list(),need))+item('lib','book')+item('recent','clock')+
        '<div class="folderHead">'+btn('fold',icon(folded?'chevron':'down')+'领域','','')+btn('go','总览','map',view==='map'?'on':'')+'</div>'+
        (folded?'':areas().map(a=>btn('area',icon('folder')+esc(a),a,area===a&&!query?'on':'')).join(''))
    $('#nav [data-a=fold]').setAttribute('aria-expanded',String(!folded))
}
function initFrame(){
    $('#brand').innerHTML='<svg viewBox="0 0 28 28" width="26" height="26" aria-hidden="true"><rect x="3" y="2" width="22" height="24" rx="5" fill="#24272a"/><path d="M9 2v24" stroke="white" stroke-width="1.5"/><path d="m12.5 14 2.5 2.5 5-6" stroke="white" fill="none" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>进展簿'
    document.body.classList.toggle('sample',demo)
    $('#version').textContent=demo?'虚构示例':seed.replay?'本机回放':'本机版'
    $('.menu').innerHTML=icon('menu');$('#glass').innerHTML=icon('find')
    $('.tools').innerHTML=btn('new',icon('plus')+'新建','','create')+'<button type="button" class="mobileOnly" aria-label="搜索" data-a="find">'+icon('find')+'</button>'
    $('.railFoot').innerHTML=btn('alarmCentre',icon('clock')+'提醒与邮件','','')+btn('more',icon('data')+'数据与导出','','')+'<small>'+(demo?'虚构示例 · 独立保存':seed.replay?'回放 · 未连接实时钩子':'仅保存在本机')+'</small>'
}
const badge=s=>'<span class="stat s'+states.indexOf(s)+'">'+esc(s)+'</span>'
const dateLabel=s=>s===today()?'今天':s===shift(today(),1)?'明天':s?(s.slice(0,4)===today().slice(0,4)?'':s.slice(0,4)+'年')+(+s.slice(5,7))+'月'+(+s.slice(8))+'日':''
function progress(r){
    let n=stepCount(r),m=r.steps.length
    if(done(r))return '<span class="progress complete">'+icon('checked')+'</span>'
    if(hold(r))return '<span class="progress">'+icon('pause')+'</span>'
    let a=m?'核验 '+n+' / '+m+' 步':'未设置核验步骤'
    return '<span class="progress" role="img" title="'+a+'" aria-label="'+a+'"><svg width="17" height="17" viewBox="0 0 20 20"><circle cx="10" cy="10" r="8" fill="none" stroke="#d0d3d6" stroke-width="1.7"/><circle cx="10" cy="10" r="8" fill="none" stroke="currentColor" stroke-width="1.9" stroke-dasharray="'+(m?50.27*n/m:0)+' 51" transform="rotate(-90 10 10)"/></svg></span>'
}
function task(r){
    const update=latest(r)
    const second=hold(r)?r.block:done(r)?r.fact: r.block||r.act||r.fact
    let line=update&&update[1]==='采用经验'?r.act:update&&['收到反馈','本人验收','补充记录','工具报告','进展变更','范围决定','待核实'].includes(update[1])?
        update[3]+(done(r)||second===update[3]?'':' · '+second):second
    const found=matchedEvent(r)
    if(found)line=found[3]+' · '+found[4]
    const meta=r.date&&active(r)?dateLabel(r.date)+(r.time?' '+r.time:''):''
    const status=view==='home'&&!query?(pending(r)?r.owner:r.state==='进行中'&&meta?meta:r.state):r.state
    return btn('open',progress(r)+'<strong>'+esc(r.sub)+'</strong><span class="bodytext"><span>'+esc(r.title)+'</span><small>'+esc(line)+'</small></span><span class="end">'+(pending(r)&&view==='home'&&!query?'<small>'+esc(status)+'</small>':badge(status))+(meta&&meta!==status?'<small>'+esc(meta)+'</small>':'')+'</span>',r.id,'task')
}
const empty=t=>'<p class="empty">'+esc(t)+'</p>'
function group(arr,title=''){
    if(!arr.length)return ''
    let head=title?'<h2 class="groupHead">'+esc(title)+' <small>'+arr.length+'</small></h2>':''
    return head+'<div class="group">'+arr.map(task).join('')+'</div>'
}
const byArea=l=>areas().map(a=>group(l.filter(r=>r.area===a),a)).join('')
function searchable(r){
    return [r.area,r.sub,r.title,r.longGoal||'',r.fact,r.src,r.act,r.block,r.goal,r.review,r.checkpoint,r.owner,r.apple,...r.steps.map(t=>t.label),...r.notes.flatMap(n=>[n.rule,n.obs,n.scope,n.test,n.cause]),...r.history.flat(),...savedOutline(r)].join(' ').toLowerCase()
}
function render(){
    if(view==='area'&&!areas().includes(area)){view='home';area='';sub=''}
    paintNav()
    const all=list(),l=all.filter(filters[view]||(()=>true)),opts=uniq(l.map(r=>r.sub))
    if(!opts.includes(sub))sub=''
    let h='',todayDate=today()
    $('#heading').textContent=query?'搜索结果':area||names[view]
    $('#summary').textContent=query?'':view==='home'?(+todayDate.slice(5,7))+'月'+(+todayDate.slice(8))+'日　周'+'日一二三四五六'[new Date(todayDate+'T12:00').getDay()]:view==='all'?areas().length+' 个领域 · '+uniq(all.map(r=>r.area+'/'+r.sub)).length+' 个小类 · '+all.length+' 项':''
    $('#heading').classList.toggle('long',view!=='home'||!!query)
    $('#alert').innerHTML=notice?'<p class="notice">'+esc(notice)+'</p>':''
    $('#composer').hidden=!!query||view!=='home';syncFocus()
    if(!query&&board.views.includes(view)){
        h=board.page(view)
    }else if(view==='changes'&&!query){
        const groups=bundles(),known=groups.filter(g=>g.pid&&g.priority<4).length,unknown=groups.filter(g=>!g.pid).length
        $('#summary').textContent=[known?known+' 组需核对':'',unknown?unknown+' 组待选项目':''].filter(Boolean).join(' · ')
        h=(board.enabled?board.inboxHeader():'')+changePage(groups)
    }else if(query){
        const hits=all.filter(r=>searchable(r).includes(query.toLowerCase()))
        h='<div class="between"><span>“'+esc(query)+'” · '+hits.length+' 项</span><div>'+btn('capture','用这句记进展',query,'text')+btn('clear','清除')+'</div></div>'+byArea(hits)
    }else if(view==='home'){
        h=recentList(1)+dayAlarms(alarmDay())+ (group(all.filter(mine),'待我处理')||empty('今天没有待处理的事项。'))+group(all.filter(pending),'等反馈')
    }else if(view==='map')h=overview()
    else if(view==='day')h=cal()
    else if(view==='rev'||view==='lib')h=reviews(l)
    else if(view==='recent')h=(projectHistory()+recentList())||empty('还没有新记录。在「今天」记下一句进展。')
    else{
        if(view==='area')h+=areaGoal(area)
        if(view==='all'||view==='area')h+='<div class="bar">'+select('筛选状态',['',...states],filter)+
            (view==='area'?select('筛选小类',['',...opts],sub).replace('全部状态','全部小类'):'')+
            btn('unstuck','只看卡点','','sub '+(focusid?'on':''))+(view==='all'?btn('go','按领域看目标','map','text push'):'')+'</div>'
        const filtered=l.filter(r=>(!filter||r.state===filter)&&(!sub||r.sub===sub)&&(!focusid||active(r)&&r.state!=='收件箱'&&r.block))
        h+=(area?group(filtered):byArea(filtered))||empty('没有符合条件的事项。')
    }
    $('#content').innerHTML=h
}
