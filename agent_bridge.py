"""JSON on stdin for trusted, local host adapters. Only proposal contents come from the model."""
from pathlib import Path
import json,os,re,sys
import turn

def handle(folder, source, event):
    require=turn.require
    require(isinstance(event,dict))
    required={'event','session','turn','cwd','workspaces','root'}
    name=event.get('event')
    extra={'begin':{'prompt'},'select':{'ticket','selection'},'propose':{'ticket','proposal'},'end':{'ticket','status'}}
    require(type(name) is str and name in extra and set(event)==required|extra[name])
    if event['root'] is not True:return {}
    require(type(source) is str and source not in turn.HOSTS and re.fullmatch(r'[a-z][a-z0-9_-]{0,35}',source))
    profile=json.loads((folder/'profile.json').read_text())
    label=profile.get('adapters',{}).get(source)
    require(type(label) is str and re.fullmatch(r'[\w -]{1,48}',label) and
            label.casefold() not in {title.casefold() for title in ('Antigravity','Codex','__proto__','constructor','prototype')})
    require(type(event['workspaces']) is list and bool(event['workspaces']))
    cfg=turn.allowed(folder,event['cwd'],event['workspaces'])
    if not cfg or 'isolated' in cfg:return {}
    dirs=turn.workspace_dirs(event['cwd'],event['workspaces'])
    if not any(dirs[0].is_relative_to(p) for p in dirs[1:]) or not all(p.is_dir() for p in dirs):return {}
    host='adapter/'+source
    require(sum(str(x).casefold()==label.casefold() for x in profile['adapters'].values())==1)
    turn.TITLE[host]=label
    for k in ['session','turn']:require(type(event[k]) is str and 0<len(event[k])<=190)
    key=turn.digest(host,event['session'],event['turn'],str(dirs[0]),sorted(map(str,dirs[1:])))
    user=event.get('prompt','')
    meta=(key,key,turn.digest(host,event['session']),name=='begin',user,name)
    staged=None
    with turn.locked(folder) as state:
        slot=state['active'].get(key)
        if name=='begin':
            require(type(user) is str and user.strip())
            if slot or key in state['closed']:return {}
            return turn.start_turn(folder,state,cfg,host,meta,event)
        if not slot:return {}
        require(slot['ticket']==event['ticket'] and slot['host']==host and
                slot['root']==cfg['root'] and slot['channel']==cfg['channel'])
        if name=='select':return turn.select_for(folder,slot,event['selection'],event)
        if name=='propose':
            proposal=event['proposal']
            staged=turn.stage(slot,proposal if len(turn.encode(proposal).encode())<=16384 else None)
        else:
            # Only an explicit successful end event can commit.
            n=len(state['events'])
            turn.finish(state,cfg,host,meta,event)
            added=len(state['events'])-n
    if name=='propose':
        # Check after unlocking, so a rejected proposal can be counted safely.
        require(staged is not None)
        return dict(staged=len(staged))
    turn.refresh(folder)
    return dict(queued=added)

if __name__=='__main__':
    os.umask(0o077)
    try:
        turn.require(len(sys.argv)==3)
        raw=sys.stdin.buffer.read(1048577)
        turn.require(len(raw)<=1048576)
        print(turn.encode(handle(Path(sys.argv[1]).resolve(),sys.argv[2],json.loads(raw))))
    except (ValueError,TypeError,KeyError,OSError,RuntimeError,OverflowError,AttributeError):
        print('{}')
        sys.exit(1)
