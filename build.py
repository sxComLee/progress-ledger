"""Compose an offline review UI. Defaults to a self-contained fictional workspace."""
from pathlib import Path
import os,sys
import turn
import json,re,shutil,subprocess
WEB=Path(__file__).resolve().parent/'web'
def render(root,seed,goals,channel,feed,filename,reader=None):
    if not re.fullmatch(r'[a-z0-9_-]+',channel) or not re.fullmatch(r'[\w/-]+\.js',feed):raise ValueError('unsafe output')
    def js(o):return json.dumps(o,ensure_ascii=False).replace('<','\\u003c')
    def read(name):return (WEB/name).read_text()
    files=['alarm','core','ui','areas','week','editor','capture','journal','review','sections','corrections','revisions','changes','readback','calendar','export','reminders','notice-mail','events']
    files.insert(-1,'outcomes')
    files.insert(0,'sqlite')
    parts=[read(n+'.js') for n in files]
    parts[files.index('changes')]=parts[files.index('changes')].replace('/*CHANNEL*/',channel).replace('/*FEED*/',feed)
    info=None
    if reader and (reader/'readback.json').is_file() and seed['edition']=='personal' and not seed.get('replay'):
        policy=json.loads((reader/'readback.json').read_text())
        if policy.get('enabled') and policy.get('channel')==channel:
            profile=json.loads((reader/'profile.json').read_text())
            if profile['channel']!=channel:raise ValueError('readback workspace mismatch')
            info=dict(page=policy['page'],channel=channel,projects=profile['projects'],baseline=policy.get('baseline',{}))
    parts[files.index('readback')]=parts[files.index('readback')].replace('/*READBACK*/null',js(info))
    local=None
    if info and (reader/'ledger.json').is_file():
        local=json.loads((reader/'ledger.json').read_text())
        if local.get('v')!=1 or local.get('channel')!=channel or not re.fullmatch('[a-f0-9]{32}',local.get('instance','')):
            raise ValueError('database identity mismatch')
        local=dict(instance=local['instance'],page=info['page'])
    parts[files.index('sqlite')]=parts[files.index('sqlite')].replace('/*LEDGER*/null',js(local))
    cards=None
    if info and (reader/'objectives.json').is_file():
        cards=json.loads((reader/'objectives.json').read_text())
        if cards.get('channel')!=channel or cards.get('v')!=1 or any(info['projects'].get(k)!=c['name'] for k,c in cards['cards'].items()):
            raise ValueError('result catalog mismatch')
    parts[files.index('outcomes')]=parts[files.index('outcomes')].replace('/*OBJECTIVES*/null',js(cards))
    app='const proposals='+js(goals)+'\n'+'\n'.join(parts)
    html=read('template.html').replace('/*NAME*/','轮次确认').replace('/*KEY*/','progress-turn.'+channel+'.v1')
    html=html.replace('/*CSS*/',read('ui.css')+'\n'+read('reminders.css')+'\n'+read('outcomes.css')).replace('/*APP*/',app).replace('/*DATA*/',js(seed))
    if shutil.which('node'):
        subprocess.run(['node','--check'],input=html.split('<script>')[1].split('</script>')[0],text=True,check=True)
    (root/filename).write_text(html,encoding='utf8')

def example():
    projects=[('创刊号','独立出版','核对样张','作者独立核对样张','已寄出样书，等作者反馈。'),
              ('香草种植','阳台园艺','检查发芽率','比较两批种子','两批均已播种。'),
              ('种子交换','阳台园艺','复核交换清单','交付双方确认的清单','清单已送达。')]
    items=[]
    for i,(sub,area,title,goal,fact) in enumerate(projects):
        items.append(dict(id='s'+str(i),area=area,sub=sub,title=title,goal=goal,fact=fact,src='虚构样本',
            state='待确认',owner='我',date='',time='',review='',act='等待核实。',block='',checkpoint='',
            steps=[],history=[],notes=[],link='',apple=''))
    return dict(v=2,edition='sample',items=items)

