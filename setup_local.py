"""Prepare or inspect a new local sample workspace. Never mount a user or project hook."""
import argparse
import json
import os
from pathlib import Path
import re
import sys

import demo_adapter
from host_client import command,tool_schema
import turn


def valid_source(source,label):
    turn.require(source not in turn.HOSTS and re.fullmatch(r'[a-z][a-z0-9_-]{0,35}',source))
    turn.require(re.fullmatch(r'[\w -]{1,48}',label) and turn.short(label,48)==label)
    turn.require(label.casefold() not in {'codex','antigravity','__proto__','constructor','prototype'})


def descriptor(data,source):
    return {
        'version':1,
        'source':source,
        'command':command(data,source),
        'events':['begin','propose','end'],
        'tool':tool_schema(),
    }


def init(root,source='garden',label='花园助手',demo=False):
    valid_source(source,label)
    make = demo_adapter.run if demo else demo_adapter.fixture
    data = make(root,source,label) if demo else make(root,source,label,replay=False)
    with (data.parent/'adapter.json').open('x',encoding='utf-8') as out:
        json.dump(descriptor(data,source),out,ensure_ascii=False,indent=2)
        out.write('\n')
    return doctor(root)


def doctor(root):
    """Only inspect this helper's isolated installations. No probes against any host."""
    def check(value,reason):
        if not value:
            raise ValueError(reason)
    root=Path(root)
    check(root.is_dir() and not root.is_symlink(),'目录不可用或指向链接。')
    root=root.resolve()
    data=root/'data'
    check(data.is_dir() and not data.is_symlink(),'缺少本机数据目录。')
    def read(path):
        check(path.is_file() and not path.is_symlink(),'缺少文件或路径为链接。')
        return path.read_text(encoding='utf-8')
    cfg=json.loads(read(data/'profile.json'))
    check(len(cfg['adapters'])==1,'请使用独立试用目录。')
    source,label=next(iter(cfg['adapters'].items()))
    valid_source(source,label)
    manifest=json.loads(read(root/'adapter.json'))
    check(manifest==descriptor(data,source),'接入描述与本机代码、解释器或路径不一致，请在新目录重新生成。')
    check(set(cfg)=={'projects','channel','roots','adapters'} and list(cfg['roots'])==[str(root)],
          '工作区边界不匹配。')
    check(bool(turn.allowed(data,str(root),[str(root)])) and
          not turn.allowed(data,str(root),[str(root.parent)]),'工作区边界检查失败。')
    ui=read(root/'index.html')
    check('progress-turn.'+cfg['channel']+'.v1' in ui and 'data/feed.js' in ui,
          '页面与收件箱不匹配。')
    state=json.loads(read(data/'state.json'))
    raw=read(data/'feed.js').strip()
    prefix='window.progressPacket('
    check(raw.startswith(prefix) and raw.endswith(');'),'收件文件格式错误。')
    feed=json.loads(raw[len(prefix):-2])
    check(feed['channel']==cfg['channel'] and feed['v']==1 and
          feed['changes']==state['events'] and feed['sources']==state['counters'],
          '收件文件与状态不一致，可能仍在投递，请稍后再检查。')
    check(len({e['id'] for e in state['events']})==len(state['events']),'检测到重复收件编号。')
    return {'ok':True,'scope':'local-sample-only','received':len(state['events']),
            'active':len(state['active']),'source':source,'host_verified':False}


def main():
    os.umask(0o077)
    parser=argparse.ArgumentParser(description='创建独立的虚构项目示例，或只读检查已创建的目录。')
    subs=parser.add_subparsers(dest='action',required=True)
    for name,title in [('init','新建空收件箱'),('demo','新建并回放三轮虚构对话'),('doctor','只读检查独立目录')]:
        sub=subs.add_parser(name,help=title)
        sub.add_argument('folder',type=Path)
        if name!='doctor':
            sub.add_argument('--source',default='garden',help='自定义客户端标识')
            sub.add_argument('--label',default='花园助手',help='自定义客户端显示名')
    args=parser.parse_args()
    try:
        if args.action=='doctor':
            status=doctor(args.folder)
        else:
            status=init(args.folder,args.source,args.label,args.action=='demo')
        print(turn.encode(status))
        print((args.folder.resolve()/'index.html'))
    except FileExistsError:
        parser.error('目录已存在。为保护数据，请指定新目录。')
    except (turn.Refused,TypeError,KeyError,OSError,RuntimeError,AttributeError):
        parser.error('无法创建或核对独立试用目录，请检查目标路径、来源标识、显示名和文件。')
    except ValueError as e:
        parser.error(str(e))


if __name__=='__main__':
    main()
