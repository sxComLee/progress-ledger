"""Isolated checks. No installed user agent, mail connection or account required."""
import json,subprocess,tempfile,unittest,sys,shutil,re
from email.parser import BytesParser
from email import policy
from pathlib import Path
from unittest.mock import patch
import mail_worker as mw
import turn,host_client,reminder_protocol as protocol

def recurrence(**values):
    return dict(dict(id='rule',mode='notify',kind='due',freq='daily',times=['10:00'],start='2026-01-01',advance=[0],every=1,enabledAt='2026-01-01T00:00',calendar='solar',leap='regular',short='skip',select='date',day=31,month=1),**values)
def model(rule):
    return dict(enabled=True,daily=True,since='2026-01-01T00:00',at='08:30',stats=dict(date='2026-01-01',recent=1,pending=2),
        items=[dict(title='虚构种子',id='a',date='',time='',wait=False,alarms=[rule])])
class Sink:
    sender='garden'+'@'+'example.invalid'
    target='receiver'+'@'+'example.invalid'
    def __init__(self):self.sent=[]
    def deliver(self,msg):self.sent.append(BytesParser(policy=policy.default).parsebytes(msg.as_bytes()))

@unittest.skipUnless(shutil.which('node'),'optional local email worker requires node')
class Calendar(unittest.TestCase):
    def slots(self,start='2026-01-01T00:00',n=3,**kw):
        prog="const c=require('./web/alarm.js');const x=JSON.parse(require('fs').readFileSync(0,'utf8'));console.log(JSON.stringify(c.upcoming(x.q,x.start,x.n)))"
        return json.loads(subprocess.check_output(['node','-e',prog],cwd=Path(__file__).resolve().parents[1],input=json.dumps(dict(q=recurrence(start=min(start[:10],"2026-01-01"),**kw),start=start,n=n)).encode()))
    def test_lunar_leap_month(self):
        self.assertEqual([x[:10] for x in self.slots('2026-01-01',freq='yearly',month=1,day=1,calendar='lunar')][:2],['2026-02-17','2027-02-06'])
        self.assertEqual([x[:10] for x in self.slots(freq='yearly',month=5,day=1,calendar='lunar',leap='both',n=7) if x.startswith('2028')],['2028-05-24','2028-06-23'])
    def test_short_month_last_and_nth(self):
        self.assertEqual(self.slots(freq='monthly',short='last')[1],'2026-02-28T10:00')
        self.assertEqual(self.slots(freq='monthly')[1],'2026-03-31T10:00')
        self.assertEqual(self.slots(freq='monthly',select='nth',nth=-1,weekday=5)[0],'2026-01-30T10:00')
        self.assertEqual(self.slots(freq='yearly',month=2,day=29)[0],'2028-02-29T10:00')
    def test_schedule(self):
        self.assertEqual(self.slots(freq='weekly',every=2,days=[2,4]),['2026-01-01T10:00','2026-01-13T10:00','2026-01-15T10:00'])
        self.assertEqual(self.slots(freq='hourly',every=3,untilTime='14:00'),['2026-01-01T10:00','2026-01-01T13:00','2026-01-02T10:00'])
        self.assertEqual(self.slots(freq='daily',every=2,times=['08:00','20:00'])[2],'2026-01-03T08:00')
        self.assertEqual(self.slots(freq='dates',dates=['2027-03-05','2027-02-02'],end='2027-02-05'),['2027-02-02T10:00'])
    def test_mail_replay(self):
        with tempfile.TemporaryDirectory() as tmp:
            sink=Sink()
            def worker():
                box=mw.Mailbox(Path(tmp),sink)
                box.model=model(recurrence(advance=[30,0]));return box
            b=worker()
            for minute in ['08:29','08:30','08:31','09:30','09:31','10:00','10:01']:b.tick('2026-01-01T'+minute)
            self.assertEqual(len(sink.sent),3)
            self.assertIn('今日日程',sink.sent[0]['Subject']);self.assertIn('虚构种子',sink.sent[0].get_body().get_content())
            self.assertIn('09:30',sink.sent[1].get_body().get_content())
            b=worker();b.tick('2026-01-01T10:02')
            self.assertEqual(len(sink.sent),3)
            b.tick('2026-01-02T10:05')
            self.assertEqual(len(sink.sent),5)
    def test_first_trigger_midnight(self):
        jobs=mw.compute(model(recurrence(freq='once',start='2026-01-02',times=['00:10'],advance=[30])),'2026-01-01T23:40','2026-01-01T23:39')
        self.assertIn('2026-01-02 00:10',jobs[-1]['body'])
    def test_digest_and_opt_out(self):
        m=model(recurrence());m['alerts']=False
        mw.validate(m)
        self.assertEqual([j['key'] for j in mw.compute(m,'2026-01-01T10:00','2026-01-01T00:00')],['day/2026-01-01'])
        m['alerts']=True;m['daily']=False
        self.assertEqual(len(mw.compute(m,'2026-01-01T10:00','2026-01-01T00:00')),1)
        m['enabled']=False
        self.assertFalse(mw.compute(m,'2026-01-01T10:00','2026-01-01T00:00'))
    def test_uncertain_delivery_and_catch_up(self):
        with tempfile.TemporaryDirectory() as tmp:
            sink=Sink();m=model(recurrence(freq='hourly',untilTime='19:00'));m['daily']=False
            b=mw.Mailbox(Path(tmp),sink);b.model=m
            with patch.object(sink,'deliver',side_effect=TimeoutError()) as call:
                b.tick('2026-01-01T17:09');call.assert_called_once()
            self.assertTrue(b.failed)
            b=mw.Mailbox(Path(tmp),sink);b.model=m
            b.tick('2026-01-01T17:10')
            self.assertEqual(len(sink.sent),0)
            b.tick('2026-01-01T18:00')
            self.assertEqual(len(sink.sent),1)
    def test_leap_short_and_boundaries(self):
        self.assertEqual(self.slots(freq='yearly',calendar='lunar',month=6,day=1,leap='both',start='2025-01-01',n=1)[0][:10],'2025-06-25')
        self.assertEqual(self.slots(freq='yearly',calendar='lunar',month=6,day=1,leap='leap',start='2025-01-01',n=1)[0][:10],'2025-07-25')
        self.assertEqual(self.slots(freq='monthly',calendar='lunar',day=30,short='last',start='2027-02-01',n=1)[0][:10],'2027-02-05')
        self.assertEqual(self.slots('2100-12-30',freq='yearly',calendar='lunar',month=1,day=1),[])
    def test_rejected_snapshot(self):
        bad=model(recurrence());bad['items'][0]['evidence']='不能投递'
        with self.assertRaises(ValueError):mw.validate(bad)
        bad=model(recurrence());bad['items'][0]['title']='标题\n外部地址'
        with self.assertRaises(ValueError):mw.validate(bad)

