"""Fictional end-to-end capture. No model, network, hooks or changes to existing folders."""
from pathlib import Path
import json
import os
import secrets

import build
import turn
from host_client import HostTurn, send


def fixture(work, source='garden', label='花园助手', *, replay=True):
    """Create a standalone workspace. Refuse even an existing empty directory or symlink."""
    work = Path(work)
    work.mkdir(mode=0o700, exist_ok=False)
    work = work.resolve()
    channel = 'adapter-' + secrets.token_hex(8)
    data = build.workspace(work, dict(build.example(), replay=replay), channel)
    cfg = json.loads((data/'profile.json').read_text())
    cfg['adapters'] = {source:label}
    turn.atomic(data/'profile.json',turn.encode(cfg))
    return data


def run(work, source='garden', label='花园助手'):
    data = fixture(work, source, label)
    work = data.parent
    base = dict(cwd=work,workspaces=[work],session='sample',root=True)
    msg = '她说样张很好，还没有自己核完。'
    proposal = dict(v=1,changes=[dict(kind='feedback',by='user',project='s0',
                        evidence=msg,summary='收到好评，独立核对仍待确认。')])
    flow = HostTurn(data, source, turn_id='first', **base)
    context = flow.begin(msg)
    turn.require('progress_propose' in context and flow._ticket not in context)
    turn.require(flow.progress_propose(proposal)=={'staged':1})
    turn.require(not json.loads((data/'state.json').read_text())['events'])
    # A duplicate end notification cannot publish the same message twice.
    duplicate = dict(flow._base, event='end', status='completed', ticket=flow._ticket)
    turn.require(flow.end('completed')=={'queued':1})
    turn.require(send(data, source, duplicate)=={})
    for key,status in [('no-report','completed'),('withdrawn','cancelled')]:
        flow = HostTurn(data, source, turn_id=key, **base)
        turn.require(bool(flow.begin(msg)))
        if status=='cancelled':
            turn.require(flow.progress_propose(proposal)=={'staged':1})
        turn.require(flow.end(status)=={'queued':0})
    state = json.loads((data/'state.json').read_text())
    turn.require(not state['active'] and len(state['events'])==1
                 and state['events'][0]['source']==label)
    return data


if __name__=='__main__':
    os.umask(0o077)
    dest=Path(__file__).parent/'adapter-example'
    try:
        run(dest)
        print(dest/'index.html')
    except FileExistsError:
        raise SystemExit('目标目录已存在，请使用 setup_local.py demo 并指定新目录。')
