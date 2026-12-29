from pathlib import Path
from tempfile import TemporaryDirectory
import json,unittest
from agent_bridge import handle
import demo_adapter,turn

class Adapter(unittest.TestCase):
    def setUp(self):
        self.tmp=TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.work=Path(self.tmp.name).resolve()/'project'
        self.data=demo_adapter.fixture(self.work)
        self.base=dict(root=True,cwd=str(self.work),workspaces=[str(self.work)],session='abc',turn='a')
        self.msg='我已核完，符合预期。'
        self.change=dict(project='s2',kind='accept',by='user',summary='本人验收通过。',evidence=self.msg)
        self.begin=dict(self.base,event='begin',prompt=self.msg)
    def send(self,**ev):return handle(self.data,'garden',dict(self.base,**ev))
    def state(self):return json.loads((self.data/'state.json').read_text())
    def test_unregistered_scope_and_non_root_rejected(self):
        for patch in [dict(root=False),dict(cwd=str(self.work.parent)),dict(workspaces=[str(self.work),str(self.work.parent)])]:
            self.assertFalse(self.send(**dict(self.begin,**patch)))
        with self.assertRaises(turn.Refused):handle(self.data,'unknown',self.begin)
        with self.assertRaises(turn.Refused):self.send(**self.begin,extra='hidden')
        self.assertFalse(self.state()['active'])
    def test_per_turn_ticket_and_privacy(self):
        a=self.send(**self.begin)
        self.assertFalse(self.send(**self.begin))
        self.assertNotIn(a['ticket'],a['context'])
        self.assertNotIn(self.msg,turn.encode(self.state()))
        b=self.send(**dict(self.begin,turn='b'))
        proposal=dict(v=1,changes=[self.change])
        with self.assertRaises(turn.Refused):self.send(event='propose',proposal=proposal,ticket=b['ticket'])
        for diff in [dict(evidence='别人说的'),dict(by='agent'),dict(summary='token=notreal')]:
            with self.assertRaises(turn.Refused):
                self.send(event='propose',proposal=dict(v=1,changes=[dict(self.change,**diff)]),ticket=a['ticket'])
        self.assertEqual(self.send(event='propose',proposal=proposal,ticket=a['ticket']),{'staged':1})
        self.assertFalse(self.state()['events'])
        end=dict(event='end',status='completed',ticket=a['ticket'])
        self.assertEqual(self.send(**end),{'queued':1})
        self.assertFalse(self.send(**end))
        self.assertEqual(self.send(**dict(end,turn='b',ticket=b['ticket'])),{'queued':0})
        self.assertEqual([s['source'] for s in self.state()['events']],['花园助手'])
    def test_unknown_endings_fail_closed(self):
        for status in ['cancelled','failed','in_progress',None]:
            args=dict(turn='t'+str(status))
            slot=self.send(**dict(self.begin,**args))
            args['ticket']=slot['ticket']
            self.send(**args,event='propose',proposal=dict(v=1,changes=[self.change]))
            self.assertEqual(self.send(**args,event='end',status=status),{'queued':0})
        self.assertFalse(self.state()['events'])
        self.assertFalse(self.state()['active'])