def workspace(root,seed,channel,goals=None,ids=None,install=False):
    root=root.resolve()
    root.mkdir(mode=0o700,exist_ok=True,parents=True)
    folder=root/'data'
    folder.mkdir(mode=0o700,exist_ok=True)
    profile=folder/'profile.json'
    if not profile.exists():
        projects={r['id']:r['sub'] for r in seed['items'] if ids is None or r['id'] in ids}
        cfg=dict(channel=channel,projects=projects,roots={str(root):list(projects)})
        turn.atomic(profile,turn.encode(cfg))
    elif json.loads(profile.read_text())['channel']!=channel:
        raise ValueError('Different workspace, refusing to mix data')
    render(root,seed,goals or {},channel,'data/feed.js','index.html')
    turn.refresh(folder)
    if install:
        # Only a new opt-in example workspace. Do not replace any existing hook definitions.
        files={'.codex/hooks.json':'codex','.agents/hooks.json':'antigravity'}
        definitions=turn.templates(folder)
        if any((root/f).exists() for f in files):raise FileExistsError('Existing hooks, refusing to overwrite')
        for f,host in files.items():
            path=root/f
            path.parent.mkdir(mode=0o700,exist_ok=True)
            with path.open('x',encoding='utf8') as stream:
                json.dump(definitions[host],stream,ensure_ascii=False,indent=2)
    return folder

def replay(folder,host,ordinal,user,rows):
    """Fixtures only. Never start a user session or connect to a model."""
    if host=='codex':
        start=dict(cwd=str(folder.parent),hook_event_name='UserPromptSubmit',session_id='example-'+str(ordinal),turn_id=str(ordinal),prompt=user)
        end=dict(start,hook_event_name='Stop',last_assistant_message='Example response.')
    elif host=='antigravity':
        start=dict(cwd=str(folder.parent),hookEventName='PreInvocation',conversationId='example-'+str(ordinal),invocationNum=0,initialNumSteps=ordinal,lastUserInput=user)
        end=dict(start,hookEventName='Stop',terminationReason='NO_TOOL_CALL',fullyIdle=True,executionNum=0)
    else:raise ValueError('Unknown fixture')
    msg=turn.hook(folder,host,start)
    if not msg:return
    if rows is not None:
        obj={'v':1,'changes':rows}
        if host=='codex':
            ticket=re.search(r"([0-9a-f]{24}) <<'PROGRESS_JSON'",turn.encode(msg))[1]
            turn.propose(folder,ticket,obj)
        else:
            header,_,end_marker=msg['injectSteps'][0]['systemMessage']['systemMessage'].splitlines()[-3:]
            line=turn.encode(obj)
            tool=dict(name='run_command',args={'CommandLine':'\n'.join([header,line,end_marker])})
            turn.hook(folder,host,dict(start,hookEventName='PostToolUse',toolCall=tool,result=line))
    turn.hook(folder,host,end)

def demo(root):
    from datetime import date,timedelta
    folder=workspace(root,dict(example(),replay=True),'example-replay')
    for n,(pid,host,text,kind,summary) in enumerate([
        ('s0','codex','她说很好','feedback','收到样张好评，尚无独立核对记录。'),
        ('s1','antigravity','明天进行','schedule','把发芽率检查移到明天。'),
        ('s2','codex','符合预期','accept','本人认可交换清单，待确认本轮范围。')]):
        row=dict(project=pid,by='user',summary=summary,evidence=text,kind=kind)
        if kind=='schedule':row['date']=str(date.today()+timedelta(days=1))
        replay(folder,host,n+1,text,[row])
    replay(folder,'antigravity',4,'如果有人说符合预期，可不可以算完成？',None)

if __name__=='__main__':
    import argparse
    os.umask(0o077)
    cli=argparse.ArgumentParser()
    cli.add_argument('--trial',type=Path,help='Create a new fictional workspace WITH project hooks')
    args=cli.parse_args()
    if args.trial:
        if args.trial.exists() and any(args.trial.iterdir()):cli.error('Use a new, empty trial folder')
        workspace(args.trial,example(),'example-trial',install=True)
    else:demo(WEB.parent/'example')
