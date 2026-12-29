"""Local login + mail persistence checks; never touch a real Keychain or mailbox."""
from pathlib import Path
import json,os,sys,tempfile,unittest,shutil,importlib.util
from unittest.mock import Mock,patch
import mail_login as login
import mail_worker as mw

class MemoryKeychain:
    def __init__(self):self.rows={}
    def set_password(self,scope,key,value):self.rows[(scope,key)]=value
    def get_password(self,scope,key):return self.rows[(scope,key)]

def sample():
    item=dict(id='sample',title='虚构日程',time='09:30',date='2027-01-02',wait=False,alarms=[])
    return dict(enabled=True,daily=True,alerts=False,since='2027-01-01T06:00',at='08:00',items=[item],
        stats=dict(date='2027-01-02',recent=0,pending=0))

def sync(box,model):
    return box.update(dict(owner='a'*32,version=box.version,target=box.target,model=model,nonce='b'*32))

@unittest.skipUnless(shutil.which('node') and importlib.util.find_spec('cryptography'),'optional persistent mail provider')
class LoginTests(unittest.TestCase):
    def setUp(self):
        temp=tempfile.TemporaryDirectory();self.addCleanup(temp.cleanup)
        self.folder=Path(temp.name);self.keychain=MemoryKeychain()
        self.t=mw.SMTPTransport('test.invalid',465,'sample'+'@'+'example.invalid','target'+'@'+'example.invalid','app-code-sample')
        self.channel='sample'
    def enroll(self):return login.enroll(self.folder,self.channel,self.t,self.keychain)
    def provider(self):return login.Provider(self.folder,self.channel,lambda:self.keychain)
    def test_idle_service_never_logs_in(self):
        no=Mock(side_effect=AssertionError('no credential lookup before setup'))
        provider=login.Provider(self.folder,self.channel,no)
        b=provider.current()
        self.assertTrue(b.status()['auto'])
        self.assertFalse(b.status()['ready'])
        self.assertFalse(b.status()['enabled'])
        with self.assertRaises(ValueError):sync(b,sample())
        b.tick('2027-01-02T08:05')
        self.assertEqual(list(self.folder.iterdir()),[])
        no.assert_not_called()
    def test_signed_schedule_restarts_dedupes_and_stops(self):
        self.enroll();b=self.provider().current()
        self.assertTrue(b.status()['ready']);self.assertFalse(b.status()['enabled'])
        sync(b,sample())
        for x in self.folder.iterdir():
            self.assertFalse(x.stat().st_mode&0o077)
            for secret in (self.t.password,self.t.host,self.t.sender,self.t.target,'虚构日程'):
                self.assertNotIn(secret,x.read_text())
        with patch.object(mw.SMTPTransport,'deliver') as sink:
            c=self.provider().current()
            self.assertEqual(c.model,sample())
            c.tick('2027-01-02T08:05')
            self.provider().current().tick('2027-01-02T08:06')
            sink.assert_called_once()
            c=self.provider().current()
            sync(c,dict(sample(),enabled=False,items=[]))
            d=self.provider().current()
            self.assertIsNone(d.model)
            d.tick('2027-01-03T08:06')
            sink.assert_called_once()
    def test_account_rotation_and_unauthorized_browser(self):
        p=self.provider();a=self.enroll();b=p.current()
        sync(b,sample())
        with self.assertRaises(ValueError):
            b.update(dict(owner='c'*32,version=b.version,target=b.target,model=sample(),nonce='b'*32))
        self.assertNotEqual(a,self.enroll())
        c=p.current();self.assertTrue(c.status()['ready'])
        self.assertFalse(c.status()['enabled']);self.assertEqual(c.owner,'')
        self.assertIsNone(c.model)
    def test_corrupt_or_locked_is_inert(self):
        self.enroll();b=self.provider().current();sync(b,sample())
        b.store.path.write_text('invalid')
        for x in (self.provider(),login.Provider(self.folder,self.channel,lambda:None)):
            d=x.current()
            self.assertFalse(d.status()['ready'])
            self.assertFalse(d.status()['enabled'])
            self.assertEqual(d.status()['reason'],'locked')
            with patch.object(mw.SMTPTransport,'deliver') as sink:
                d.tick('2027-01-02T09:00');sink.assert_not_called()
    def test_connect_fail_before_submit_can_retry(self):
        self.enroll();b=self.provider().current();sync(b,sample())
        with patch.object(mw.SMTPTransport,'connect',side_effect=ConnectionRefusedError()):
            b.tick('2027-01-02T08:00')
        self.assertTrue(b.status()['offline'])
        self.assertEqual(b.state['delivered'],{})
        with patch.object(mw.SMTPTransport,'deliver') as sink:
            b.tick('2027-01-02T08:01');b.tick('2027-01-02T08:02')
            sink.assert_called_once()
        self.assertFalse(b.status()['offline'])
    def test_login_command_is_user_scoped(self):
        cfg=login.definition(self.folder)
        self.assertEqual(cfg['ProgramArguments'][1:3],['-I','-B'])
        self.assertEqual(cfg['ProgramArguments'][-2:],['serve',str(self.folder)])
        self.assertEqual(cfg['LimitLoadToSessionType'],'Aqua')
        self.assertTrue(cfg['KeepAlive'] and cfg['RunAtLoad'])
        self.assertNotIn(self.t.password,str(cfg))
        with patch.object(login,'PLIST',self.folder/'x.plist'):
            login.PLIST.write_bytes(login.plistlib.dumps(dict(Label='another')))
            with self.assertRaises(ValueError):login.owns(self.folder)
