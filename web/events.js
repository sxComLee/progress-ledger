function focusSearch(){
    if(window.matchMedia('(max-width:870px)').matches)$('#rail').classList.add('show')
    $('#search').focus();$('#search').select()
}
$('#search').oninput=e=>{query=e.target.value.trim();render()}
$('#search').onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing)$('#rail').classList.remove('show')}
document.addEventListener('keydown',e=>{
    if(pane.open||e.isComposing)return
    if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){e.preventDefault();focusSearch()}
    if(e.key==='Escape')$('#rail').classList.remove('show')
})
document.addEventListener('change',async e=>{
    const z=e.target
    if(z.name==='筛选状态'){filter=z.value;render()}
    if(z.name==='筛选小类'){sub=z.value;render()}
    if(z.hasAttribute('data-step')){
        const id=z.dataset.for,pos=pane.scrollTop,checked=z.checked
        if(await change(id,r=>{
            const t=r.steps[Number(z.dataset.step)]
            t.done=checked;r.history.push([today(),checked?'核验完成':'重新打开',t.label])
        },'步骤已更新')){
            detail(id,pos);pane.querySelector('[data-step]').closest('details').open=true;pane.scrollTop=pos
        }else z.checked=!checked
    }
})
document.onclick=async e=>{
    const b=e.target.closest('[data-a]')
    if(!e.target.closest('#rail,.menu'))$('#rail').classList.remove('show')
    if(!b)return
    const k=b.dataset.a,id=b.dataset.id||'', [x,y,z]=id.split(':')
    if(k==='okr')return board.act(id)
    if(['alarmCentre','alarmAdd','alarmEdit','alarmFinish','alarmSkip','alarmPause','alarmRemove'].includes(k))return alarmAction(k,x,Number(y))
    switch(k){
    case 'agentView':agentPanel(id);break
    case 'amend':case 'annotate':case 'fixLog':case 'noteLog':amend(x,Number(y),k.endsWith('Log'),['annotate','noteLog'].includes(k));break
    case 'adoptSaved':adoptSaved(x,y);break
    case 'inspect':inspectChange(id);break
    case 'acceptChange':applySimple(id);break
    case 'skipChange':recordDecision(id,'skip');break
    case 'reopen':reopenDecision(id);break
    case 'reloadFeed':readFeed();break
    case 'direction':editGoal(id);break
    case 'quick':quick(id);break
    case 'capture':capture(id);break
    case 'erase':capture('');break
    case 'morePicks':showAll=true;paintPicks();break
    case 'pick':preview(id,$('#phrase').value.trim(),true);break
    case 'drill':{const r=find(id);go('area',r.area);sub=r.sub;render();break}
    case 'menu':$('#rail').classList.toggle('show');break
    case 'fold':folded=!folded;paintNav();break
    case 'record':detail(x,0,Number(y));break
    case 'latest':detail(id,0,-2);break
    case 'find':focusSearch();break
    case 'close':pane.close();break
    case 'go':go(id);break
    case 'area':go('area',id);break
    case 'new':edit();break
    case 'edit':edit(id);break
    case 'dupe':edit(id,true);break
    case 'open':detail(id);break
    case 'review':review(id);break
    case 'note':review(x,Number(y));break
    case 'targets':targets(x,Number(y));break
    case 'use':use(x,Number(y),z);break
    case 'unkeep':change(x,r=>{r.notes[y].keep=false;r.history.push([today(),'退回草稿',r.notes[y].rule])},'已退回');break
    case 'unstuck':focusid=!focusid;render();break
    case 'clear':query='';$('#search').value='';render();break
    case 'date':chosen=id;render();break
    case 'today':chosen=today();render();break
    case 'next':case 'prev':chosen=shift(chosen,k==='next'?7:-7);render();break
    case 'more':more();break
    case 'backup':backup();break
    case 'delta':backup(true);break
    case 'routing':routing();break
    case 'ics':calendarFile();break
    case 'import':$('#restore').click();break
    case 'md':case 'book':download((k==='md'?'进展与复盘':'经验库')+(demo?'-虚构':'-个人')+'-'+today()+'.md',markdown(k==='book'),'text/markdown');break
    case 'undo':if(undo&&await commit(undo,'已撤销最近一次保存')){undo=null;if(id&&find(id))detail(id)}break
    }
}
function startView(){
feed=database?mergedPacket(feed):initialPacket(feed)
board.init()
initFrame();initCapture();render();initReadback();initNotices()

readFeed()
if(!seed.replay){
    setInterval(()=>{if(!document.hidden)readFeed()},5000)
    document.addEventListener('visibilitychange',()=>{if(!document.hidden)readFeed()})
}
}
if(database)void ledgerStore.start(startView)
else startView()
