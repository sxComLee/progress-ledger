"""Offline receipts with synthetic data only. No installed hooks or real working paths."""
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
import json, re, subprocess, sys, unittest

import turn

class Delivery(unittest.TestCase):
    def setUp(self):
        temp=TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.cwd=Path(temp.name).resolve()
        self.folder=self.cwd/'data'
        self.folder.mkdir()
        self.profile=dict(channel='receipts',roots={str(self.cwd):['p']},projects={'p':'校样'})
        (self.folder/'profile.json').write_text(turn.encode(self.profile))
        turn.refresh(self.folder)
        self.msg='排版第一轮修改完成，等作者反馈。'
        self.row=dict(kind='update',by='agent',project='p',summary='校样待回复。',evidence='已核对修改清单。')
        self.extra=dict(next='核对作者圈注。',blocker='尚未收到回传。',status='等反馈')
    def read(self):
        return json.loads((self.folder/'state.json').read_text())
    def feed(self):
        return json.loads((self.folder/'feed.js').read_text().split('(',1)[1].rsplit(')',1)[0])
    def send(self,event):
        host='codex' if 'hook_event_name' in event else 'antigravity'
        return turn.hook(self.folder,host,event)
    def start(self,n=1,ag=False):
        if ag:
            event=dict(cwd=str(self.cwd),conversationId='fiction',hookEventName='PreInvocation',
                       lastUserInput=self.msg,initialNumSteps=n,invocationNum=0)
        else:
            event=dict(cwd=str(self.cwd),session_id='fiction',turn_id=str(n),prompt=self.msg,
                       hook_event_name='UserPromptSubmit')
        out=turn.encode(self.send(event))
        self.assertIn('next',out)
        self.assertIn('blocker',out)
        self.assertIn('status',out)
        return event,re.search(r'[a-f0-9]{24}',out)[0]
    def stop(self,event,**change):
        if 'hook_event_name' in event:
            last=dict(event,hook_event_name='Stop',last_assistant_message='本轮结束')
        else:
            last=dict(event,hookEventName='Stop',terminationReason='NO_TOOL_CALL',fullyIdle=True)
        last.update(change)
        self.send(last)
    def relay(self,event,key,proposal,**change):
        line=turn.encode(proposal)
        cmd=f"/bin/cat <<'PROGRESS_{key}'\n{line}\nPROGRESS_{key}"
        payload=dict(event,hookEventName='PostToolUse',toolCall=dict(name='run_command',args={'CommandLine':cmd}),result=line)
        payload.update(change)
        return self.send(payload)
    def test_fields_forwarded_only_after_success(self):
        for ag in (False,True):
            event,key=self.start(ag=ag)
            proposal=dict(v=1,changes=[dict(self.row,**self.extra)])
            before=len(self.feed()['changes'])
            if ag:self.relay(event,key,proposal)
            else:self.assertEqual(turn.propose(self.folder,key,proposal),1)
            self.assertEqual(len(self.feed()['changes']),before)
            self.stop(event)
            self.stop(event)
            self.assertEqual(len(self.feed()['changes']),before+1)
            row=self.feed()['changes'][0]
            self.assertEqual({k:row[k] for k in self.extra},self.extra)
        self.assertEqual(self.feed()['sources'],{'Codex':{'received':1},'Antigravity':{'received':1}})
    def test_separate_goal_decision_detail_and_followup(self):
        self.msg='本季希望稳定收获两批。\n我来核对取样时间。\n愿意试。'
        for ag in (False,True):
            event,key=self.start(ag=ag)
            one,two,three=self.msg.splitlines()
            rows=[dict(self.row,by='user',kind='goal',evidence=one,summary='本季的长期目标'),
                  dict(self.row,by='user',kind='commitment',evidence=two,summary='本人核对时间'),
                  dict(self.row,by='user',kind='decision',evidence=three,context='是否尝试双份记录？'),
                  dict(self.row,kind='detail',summary='检查了观察表中两列时间。'),
                  dict(self.row,question='如何避免忘记记录？')]
            before=len(self.feed()['changes'])
            batch=dict(v=1,changes=rows)
            if ag:self.relay(event,key,batch)
            else:self.assertEqual(turn.propose(self.folder,key,batch),5)
            self.assertEqual(len(self.feed()['changes']),before)
            self.stop(event)
            self.assertEqual(len(self.feed()['changes']),before+5)
            for x in rows:
                y=next(v for v in self.feed()['changes'] if v['kind']==x['kind'])
                for f in ('context','question','evidence','by'):self.assertEqual(y.get(f),x.get(f))
    def test_goal_source_and_context_limits(self):
        event,key=self.start()
        for bad in [dict(kind='goal'),dict(kind='commitment'),dict(kind='goal',by='user',evidence='虚构的话'),
                    dict(kind='commitment',by='user',evidence=self.msg,next='猜测'),
                    dict(kind='feedback',by='user',evidence=self.msg,context='字'*121),
                    dict(kind='accept',by='user',evidence=self.msg,question='猜测'),
                    dict(kind='detail',status='等反馈'),dict(context='模型补充'),
                    dict(question='字'*121),dict(question='https://example.invalid')]:
            with self.subTest(fields=list(bad)), self.assertRaises(ValueError):
                turn.propose(self.folder,key,dict(v=1,changes=[dict(self.row,**bad)]))
        self.stop(event)
        self.assertEqual(self.feed()['changes'],[])
    def test_guardrails_and_advisory_limits(self):
        event,key=self.start()
        def propose(**delta):
            return turn.propose(self.folder,key,dict(v=1,changes=[dict(self.row,**delta)]))
        for bad in [
            dict(status='已完成'),dict(status='已安排'),dict(status=[]),dict(status=None),
            dict(kind='accept',by='user',evidence=self.msg,status='进行中'),
            dict(kind='schedule',by='user',date='2026-12-31',evidence=self.msg,blocker='不能改'),
            dict(kind='feedback',next='不能改'),dict(kind='ongoing',status='等反馈'),
            dict(kind='wait',status='进行中'),dict(next=''),dict(blocker=' '),
            dict(next='文'*121),dict(blocker='书'*121),dict(blocker='https://example.invalid'),
            dict(next='密码'),dict(next='x\ny'),dict(next='x\ud800'),dict(next='x\u2028'),
            dict(next=False),dict(blocker={}),dict(date='2026-01-01')]:
            with self.subTest(fields=list(bad)), self.assertRaises(ValueError):propose(**bad)
        self.assertNotIn('https://',(self.folder/'state.json').read_text())
        self.assertEqual(propose(next='文'*120,blocker='书'*120,status='进行中'),1)
        self.stop(event)
        self.assertEqual(self.feed()['sources']['Codex'],{'received':1})
    def test_no_submit_rejection_explicit_cancel_error_unknown_are_distinct(self):
        event,_=self.start()
        self.stop(event)
        event,key=self.start(2)
        with self.assertRaises(ValueError):
            turn.propose(self.folder,key,dict(v=1,changes=[dict(self.row,status='已完成')]))
        self.stop(event)
        event,_=self.start(3)
        self.stop(event,hook_event_name='Interrupt')
        event,_=self.start(4)
        self.stop(event,error='NOT_SAVED')
        event,_=self.start(5)
        self.stop(event,last_assistant_message=None)
        event,key=self.start(6)
        turn.propose(self.folder,key,dict(v=1,changes=[]))
        self.stop(event)
        self.stop(event)
        self.assertEqual(self.feed()['sources']['Codex'],dict(silent=1,failed=1,interrupted=1,abnormal=1,unknown=1,cleared=1))
        self.assertFalse(self.feed()['changes'])
        self.assertNotIn('NOT_SAVED',(self.folder/'state.json').read_text())
    def test_failed_relay_scoped_by_ticket_root_and_workspace(self):
        event,key=self.start(ag=True)
        item=dict(v=1,changes=[self.row])
        before=self.read()
        self.relay(event,'f'*24 if key!='f'*24 else '0'*24,item,result='unrelated')
        self.relay(event,key,item,lastUserInput='other',result='unrelated')
        self.relay(event,key,item,cwd=str(self.folder),result='unrelated')
        self.relay(event,key,item,rootConversationId='other',result='unrelated')
        self.assertEqual(before,self.read())
        for _ in range(2):
            self.assertEqual(self.relay(event,key,item,result='DO_NOT_KEEP'),{})
        self.assertNotIn('DO_NOT_KEEP',turn.encode(self.read()))
        self.assertNotIn(self.row['summary'],turn.encode(self.read()))
        self.stop(event)
        self.assertEqual(self.feed()['sources']['Antigravity'],{'failed':1})
        self.assertFalse(self.feed()['changes'])
    def test_legacy_counters_and_live_slot_keep_shape(self):
        event,key=self.start()
        legacy=turn.validate(next(iter(self.read()['active'].values())),self.row)
        for field in self.extra:self.assertNotIn(field,legacy)
        with turn.locked(self.folder) as state:
            state['counters']['Codex']={'canceled':9,'received':7}
            slot=next(iter(state['active'].values()))
            slot['staged']=[legacy]
            self.assertNotIn('source',slot)
        self.stop(event)
        self.assertEqual(self.feed()['sources']['Codex'],{'canceled':9,'received':8})
        self.assertEqual(self.feed()['changes'][0]['text'],self.row['summary'])
    def test_expiry_and_superseded_ag_slot_are_unknown_once(self):
        event,key=self.start()
        turn.propose(self.folder,key,dict(v=1,changes=[self.row]))
        with patch.object(turn.time,'time',return_value=turn.time.time()+turn.TTL+20):
            turn.refresh(self.folder)
            self.stop(event)
            self.stop(event)
            self.assertFalse(self.send(event))
        self.start(ag=True)
        new,key=self.start(n=2,ag=True)
        self.stop(new,terminationReason='USER_CANCELED')
        self.assertEqual(self.feed()['sources'],{'Codex':{'unknown':1},'Antigravity':{'unknown':1,'interrupted':1}})
        self.assertFalse(self.feed()['changes'])
    def test_malformed_cli_envelope_only_marks_its_own_turn(self):
        a,key=self.start()
        b,_=self.start(2)
        for raw in [b'{"v":1,"changes":BROKEN}',b'x'*16385]:
            r=subprocess.run([sys.executable,'-I','-B',str(Path(turn.__file__).resolve()),'propose',str(self.folder),key],
                input=raw,capture_output=True,cwd=self.cwd,timeout=5)
            self.assertNotEqual(r.returncode,0)
            self.assertNotIn(b'BROKEN',r.stderr)
            self.assertNotIn('BROKEN',turn.encode(self.read()))
        self.stop(a)
        self.stop(b)
        self.assertEqual(self.feed()['sources']['Codex'],dict(silent=1,failed=1))
    def test_project_removed_does_not_publish_a_stale_decision(self):
        event,key=self.start()
        turn.propose(self.folder,key,dict(v=1,changes=[self.row]))
        self.profile['roots'][str(self.cwd)]=[]
        (self.folder/'profile.json').write_text(turn.encode(self.profile))
        self.stop(event)
        self.assertEqual(self.feed()['sources']['Codex'],{'failed':1})
        self.assertFalse(self.feed()['changes'])

if __name__=='__main__':unittest.main()
