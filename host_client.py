"""Optional trusted host-side client. The model receives only context and the scoped tools."""
from pathlib import Path
import json
import subprocess
import sys

import turn

BRIDGE = Path(__file__).resolve().with_name('agent_bridge.py')


def command(data, source):
    """Fix interpreter and bridge to this installation. Never execute workspace commands."""
    return [sys.executable, '-B', str(BRIDGE), str(Path(data).resolve()), source]


def send(data, source, payload):
    result = subprocess.run(command(data, source), input=turn.encode(payload),
                            capture_output=True, text=True, timeout=10, check=False)
    if result.returncode:
        raise turn.Refused('Adapter rejected this event')
    return json.loads(result.stdout)


class HostTurn:
    """Create one instance per root invocation. Never derive identifiers from model output."""

    def __init__(self, data, source, *, session, turn_id, cwd, workspaces, root):
        self.data = Path(data)
        self.source = source
        self._base = dict(session=session, turn=turn_id, cwd=str(cwd), root=root,
                          workspaces=[str(p) for p in workspaces])
        self._ticket = None

    def begin(self, prompt):
        if self._ticket:
            return ''
        answer = send(self.data, self.source, dict(self._base, event='begin', prompt=prompt))
        self._ticket = answer.get('ticket')
        return answer.get('context', '') if self._ticket else ''

    def progress_select(self, selection):
        if not self._ticket:return {}
        return send(self.data, self.source, dict(self._base, ticket=self._ticket, event='select', selection=selection))

    def progress_propose(self, proposal):
        if not self._ticket:
            raise turn.Refused('This turn is inactive')
        return send(self.data, self.source, dict(self._base, ticket=self._ticket,
                                                event='propose', proposal=proposal))

    def end(self, status):
        if not self._ticket:
            return {}
        reply = send(self.data, self.source, dict(self._base, event='end',
                                                 status=status, ticket=self._ticket))
        self._ticket = None
        return reply


def tool_schema():
    """JSON Schema for the one model-facing tool. Validate again against the live turn."""
    def field(n):
        return {'type':'string','minLength':1,'maxLength':n}
    from reminder_protocol import SCHEMA
    props = {
        'reminder':SCHEMA,
        'project':{'type':'string','maxLength':48},
        'kind':{'type':'string','enum':list(turn.KINDS)},
        'by':{'type':'string','enum':['user','agent']},
        'summary':field(120), 'evidence':field(200),
        'date':{'type':'string','format':'date'},
        'next':field(120), 'blocker':field(120), 'context':field(120), 'question':field(120),
        'status':{'type':'string','enum':['进行中','等反馈']},
    }
    row = {'type':'object','additionalProperties':False, 'properties':props,
           'required':['project','kind','by','summary','evidence']}
    return {'name':'progress_propose',
            'description':'提交本轮有依据的项目变化，正常结束才送达。goal 长期目标、commitment 本人下一步、验收和改期仅限本人原话。detail 表示技术细节。仅改期填 date。提醒或周期事项用 reminder 对象，仅提议等待确认。建议字段限 update、risk、decision、ongoing、wait。',
            'inputSchema':{'type':'object','required':['v','changes'],'additionalProperties':False,
                'properties':{'v':{'type':'integer','enum':[1]},
                              'changes':{'type':'array','maxItems':10,'items':row}}}}


def project_schema():
    return {'name':'progress_select',
            'description':'在共用目录由当前模型按用户意图选定一个项目。只在归属明确时调用一次，不得列举或重试。',
            'inputSchema':{'type':'object','additionalProperties':False,
                'properties':{'project':{'type':'string','minLength':1,'maxLength':50},
                              'same':{'type':'boolean','enum':[True]}},
                'oneOf':[{'required':['project']},{'required':['same']}]}}
