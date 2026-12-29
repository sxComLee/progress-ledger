"""Synthetic, process-local project isolation tests. No live user profile is required."""
import json,os,sys,tempfile,unittest
from pathlib import Path
from unittest.mock import patch
import readback as rb,turn

class Readback(unittest.TestCase):
    def setUp(self):
        d=tempfile.TemporaryDirectory()
        self.addCleanup(d.cleanup)
        root=Path(d.name).resolve()
        self.scope=root/'garden'
        self.folder=self.scope/'data'
        self.single=self.scope/'pots'
        self.shared=self.scope/'common'
        self.out=root/'out'
        for p in (self.folder,self.single,self.shared,self.out):p.mkdir(parents=True)
        self.profile=dict(channel='local',projects={'x':'香草','y':'番茄'},scope=[str(self.scope)],
            roots={str(self.single):['x'],str(self.shared):[],str(self.scope):[]})
        (self.folder/'profile.json').write_text(turn.encode(self.profile))
        rb.configure(self.folder,self.scope/'index.html',self.scope,[self.shared])
        self.doc=dict(v=1,pid='x',name='香草',channel='local',fields={'act':'先检查花盆'},base=rb.BASE,rev='a'*32)
        self.assertTrue(rb.publish(self.folder,self.doc,turn))

    def read(self,cwd,prompt='继续',**extra):
        data=dict(cwd=str(cwd),workspacePaths=[str(cwd)])
        data.update(extra)
        with patch.object(rb,'wake'):
            try:return rb.context(self.folder,turn,'antigravity',data,turn.allowed(self.folder,str(cwd)),prompt)
            except (ValueError,TypeError,KeyError):return ''

    def test_folder_and_shared(self):
        self.assertIn('先检查花盆',self.read(self.single))
        self.assertIn('先检查花盆',self.read(self.shared,'项目：香草\n继续'))
        for s in ('香草','我说项目：香草','项目：香草\n项目：番茄','项目：番茄','话题\n项目：香草'):
            self.assertFalse(self.read(self.shared,s))
        self.assertFalse(self.read(self.single,'项目：番茄'))

    def test_unknown_mounts(self):
        for mounts in ([],[str(self.out)],[str(self.shared),str(self.single)]):
            self.assertFalse(self.read(self.single,workspacePaths=mounts))
        self.assertFalse(self.read(self.single,workspace_paths=[str(self.out)]))
        self.assertFalse(self.read(self.scope,'项目：香草'))

    def test_only_requested_file(self):
        calls=[]
        raw=rb.file_obj
        with patch.object(rb,'file_obj',side_effect=lambda p:calls.append(p.name) or raw(p)):
            self.assertIn('先检查花盆',self.read(self.single))
        self.assertEqual(set(calls),{'profile.json','readback.json','x.json'})

    def test_no_receipts_or_secrets(self):
        for fields in ({'quote':'不能读原文'},{'raw':'未确认'},{'act':'验证码 1234'},{'result':['长'*210]},{'act':'mail'+'@'+'example.org'}):
            with self.assertRaises(ValueError):rb.publish(self.folder,dict(self.doc,fields=fields),turn)
        self.assertIn('先检查花盆',self.read(self.single))

    def test_replay_and_revoke(self):
        self.assertTrue(rb.publish(self.folder,self.doc,turn))
        self.assertTrue(rb.publish(self.folder,dict(self.doc,base='a'*32,rev='b'*32,fields={}),turn))
        self.assertFalse(rb.publish(self.folder,self.doc,turn))
        self.assertFalse(self.read(self.single))

    def test_no_cross_channel(self):
        for change in ({'channel':'other'},{'name':'番茄'},{'pid':'../x'}):
            with self.assertRaises((KeyError,ValueError)):rb.publish(self.folder,dict(self.doc,**change),turn)
        self.assertIn('先检查花盆',self.read(self.single))

    def test_disabled_and_symlink(self):
        path=self.folder/'confirmed/x.json'
        target=self.out/'moved'
        path.rename(target);path.symlink_to(target)
        self.assertFalse(self.read(self.single))
        with self.assertRaises(ValueError):rb.publish(self.folder,self.doc,turn)
        path.unlink();target.rename(path)
        (self.folder/'readback.json').write_text('{}')
        self.assertFalse(self.read(self.single))

    def test_no_overwrite_configuration(self):
        with self.assertRaises(ValueError):rb.configure(self.folder,self.scope/'index.html',self.scope,[self.shared])
        self.assertIn('先检查花盆',self.read(self.single))