class Proposals(unittest.TestCase):
    def test_native_envelope(self):
        for host in ('codex','antigravity'):
            system=turn.prompt(Path('.'),'a'*24,{},host)
            command,example,tail=system.splitlines()[-3:]
            self.assertTrue(command.startswith('/'))
            self.assertIn('reminder',system)
            self.assertEqual(json.loads(example)['v'],1)
            self.assertTrue(tail.startswith('PROGRESS_'))
    def test_transport(self):
        for host in ('codex','antigravity','garden'):
            with self.subTest(host=host),tempfile.TemporaryDirectory() as d:
                root=Path(d).resolve()
                turn.atomic(root/'profile.json',turn.encode(dict(channel='tests',projects={'r':'校样'},roots={str(root):['r']},adapters={'garden':'种植助手'})))
                phrase='每周二下午三点提醒核对校样。'
                r=dict(project='r',kind='reminder',by='user',summary='核对校样',evidence=phrase,reminder=dict(mode='notify',kind='plan',freq='weekly',times=['15:00'],days=[2]))
                payload={'v':1,'changes':[r]}
                if host=='garden':
                    t=host_client.HostTurn(root,host,session='sample',turn_id='one',cwd=root,workspaces=[root],root=True)
                    self.assertIn('reminder',t.begin(phrase));self.assertEqual(t.progress_propose(payload)['staged'],1)
                    self.assertEqual(t.end('completed')['queued'],1)
                else:
                    event=dict(cwd=str(root))
                    if host=='codex':event.update(prompt=phrase,hook_event_name='UserPromptSubmit',session_id='test',turn_id='a')
                    else:event.update(lastUserInput=phrase,conversationId='test',initialNumSteps=1,invocationNum=0,hookEventName='PreInvocation')
                    out=turn.encode(turn.hook(root,host,event))
                    self.assertIn('kind=reminder',out)
                    ticket=re.search('[a-f0-9]{24}',out)[0]
                    if host=='codex':
                        self.assertEqual(turn.propose(root,ticket,payload),1)
                        event.update(hook_event_name='Stop',last_assistant_message='已完成')
                    else:
                        text=turn.encode(payload)
                        command=f"/bin/cat <<'PROGRESS_{ticket}'\n{text}\nPROGRESS_{ticket}"
                        turn.hook(root,host,dict(event,hookEventName='PostToolUse',toolCall=dict(name='run_command',args=dict(CommandLine=command)),result=text))
                        event.update(hookEventName='Stop',terminationReason='NO_TOOL_CALL',fullyIdle=True)
                    self.assertFalse(json.loads((root/'state.json').read_text())['events'])
                    turn.hook(root,host,event)
                self.assertEqual(json.loads((root/'state.json').read_text())['events'][0]['reminder'],r['reminder'])
                self.assertFalse((root/'mail-state.json').exists())
    def test_no_address_or_unsafe_shape(self):
        q=dict(kind='due',mode='notify',freq='weekly')
        for obj in (dict(to='someone'),dict(start='2026-02-29'),dict(times=['24:00']),dict(days=[0]),dict(enabled=True),dict(advance=[-1]),dict(every=0)):
            with self.assertRaises(ValueError):protocol.validate(dict(q,**obj))
        self.assertEqual(host_client.tool_schema()['inputSchema']['properties']['changes']['items']['properties']['reminder'],protocol.SCHEMA)
