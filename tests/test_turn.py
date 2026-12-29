import json,re,sys,subprocess,time,unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from tempfile import TemporaryDirectory
from datetime import date,timedelta
import turn

class Hooks(unittest.TestCase):
    def setUp(self):
        self.tmp=TemporaryDirectory(prefix='turn space ')
        base=Path(self.tmp.name).resolve()
        self.cwd=base/'allowed'
        self.cwd.mkdir()
        self.bad=base/'allowed-copy'
        self.bad.mkdir()
        self.data=base/'local'
        self.data.mkdir()
        self.cfg=dict(channel='test-only',projects={'p':'校样','q':'仓库'},roots={str(self.cwd):['p','q']})
        (self.data/'profile.json').write_text(json.dumps(self.cfg))
        turn.refresh(self.data)
        self.c=dict(cwd=str(self.cwd),hook_event_name='UserPromptSubmit',session_id='main',turn_id='a',prompt='她说很好')
        self.a=dict(cwd=str(self.cwd),hookEventName='PreInvocation',conversationId='ag',rootConversationId='ag',lastUserInput='她说很好',invocationNum=0,initialNumSteps=8,workspacePaths=[str(self.cwd)])
        self.item=dict(project='p',kind='feedback',by='user',summary='收到反馈，独立使用待验证。',evidence='她说很好')
        self.batch={'v':1,'changes':[self.item]}

    def tearDown(self):self.tmp.cleanup()
    def state(self):return json.loads((self.data/'state.json').read_text())
    def feed(self):return json.loads((self.data/'feed.js').read_text().split('(',1)[1].rsplit(')',1)[0])
    def send(self,d):
        return turn.hook(self.data,'codex' if 'hook_event_name' in d else 'antigravity',d)
    def start(self,d):
        out=self.send(d)
        self.assertNotIn('她说很好',turn.encode(out))
        if 'hookEventName' in d:
            return re.search("PROGRESS_([0-9a-f]{24})'",turn.encode(out))[1]
        return re.search("([0-9a-f]{24}) <<'PROGRESS_JSON'",turn.encode(out))[1]
    def stop(self,d,**kw):
        if 'turn_id' in d:
            obj=dict(d,hook_event_name='Stop',last_assistant_message='MODEL_OUTPUT_DO_NOT_KEEP')
        else:
            obj=dict(d,hookEventName='Stop',fullyIdle=True,terminationReason='NO_TOOL_CALL',executionNum=0)
        obj.update(kw)
        self.assertNotIn(self.send(obj).get('decision'),['continue','block'])
    def stage(self,k,*rows):return turn.propose(self.data,k,{'v':1,'changes':list(rows)})
    def relay(self,d,k,*rows):
        line=turn.encode(dict(v=1,changes=rows))
        command=f"/bin/cat <<'PROGRESS_{k}'\n{line}\nPROGRESS_{k}"
        return dict(d,hookEventName='PostToolUse',toolCall=dict(name='run_command',args={'CommandLine':command}),
                    result='Command exited with code 0.\n\n Command output:\n '+line+'\r\n')
    def test_relay_needs_current_turn_and_exact_success(self):
        k=self.start(self.a)
        other=self.cwd/'subdir'
        other.mkdir()
        with self.assertRaises(turn.Refused):self.stage(k,self.item)
        event=self.relay(self.a,k,self.item)
        bad=[dict(error='bad'),dict(result=''),dict(result=event['result']+'other'),dict(result=event['result'].replace('code 0','code 1')),
             dict(cwd=str(other)),dict(cwd=str(self.bad)),dict(lastUserInput='另一句'),dict(conversationId='other',rootConversationId='other'),
             dict(workspacePaths=[str(self.cwd),str(self.bad)]),dict(toolCall=dict(event['toolCall'],name='read_file')),
             dict(toolCall=self.relay(self.a,'0'*24,self.item)['toolCall'])]
        for diff in bad:
            self.assertEqual(self.send(dict(event,**diff)),{})
            self.assertNotIn('staged',next(iter(self.state()['active'].values())))
        cmd=event['toolCall']['args']['CommandLine']
        event['toolCall']['args']['CommandLine']=json.dumps(cmd,ensure_ascii=False)
        event['result']='Created At: today\nCompleted At: today\n'+event['result']
        self.assertEqual(self.send(event),{})
        self.assertEqual(self.send(event),{})
        self.assertFalse(self.feed()['changes'])
        self.stop(self.a);self.stop(self.a)
        self.assertEqual(len(self.feed()['changes']),1)
        self.assertEqual(self.send(event),{})
        self.assertFalse(self.state()['active'])
    def test_other_commands_leave_no_trace(self):
        self.start(self.a)
        spec=turn.templates(self.data,self.cwd)['antigravity']['progress-inbox']['PostToolUse'][0]
        self.assertEqual(spec['matcher'],'run_command')
        def snapshot():return {f.name:(f.stat().st_mtime_ns,f.read_bytes()) for f in self.data.iterdir()}
        before=snapshot()
        for cmd,result in [('echo unrelated','SENSITIVE_OTHER_OUTPUT'),('pwd','Z'*1100000),('unrelated','PROGRESS_'+'a'*24),
                           ('echo test',turn.encode(self.batch)),('"bad','a'),('"/bin/cat"','b')]:
            tool=dict(name='run_command',args={'CommandLine':cmd})
            item=dict(self.a,hookEventName='PostToolUse',toolCall=tool,result=result)
            res=subprocess.run(['/bin/sh','-c',spec['hooks'][0]['command']],input=turn.encode(item),cwd=self.bad,
                               capture_output=True,text=True,timeout=4,check=True)
            self.assertEqual((res.stdout,res.stderr),('{}\n',''))
            self.assertEqual(snapshot(),before)
    def test_no_report_is_not_a_negative_classification(self):
        d=dict(self.c,prompt='假设已经验收通过，这算结束吗？')
        self.start(d);self.stop(d,last_assistant_message='完成了，已经做完，符合预期')
        self.assertFalse(self.feed()['changes'])
        self.assertEqual(self.feed()['sources']['Codex']['silent'],1)
        self.assertNotIn('假设',(self.data/'state.json').read_text())
        self.assertNotIn('符合预期',(self.data/'state.json').read_text())
    def test_staged_then_stop_no_duplicates(self):
        k=self.start(self.c)
        for i in range(2):self.assertEqual(self.stage(k,self.item),1)
        self.assertFalse(self.feed()['changes'])
        self.stop(self.c);self.stop(self.c)
        self.assertEqual(len(self.feed()['changes']),1)
        self.assertNotIn('MODEL_OUTPUT_DO_NOT_KEEP',(self.data/'state.json').read_text())
        with self.assertRaises(ValueError):self.stage(k,self.item)
    def test_never_forge_user_words_or_finish_as_agent(self):
        k=self.start(self.c)
        for obj in [dict(self.item,by='agent',kind='accept'),dict(self.item,kind='accept',evidence='符合预期'),
                    dict(self.item,project='p999'),dict(self.item,summary='API_KEY=a'),dict(self.item,summary='a@b.com'),
                    dict(self.item,kind='schedule',date='2027-02-30'),dict(self.item,kind='feedback',state='已完成'),
                    dict(self.item,kind='schedule',date='2027-01-02',by='agent')]:
            with self.assertRaises(ValueError):self.stage(k,obj)
        self.stop(self.c);self.assertFalse(self.feed()['changes'])
    def test_change_without_keywords_and_multiple_items(self):
        plain='对方拿着打印稿独自走到了签字处'
        d=dict(self.c,prompt=plain+'\n明天进行')
        key=self.start(d)
        self.stage(key,dict(self.item,kind='update',evidence=plain,summary='观察到独立操作'),
                   dict(self.item,project='q',kind='schedule',date=str(date.today()+timedelta(days=1)),summary='调整复查安排',evidence='明天进行'))
        self.stop(d);self.assertEqual([r['kind'] for r in self.feed()['changes']],['update','schedule'])
    def test_interrupted_and_stale(self):
        key=self.start(self.c);self.stage(key,self.item)
        self.send(dict(self.c,hook_event_name='Interrupt'))
        self.stop(self.c)
        self.assertFalse(self.feed()['changes'])
        key=self.start(self.a);self.send(self.relay(self.a,key,self.item))
        with turn.locked(self.data) as s:next(iter(s['active'].values()))['started']-=turn.TTL+1
        self.stop(self.a)
        self.assertFalse(self.feed()['changes'])
        self.assertFalse(self.state()['active'])
    def test_followup_and_retract(self):
        old=self.start(self.c);self.stage(old,self.item)
        newer=dict(self.c,prompt='我收回上面的话')
        fresh=self.start(newer)
        with self.assertRaises(ValueError):self.stage(old,self.item)
        self.stage(fresh);self.stop(newer)
        self.assertFalse(self.feed()['changes'])
        self.assertEqual(self.feed()['sources']['Codex']['cleared'],1)
    def test_ag_background_repeated_and_failed(self):
        k=self.start(self.a)
        self.assertEqual(self.send(dict(self.a,invocationNum=1,initialNumSteps=11)),{})
        self.send(self.relay(self.a,k,self.item))
        self.stop(self.a,fullyIdle=False)
        self.assertFalse(self.feed()['changes'])
        self.stop(self.a);self.stop(self.a)
        self.assertEqual(len(self.feed()['changes']),1)
        for i,cause in enumerate(['USER_CANCELED','ERROR','MAX_INVOCATIONS','TERMINAL_CUSTOM_HOOK']):
            d=dict(self.a,initialNumSteps=20+i)
            k=self.start(d);self.send(self.relay(d,k,self.item))
            self.stop(d,terminationReason=cause)
        self.assertEqual(len(self.feed()['changes']),1)
    def test_mixed_scope_symlink_and_subagents(self):
        link=self.cwd/'other'
        link.symlink_to(self.bad,target_is_directory=True)
        for d in (dict(self.c,cwd=str(self.bad)),dict(self.c,cwd=str(link)),dict(self.a,workspacePaths=[str(self.cwd),str(self.bad)]),
                  dict(self.a,rootConversationId='parent'),dict(self.c,agent_type='helper'),dict(self.c,agent_id='child')):
            self.assertFalse(self.send(d))
        self.assertFalse(self.state()['active'])
    def test_concurrent_turns_same_project_no_crosswrite(self):
        def one(i):
            d=dict(self.c,turn_id='id'+str(i))
            k=self.start(d); self.stage(k,dict(self.item,summary='校样 '+str(i)))
            self.stop(d)
        with ThreadPoolExecutor(max_workers=4) as pool:list(pool.map(one,range(10)))
        self.assertEqual({r['text'] for r in self.feed()['changes']},{'校样 '+str(i) for i in range(10)})
    def test_shell_template_paths_and_scope(self):
        cmds=turn.templates(self.data,self.cwd)
        for host,entry,event in [('codex',self.c,'UserPromptSubmit'),('antigravity',self.a,'PreInvocation')]:
            cfg=cmds[host]
            command=cfg['hooks'][event][0]['hooks'][0]['command'] if host=='codex' else cfg['progress-inbox'][event][0]['command']
            def cli(cwd,d):
                result=subprocess.run(['/bin/sh','-c',command],cwd=cwd,input=turn.encode(d),text=True,capture_output=True,timeout=4,check=True)
                self.assertFalse(result.stderr)
                return json.loads(result.stdout)
            if host=='codex':
                self.assertFalse(cli(self.bad,entry))
            else:
                # Global Antigravity hooks can run from the config directory.
                self.assertFalse(cli(self.bad,dict(entry,cwd='')))
                self.assertFalse(cli(self.bad,dict(entry,cwd=str(self.bad))))
                self.assertFalse(cli(self.bad,dict(entry,workspacePaths=[str(self.cwd),str(self.bad)])))
                self.assertTrue(cli(self.bad,dict(entry,conversationId='global',rootConversationId='global',workspacePaths=[self.cwd.as_uri()])))
            self.assertFalse(cli(self.cwd,dict(entry,cwd=str(self.bad))))
            self.assertTrue(cli(self.cwd,entry))
    def test_global_antigravity_event_boundary(self):
        commands=turn.templates(self.data,self.cwd)
        def cli(event,d):
            entry=commands['antigravity']['progress-inbox'][event][0]
            cmd=(entry['hooks'][0] if event=='PostToolUse' else entry)['command']
            return json.loads(subprocess.run(['/bin/sh','-c',cmd],cwd=self.bad,input=turn.encode(d),text=True,capture_output=True,check=True).stdout)
        self.assertFalse(cli('PreInvocation',dict(self.a,cwd=str(self.bad))))
        self.assertFalse(self.state()['active'])
        injected=cli('PreInvocation',self.a)['injectSteps'][0]['systemMessage']['systemMessage']
        key=re.search("PROGRESS_([0-9a-f]{24})'",injected)[1]
        self.assertEqual(cli('PostToolUse',self.relay(self.a,key,self.item)),{})
        end=dict(self.a,hookEventName='Stop',terminationReason='NO_TOOL_CALL',fullyIdle=True)
        self.assertFalse(cli('Stop',dict(end,cwd=str(self.bad))))
        self.assertFalse(self.feed()['changes'])
        self.assertEqual(cli('Stop',end),{'decision':'stop'})
        self.assertEqual(len(self.feed()['changes']),1)

    def test_quote_escaping_and_different_threads(self):
        v='</script><img src=x onerror=alert(1)>'
        k=self.start(self.c);self.stage(k,dict(self.item,summary=v))
        self.stop(dict(self.c,session_id='other'))
        self.assertFalse(self.feed()['changes'])
        self.stop(self.c)
        self.assertNotIn('<img',(self.data/'feed.js').read_text())
        self.assertEqual(self.feed()['changes'][0]['text'],v)

if __name__=='__main__':unittest.main()