class Workspace(unittest.TestCase):
    def setUp(self):
        self.tmp=TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root=Path(self.tmp.name).resolve()/'independent demo'
    def sig(self):
        return {str(p):(p.stat().st_mtime_ns,p.read_bytes()) for p in self.root.rglob('*') if p.is_file()}
    def test_doctor_is_readonly_and_rejects_broken_feed(self):
        import setup_local as cli
        result=cli.init(self.root,'orchid','兰花助手')
        self.assertEqual((result['received'],result['host_verified']),(0,False))
        self.assertFalse(any(p.name in ('.agents','.codex','.gemini') for p in self.root.rglob('*')))
        before=self.sig()
        self.assertEqual(cli.doctor(self.root),result)
        self.assertEqual(self.sig(),before)
        for demo in (True,False):
            with self.assertRaises(FileExistsError):cli.init(self.root,demo=demo)
            self.assertEqual(self.sig(),before)
        (self.root/'data/feed.js').write_text('not a feed')
        broken=self.sig()
        with self.assertRaises(ValueError):cli.doctor(self.root)
        self.assertEqual(self.sig(),broken)
    def test_no_reuse_or_reserved_names(self):
        import setup_local as cli
        for source,label in [('codex','兰花助手'),('test','Antigravity'),('bad/label','orchid'),('safe','   ')]:
            with self.assertRaises(turn.Refused):cli.init(self.root,source,label)
            self.assertFalse(self.root.exists())
        self.root.symlink_to(self.root.parent,target_is_directory=True)
        with self.assertRaises(FileExistsError):cli.init(self.root)
    def test_host_client_uses_structured_suggestions(self):
        import setup_local as cli
        from host_client import HostTurn
        cli.init(self.root,'orchid','兰花助手')
        data=self.root/'data'
        def start(n):
            obj=HostTurn(data,'orchid',session='lab',turn_id=n,cwd=self.root,workspaces=[self.root],root=True)
            context=obj.begin('请复查。')
            self.assertNotIn(str(self.root),context)
            self.assertIn('progress_propose',context)
            return obj
        good=start('1')
        bad=start('2')
        row=dict(project='s1',by='agent',kind='update',summary='已完成首轮清点。',
                 evidence='记录表已有样本总数。',status='等反馈',blocker='缺少第二天的观察值。', next='收齐观察值后比较两组。')
        self.assertEqual(good.progress_propose(dict(v=1,changes=[row])),dict(staged=1))
        with self.assertRaises(turn.Refused):
            bad.progress_propose(dict(v=1,changes=[dict(row,status='已完成')]))
        self.assertEqual(bad.end('completed'),dict(queued=0))
        self.assertEqual(good.end('completed'),dict(queued=1))
        self.assertEqual(good.end('completed'),{})
        with self.assertRaises(turn.Refused):good.progress_propose(dict(v=1,changes=[]))
        self.assertEqual(cli.doctor(self.root)['received'],1)
        feed=json.loads((data/'feed.js').read_text().split('(',1)[1].rsplit(')',1)[0])
        self.assertEqual(feed['sources']['兰花助手']['failed'],1)
        self.assertEqual(feed['changes'][0]['source'],'兰花助手')
        for k in ('status','next','blocker'):
            self.assertEqual(feed['changes'][0][k],row[k])
    def test_cli_demo_and_doctor(self):
        import setup_local as cli
        import subprocess,sys
        def invoke(action):
            p=subprocess.run([sys.executable,'-B',cli.__file__,action,str(self.root)],
                             capture_output=True,text=True,check=True,timeout=30)
            return json.loads(p.stdout.splitlines()[0])
        self.assertEqual(invoke('demo')['received'],1)
        self.assertEqual(invoke('doctor')['active'],0)
    def test_bounded_source_archive(self):
        from source_bundle import package,FILES
        from zipfile import ZipFile
        from io import BytesIO
        import shutil
        src=Path(__file__).resolve().parents[1]
        for name in FILES:
            dest=self.root/name
            dest.parent.mkdir(parents=True,exist_ok=True)
            shutil.copyfile(src/name,dest)
        sentinel='NO_LOCAL_'+'BOOTSTRAP_DATA'
        (self.root/'private.json').write_text(sentinel)
        clean=package(self.root)
        with ZipFile(BytesIO(clean)) as content:
            self.assertEqual(sorted(content.namelist()),sorted('progress-turn/'+n for n in FILES))
            self.assertTrue(all(sentinel.encode() not in content.read(n) for n in content.namelist()))
        (self.root/'README.md').write_text('/'+'home'+'/'+'sample'+'/local-only')
        with self.assertRaises(ValueError):package(self.root)
