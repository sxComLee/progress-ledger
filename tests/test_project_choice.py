"""Host event playback only. Model choices are fixtures, not a measure of accuracy."""
from contextlib import chdir
from pathlib import Path
import fcntl,json,re,shlex,subprocess,sys,tempfile,time,unittest

import turn,readback,host_client


class ProjectChoice(unittest.TestCase):
    def setUp(self):
        temp=tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root=Path(temp.name).resolve()
        self.workspace=root/'private'
        self.shared=self.workspace/'notes'
        self.garden=self.workspace/'garden'
        self.other=self.workspace/'other'
        self.several=self.workspace/'several'
        self.folder=self.workspace/'data'
        self.outside=root/'outside'
        for d in (self.shared,self.garden,self.other,self.several,self.folder,self.outside):d.mkdir(parents=True)
        self.profile=dict(channel='unit',scope=[str(self.workspace)],projects={'a':'香草','b':'插画','c':'试播','d':'试播'},
            roots={str(self.workspace):[],str(self.shared):[],str(self.garden):['a'],str(self.several):['a','c']},
            adapters={'plant':'园艺工具'})
        turn.atomic(self.folder/'profile.json',turn.encode(self.profile))
        readback.configure(self.folder,self.workspace/'page.html',self.workspace,[self.shared])
        self.writer=(self.folder/'.readback.lock').open('a')
        self.addCleanup(self.writer.close)
        fcntl.flock(self.writer,fcntl.LOCK_EX)
        for pid,field in [('a','甲项目确认值'),('b','乙项目确认值')]:
            readback.publish(self.folder,dict(v=1,pid=pid,name=self.profile['projects'][pid],channel='unit',
                fields=dict(act=field),base=readback.BASE,rev=pid*32),turn)
        self.cli=Path(turn.__file__).resolve()
        self.user='把这一轮做完'
        self.context=chdir(self.shared)
        self.context.__enter__();self.addCleanup(self.context.__exit__,None,None,None)
    def event(self,n=1,user=None,session='one',cwd=None):
        return dict(cwd=str(cwd or self.shared),session_id=session,turn_id=str(n),
                    hook_event_name='UserPromptSubmit',prompt=user or self.user)
    def open(self,evt):
        reply=turn.hook(self.folder,'codex',evt)['hookSpecificOutput']['additionalContext']
        self.assertNotIn('确认值',reply)
        cmd=next(line.split(' <<')[0] for line in reply.splitlines() if " <<'PROJECT_JSON'" in line)
        parts=shlex.split(cmd)
        self.assertEqual(parts[1:5],['-I','-B',str(self.cli),'select'])
        return parts[-1],reply
    def read(self,ticket,**obj):
        return turn.select_cli(self.folder,ticket,obj)
    def stop(self,e,ok=True):
        turn.hook(self.folder,'codex',dict(e,hook_event_name='Stop' if ok else 'Interrupt',last_assistant_message='done'))
    def state(self):return json.loads((self.folder/'state.json').read_text())
    def criteria(self):
        cards={k:dict(name=v,members=['c','d'] if k=='c' else [k],results=dict(KR1=dict(label=v+'核对范围')))
               for k,v in self.profile['projects'].items() if k!='d'}
        turn.atomic(self.folder/'objectives.json',turn.encode(dict(channel='unit',v=1,cards=cards)))
    def test_selected_only_and_explicit_results(self):
        self.criteria()
        e=self.event();ticket,raw=self.open(e)
        self.assertNotIn('核对范围',raw)
        result=self.read(ticket,project='插画')['context']
        self.assertIn('插画核对范围',result)
        self.assertNotIn('香草核对范围',result)
        good=dict(project='b',kind='update',by='agent',summary='校对',evidence='第2版',kr='KR1',value='校对一张',factKey='稿件甲')
        for bad in (dict(good,kr='KR9'),dict(good,project='a'),dict(good,kind='accept'),dict(good,kind='feedback'),
                    dict(good,value=''),dict(good,factKey='x'*49),{k:v for k,v in good.items() if k!='value'}):
            with self.assertRaises(ValueError):turn.propose(self.folder,ticket,dict(v=1,changes=[bad]))
        self.assertEqual(turn.propose(self.folder,ticket,dict(v=1,changes=[good])),1)
        self.assertEqual(self.state()['events'],[])
        self.stop(e)
        self.assertEqual(self.state()['events'][0]['value'],'校对一张')
    def test_group_never_selects_a_date_and_paused_project_stays_private(self):
        self.criteria()
        e=self.event(user='明天进行');ticket,_=self.open(e)
        self.assertEqual(self.read(ticket,project='试播')['project'],'c')
        move=dict(project='c',kind='schedule',by='user',summary='改期',evidence=e['prompt'],date='2031-01-01')
        turn.propose(self.folder,ticket,dict(v=1,changes=[move]));self.stop(e)
        self.assertFalse(self.state()['events'][0]['project'])
        readback.publish(self.folder,dict(v=1,pid='b',name='插画',channel='unit',fields={},base='b'*32,rev='e'*32),turn)
        ticket,_=self.open(self.event(2))
        self.assertNotIn('插画核对范围',self.read(ticket,project='插画')['context'])
    def test_dedicated_folder_and_antigravity_scoping(self):
        self.criteria()
        with chdir(self.garden):
            evt=self.event(cwd=self.garden)
            text=turn.encode(turn.hook(self.folder,'codex',evt))
            self.assertIn('香草核对范围',text)
            self.assertNotIn('插画核对范围',text)
            self.stop(evt)
        ag=self.ag()
        self.fire(ag,**self.select_ag(ag))
        text=turn.encode(self.fire(ag,invocationNum=1))
        self.assertIn('插画核对范围',text)
        self.assertNotIn('香草核对范围',text)
        self.assertFalse(self.fire(ag,invocationNum=2))
        self.assertNotIn('核对范围',turn.encode(self.state()))
    def test_choice_before_work_one_read_no_progress(self):
        event=self.event()
        ticket,msg=self.open(event)
        self.assertNotIn('插画',msg)
        self.assertNotIn('香草',msg)
        found=self.read(ticket,project='香草')
        self.assertIn('甲项目确认值',found['context'])
        self.assertNotIn('乙项目确认值',found['context'])
        self.assertFalse(self.read(ticket,project='插画'))
        self.stop(event)
        self.assertFalse(self.read(ticket,project='香草'))
        self.assertEqual(self.state()['events'],[])
        self.assertNotIn('甲项目确认值',turn.encode(self.state()))
        self.assertNotIn(self.user,turn.encode(self.state()))
    def test_normal_follow_up_and_switch(self):
        e=self.event();ticket,_=self.open(e)
        self.assertEqual(self.read(ticket,project='garden')['project'],'a')
        self.stop(e)
        e=self.event(2,'继续');ticket,msg=self.open(e)
        self.assertIn('"same":true',msg)
        self.assertEqual(self.read(ticket,same=True)['project'],'a')
        self.stop(e)
        e=self.event(3,'换做另一个');ticket,_=self.open(e)
        reply=self.read(ticket,project='插画')['context']
        self.assertIn('乙项目确认值',reply)
        self.assertNotIn('甲项目确认值',reply)
        self.stop(e)
        e=self.event(4,'继续');ticket,_=self.open(e)
        self.assertEqual(self.read(ticket,same=True)['project'],'b')
        self.stop(e)
    def test_unknown_or_ambiguous_cannot_probe(self):
        for i,row in enumerate([dict(project='试播'),dict(project='香'),dict(project='不存在'),
                dict(project='a'),dict(project='香草',same=True),dict(same=True),dict(project=['香草'])]):
            evt=self.event(i);ticket,_=self.open(evt)
            self.assertFalse(self.read(ticket,**row))
            self.assertFalse(self.read(ticket,project='香草'))
            self.stop(evt)
    def test_interruption_silent_and_other_session(self):
        e=self.event();ticket,_=self.open(e)
        self.read(ticket,project='插画');self.stop(e,False)
        ticket,msg=self.open(self.event(2))
        self.assertNotIn('"same":true',msg)
        self.read(ticket,project='香草');self.stop(self.event(2))
        other,_=self.open(self.event(1,session='two'))
        self.assertFalse(self.read(other,same=True))
        self.open(self.event(3));self.stop(self.event(3))
        self.assertFalse(self.read(self.open(self.event(4))[0],same=True))
    def test_scope_and_expiry(self):
        ticket,_=self.open(self.event())
        with chdir(self.outside):self.assertFalse(self.read(ticket,project='插画'))
        with chdir(self.other):self.assertFalse(self.read(ticket,project='插画'))
        self.read(ticket,project='香草');self.stop(self.event())
        with turn.locked(self.folder) as state:
            for v in state['recentProject'].values():v['at']=time.time()-86500
        self.assertFalse(self.read(self.open(self.event(2))[0],same=True))
        with chdir(self.several):
            limited,_=self.open(self.event(3,cwd=self.several))
            self.assertFalse(self.read(limited,project='插画'))
        mixed=dict(self.event(4),workspacePaths=[str(self.shared),str(self.other)])
        self.assertNotIn('PROJECT_JSON',turn.encode(turn.hook(self.folder,'codex',mixed)))
        for here in [self.other,self.outside]:
            with chdir(here):
                raw=turn.hook(self.folder,'codex',self.event(5,cwd=here))
                self.assertNotIn('PROJECT_JSON',turn.encode(raw))
    def test_no_summary_for_unconfirmed_and_separate_proposals(self):
        with chdir(self.several):
            e=self.event(cwd=self.several)
            ticket,_=self.open(e)
            row=self.read(ticket,project='试播')
            self.assertEqual(row['project'],'c')
            self.assertNotIn('已确认项目摘要',row['context'])
            self.stop(e)
        evt=self.event(2);ticket,_=self.open(evt)
        self.read(ticket,project='香草')
        change=dict(by='agent',kind='update',project='',summary='已试种',evidence='核对花盆')
        turn.propose(self.folder,ticket,dict(v=1,changes=[change]))
        self.assertFalse(self.state()['events'])
        self.stop(evt)
        self.assertEqual(self.state()['events'][0]['project'],'a')
    def test_interleaving_and_disabled_receiver(self):
        e=self.event();ticket,_=self.open(e)
        self.read(ticket,project='插画')
        newer=self.event(2);t,_=self.open(newer)
        self.read(t,project='香草');self.stop(newer);self.stop(e)
        t,_=self.open(self.event(3))
        self.assertEqual(self.read(t,same=True)['project'],'a')
        t,_=self.open(self.event(4))
        (self.folder/'readback.json').rename(self.folder/'disabled')
        self.assertFalse(self.read(t,project='香草'))
    def test_generic_adapter(self):
        def start(i):
            h=host_client.HostTurn(self.folder,'plant',session='one',turn_id=str(i),
                cwd=self.shared,workspaces=[self.shared],root=True)
            msg=h.begin('把本周的安排接上')
            self.assertIn('progress_select',msg)
            self.assertNotIn('确认值',msg)
            return h
        h=start(1)
        self.assertEqual(h.progress_select(dict(project='香草'))['project'],'a')
        self.assertFalse(h.progress_select(dict(project='插画')))
        self.assertEqual(h.end('completed'),{'queued':0})
        h=start(2)
        self.assertEqual(h.progress_select(dict(same=True))['project'],'a')
        h.end('cancelled')
        self.assertEqual(host_client.project_schema()['name'],'progress_select')
    def ag(self,n=1,sid='one'):
        return dict(hookEventName='PreInvocation',cwd=str(self.shared),workspacePaths=[str(self.shared)],
            conversationId=sid,lastUserInput='把手上那项接着做',initialNumSteps=n,invocationNum=0)
    def fire(self,e,**extra):
        return turn.hook(self.folder,'antigravity',dict(e,**extra))
    def select_ag(self,e):
        msg=turn.encode(self.fire(e))
        self.assertNotIn('确认值',msg)
        ticket=re.search('PROGRESS_FOCUS_([a-f0-9]{24})',msg)[1]
        text=turn.encode(dict(project='插画'))
        cmd="/bin/cat <<'PROGRESS_FOCUS_"+ticket+"'\n"+text+"\nPROGRESS_FOCUS_"+ticket
        return dict(hookEventName='PostToolUse',toolCall=dict(name='run_command',args=dict(CommandLine=cmd)),result=text)
    def test_antigravity_one_injection_no_receipt(self):
        e=self.ag()
        tool=self.select_ag(e)
        self.assertEqual(self.fire(e,**tool),{})
        self.assertNotIn('乙项目确认值',turn.encode(self.state()))
        raw=turn.encode(self.fire(e,invocationNum=1))
        self.assertIn('乙项目确认值',raw)
        self.assertNotIn('甲项目确认值',raw)
        self.assertNotIn('PROGRESS_',raw)
        self.assertFalse(self.fire(e,invocationNum=2))
        self.assertFalse(self.fire(e,**tool))
        self.assertFalse(self.fire(e,invocationNum=3))
        self.fire(e,hookEventName='Stop',fullyIdle=True,terminationReason='NO_TOOL_CALL')
        self.assertFalse(self.state()['events'])
    def test_antigravity_failed_and_foreign_relays(self):
        e=self.ag();tool=self.select_ag(e)
        for bad in (dict(result='unrelated-output'),dict(error='failed'),dict(conversationId='different'),
                    dict(workspacePaths=[str(self.shared),str(self.other)]),
                    dict(workspacePaths=[str(self.outside)]),dict(lastUserInput='different'),
                    dict(rootConversationId='parent'),dict(toolCall={'name':'run_command','args':{'CommandLine':'date'}})):
            self.fire(e,**{**tool,**bad})
            self.assertFalse(self.fire(e,invocationNum=1))
        self.assertNotIn('unrelated-output',turn.encode(self.state()))
        self.fire(e,**tool)
        self.assertFalse(self.fire(e,invocationNum=2,workspacePaths=[str(self.shared),str(self.other)]))
        self.assertFalse(self.fire(e,invocationNum=3))
