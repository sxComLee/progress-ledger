from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from tempfile import TemporaryDirectory
import os, unittest

import build, ledger, ledger_cli, readback, sync_port, turn

def sample(n=1):
    return dict(id=turn.digest('row',n),at='2026-05-01T00:00:00+08:00',source='Local',text='已核样张',thread='local',
                evidence='原话仅限本地',kind='update',by='agent',ref='unit',project='s0',hint='')

class TestSQLite(unittest.TestCase):
    def setUp(self):
        tmp=TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root=Path(tmp.name).resolve()
        self.folder=self.root/'data'
        self.doc=build.example()
        self.doc['edition']='personal'
        self.doc['items'][0]['history']=[['2026-05-01','校稿','已核原稿']]
        self.doc['decisions']=[dict(id=turn.digest('past'),pid='s0',skip=False,annotation='私有注释')]
        self.folder.mkdir(mode=0o700)
        self.profile=dict(channel='local',scope=[str(self.root)],roots={str(self.root):[]},
                          projects={e['id']:e['sub'] for e in self.doc['items']})
        turn.atomic(self.folder/'profile.json',turn.encode(self.profile))
        readback.configure(self.folder,self.root/'index.html',self.root,[self.root])
        turn.refresh(self.folder)
        record=dict(v=1,name=self.profile['projects']['s0'],channel='local',pid='s0',
                    fields={'act':'仅回读确认项'},at=turn.now(),rev=readback.BASE)
        self.old=self.folder/'confirmed/s0.json'
        turn.atomic(self.old,turn.encode(record))
        self.instance=ledger_cli.seed_database(self.folder,self.doc,archives={'older':{'legacy':1}})['instance']

    def req(self,op='open',**opts):
        return ledger.apply(self.folder,dict(instance=self.instance,op=op,**opts),
                            lambda fields:readback.validate_fields(fields,turn))
    def save(self,base=1,change='编辑',brief=None):
        doc=self.req()['doc']
        doc['items'][0]['goal']=change
        return self.req('commit',rev=base,doc=doc,briefs=brief or {})

    def test_round_trip_and_zero_base(self):
        self.assertEqual(self.req()['doc'],self.doc)
        self.assertEqual(ledger.projection(self.folder,'s0')['rev'],readback.BASE)
        self.assertEqual(os.stat(self.folder/ledger.NAME).st_mode&0o077,0)
        self.assertIn('仅回读确认项',readback.summary(self.folder,'s0',self.profile,turn))
        self.assertNotIn('私有注释',readback.summary(self.folder,'s0',self.profile,turn))

    def test_refuse_reinitialization_and_bad_identity(self):
        with self.assertRaises(ValueError):ledger_cli.seed_database(self.folder,self.doc)
        self.instance='f'*32
        with self.assertRaises(ValueError):self.req()

    def test_hook_inbox_arrival_during_review_and_replay(self):
        before=self.req()
        with turn.locked(self.folder) as s:s['events']=[sample(2),sample(1)]
        turn.refresh(self.folder)
        self.req('commit',doc=before['doc'],rev=before['rev'])
        self.assertEqual(self.req()['packet']['changes'],[sample(2),sample(1)])
        self.assertEqual(self.req()['doc']['decisions'],self.doc['decisions'])
        self.assertNotIn('packet',self.req('poll',cursor=self.req()['cursor']))

    def test_store_outage_keeps_hook_journal(self):
        db=self.folder/ledger.NAME
        tmp=self.folder/'held'
        db.rename(tmp)
        with turn.locked(self.folder) as state:state['events']=[sample()]
        self.assertFalse(db.exists())
        self.assertEqual(ledger_cli.load(self.folder/'state.json')['events'],[sample()])
        tmp.rename(db)
        # Opening the page must also recover before another hook runs.
        self.assertEqual(self.req()['packet']['changes'],[sample()])

    def test_immutable_evidence_and_atomic_partial_failure(self):
        with turn.locked(self.folder) as s:s['events']=[sample()]
        doc={**self.doc,'inbox':[sample(3),dict(sample(),evidence='不同原话')]}
        with self.assertRaises(ledger.Conflict):self.req('commit',rev=1,doc=doc)
        self.assertEqual(self.req()['packet']['changes'],[sample()])
        with self.assertRaises(ValueError):self.save(brief={'s0':dict(paused=False,fields={'raw':'不能分享'})})
        self.assertEqual(self.req()['rev'],1)
        self.assertEqual(self.req()['doc'],self.doc)

    def test_sibling_clients_cannot_clobber(self):
        def attempt(i):
            try:return self.save(change='窗口'+str(i))['rev']
            except ledger.Conflict:return 0
        with ThreadPoolExecutor(max_workers=4) as pool:
            self.assertEqual(sorted(pool.map(attempt,range(4))),[0,0,0,2])

    def test_independent_backup_recovery_and_no_overwrite(self):
        self.save()
        dest=self.root/'archive.sqlite3'
        ledger.backup(self.folder,dest)
        with self.assertRaises(FileExistsError):ledger.backup(self.folder,dest)
        self.save(2,change='下一次编辑')
        db=ledger.open_db(dest,True)
        try:
            self.assertEqual(ledger.document(db)['items'][0]['goal'],'编辑')
            self.assertEqual(db.execute('pragma integrity_check').fetchone()[0],'ok')
            self.assertEqual(db.execute('select count(*) from archives').fetchone()[0],1)
        finally:db.close()

    def test_legacy_copy_never_autoconfirms(self):
        doc=self.req()['doc']
        doc['items'][0]['goal']='旧窗口的值'
        self.assertEqual(self.req('preserve',doc=doc),self.req('preserve',doc=doc))
        self.assertEqual(self.req()['doc'],self.doc)
        self.assertFalse(readback.publish(self.folder,{},turn))

    def test_projection_pause_and_restore(self):
        self.save(brief={'s0':dict(paused=False,fields={'goal':'编辑'})})
        self.assertEqual(ledger.projection(self.folder,'s0')['fields'],{'goal':'编辑'})
        self.req('sharing',rev=2,briefs={'s0':dict(paused=True,fields={})})
        self.assertFalse(readback.summary(self.folder,'s0',self.profile,turn))
        self.assertIn('仅回读确认项',self.old.read_text())
        with self.assertRaises(ValueError):self.save(3,brief={'s0':dict(paused=False,fields={'goal':'未授权'})})
        self.assertTrue(self.req()['queue']['s0']['paused'])

    def test_preferences(self):
        v={'alerts':False,'daily':False,'enabled':False}
        self.req('preferences',rev=1,name='.mail-prefs.v1',value=v)
        self.assertEqual(self.req()['prefs']['.mail-prefs.v1'],v)
        with self.assertRaises(ledger.Conflict):self.save()
        with self.assertRaises(ValueError):self.req('preferences',rev=2,name='other',value={})

    def test_sync_port_cursors_and_untrusted_incoming(self):
        port=sync_port.LocalSync(self.folder)
        with turn.locked(self.folder) as s:s['events']=[sample()]
        first=port.pull(0,1)
        self.assertEqual(len(first['events']),1)
        self.assertEqual(port.pull(first['next'])['events'],[])
        self.assertNotIn('原话',str(first))
        self.assertNotIn('私有注释',str(port.current('s0')))
        self.assertEqual(port.stage('local','a',1,{'goal':'仅暂存'}),'pending')
        self.assertEqual(port.stage('local','a',1,{'goal':'仅暂存'}),'duplicate')
        self.assertEqual(port.stage('local','b',0,{'goal':'过期'}),'conflict')
        self.assertEqual(self.req()['doc'],self.doc)
        self.req('sharing',rev=1,briefs={'s0':dict(paused=True,fields={})})
        self.assertEqual(port.pull(first['next'])['events'][0]['operation'],'remove')
        self.assertEqual(port.current('s0')['fields'],{})

if __name__=='__main__':unittest.main()
