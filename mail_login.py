"""Per-user macOS login agent for an existing personal progress ledger."""
from __future__ import annotations
from pathlib import Path
import fcntl,hmac,http.client,json,os,plistlib,re,secrets,shutil,subprocess,sys,time
if __name__=='__main__':sys.path.insert(0,str(Path(__file__).resolve().parent))
from readback import settings,check,pack,write,TOKEN
from mail_worker import Mailbox,SMTPTransport,configure,read,run

LABEL='local.jinzhanbu.mail'
SCRIPT=Path(__file__).resolve()
SETUP='mail-account.json'
DOMAIN='gui/'+str(os.getuid())
SERVICE=DOMAIN+'/'+LABEL
PLIST=Path.home()/'Library'/'LaunchAgents'/(LABEL+'.plist')

def native_keychain():
    # Use only macOS Keychain. Never fall back to a file or pass secrets on the command line.
    from keyring.backends.macOS import Keyring
    keychain=Keyring()
    keychain.keychain=None
    return keychain

def cipher():
    from cryptography.fernet import Fernet
    return Fernet

def enroll(folder,channel,transport,keychain):
    account=secrets.token_hex(16)
    payload=pack(dict(v=1,channel=channel,account=account,key=cipher().generate_key().decode(),
        host=transport.host,port=transport.port,sender=transport.sender,target=transport.target,password=transport.password))
    keychain.set_password(LABEL,account,payload)
    check(keychain.get_password(LABEL,account)==payload)
    # The pointer is published only after a successful round trip. A new account
    # cannot load another account's schedule, even with the same address.
    write(folder/SETUP,pack(dict(v=1,channel=channel,account=account)))
    return account

class Schedule:
    def __init__(self,folder,channel,account,key):
        check(TOKEN.fullmatch(account))
        self.path=folder/('mail-schedule-'+account+'.enc')
        self.cipher=cipher()(key.encode())
        self.channel=channel;self.account=account
    def save(self,owner,model):
        if not model['enabled']:
            write(self.path,'')
            return
        value=pack(dict(v=1,channel=self.channel,account=self.account,owner=owner,model=model))
        write(self.path,self.cipher.encrypt(value.encode()).decode('ascii'))
    def load(self):
        check(not self.path.is_symlink())
        if not self.path.exists() or not self.path.stat().st_size:return None
        check(self.path.stat().st_size<=3000000)
        obj=json.loads(self.cipher.decrypt(self.path.read_bytes()))
        check(obj['v']==1 and obj['account']==self.account and obj['channel']==self.channel)
        return obj

class Provider:
    """Wait locally until setup. Do not open Keychain or use SMTP while unconfigured."""
    def __init__(self,folder,channel,keychain=native_keychain):
        self.folder=folder;self.channel=channel;self.keychain=keychain
        self.box=None;self.account=None;self.retry=0
    def current(self):
        try:
            info=read(self.folder/SETUP,None)
            if info is None:
                if self.account!='' or self.box is None:
                    self.box=Mailbox(self.folder,None,reason='setup')
                    self.account=''
                return self.box
            check(info.get('v')==1 and info.get('channel')==self.channel and TOKEN.fullmatch(info['account']))
            slot=info['account']
            if self.account==slot and (self.box.transport or time.monotonic()<self.retry):return self.box
            self.account=slot
            raw=self.keychain().get_password(LABEL,slot)
            obj=json.loads(raw)
            check(obj['v']==1 and obj['channel']==self.channel and obj['account']==slot)
            check(obj['port'] in (465,587) and obj['password'])
            t=SMTPTransport(obj['host'],obj['port'],obj['sender'],obj['target'],obj['password'])
            saved=Schedule(self.folder,self.channel,slot,obj['key'])
            self.box=Mailbox(self.folder,t,store=saved)
        except Exception:
            self.retry=time.monotonic()+60
            self.box=Mailbox(self.folder,None,reason='locked')
        return self.box

def command(*parts):
    return subprocess.run(['/bin/launchctl',*map(str,parts)],capture_output=True,timeout=15)
def definition(folder):
    node=shutil.which('node')
    check(node and Path(node).is_absolute())
    path=str(Path(node).parent)+':/usr/bin:/bin:/usr/sbin:/sbin'
    return dict(Label=LABEL,ProgramArguments=[sys.executable,'-I','-B',str(SCRIPT),'serve',str(folder)],
        EnvironmentVariables={'PATH':path,'PYTHONUTF8':'1'},RunAtLoad=True,KeepAlive=True,
        ProcessType='Background',ThrottleInterval=30,LimitLoadToSessionType='Aqua')
def owns(folder):
    check(not PLIST.is_symlink() and not PLIST.parent.is_symlink())
    if not PLIST.exists():return False
    info=plistlib.loads(PLIST.read_bytes())
    check(info.get('Label')==LABEL and info.get('ProgramArguments',[])[1:]==['-I','-B',str(SCRIPT),'serve',str(folder)])
    return True
def active(folder):
    result=command('print',SERVICE)
    if result.returncode:return False
    check(str(PLIST) in result.stdout.decode(errors='replace'))
    return True

def agent_status(folder):
    # A PID alone does not prove that the page can talk to the login agent.
    js=(folder/'mail-live.js').read_text().strip()
    check(js.startswith('window.progressMail(') and js.endswith(');'))
    spec=json.loads(js.split('(',1)[1][:-2])
    port=spec['port'];check(type(port) is int and 1024<=port<=65535)
    secret=bytes.fromhex(spec['key']);check(len(secret)==32)
    def mac(s):return hmac.digest(secret,s.encode(),'sha256').hex()
    payload=pack(dict(nonce=secrets.token_hex(16)))
    signature=mac('status:'+payload)
    client=http.client.HTTPConnection('127.0.0.1',port,timeout=3)
    try:
        client.request('POST','/status',body=signature+'\n'+payload,headers={'Origin':'null','Content-Type':'text/plain'})
        response=client.getresponse();check(response.status==200)
        auth,body=response.read(8192).decode().split('\n',1)
        check(hmac.compare_digest(auth,mac(signature+':'+body)))
        data=json.loads(body);check(data['auto'])
        return data
    finally:client.close()
def wait_ready(folder,account=None):
    deadline=time.monotonic()+16
    while time.monotonic()<deadline:
        try:
            data=agent_status(folder)
            if account is None or data['account']==account:return data
        except (KeyError,TypeError,ValueError,OSError,http.client.HTTPException):pass
        time.sleep(.25)
    raise RuntimeError('未能连到本机邮件程序，请检查「系统设置 → 通用 → 登录项与扩展」和钥匙串。')
def show(data):
    if data['reason']=='setup':print('登录自启已就绪。尚未设置邮箱，不会发信。')
    elif data['reason']=='locked':print('无法读取钥匙串或已保存日程，发送已暂停。')
    elif data['uncertain']:print('有一封投递结果不明，请核对收件箱。')
    elif data['offline']:print('暂时无法连接邮箱，将自动重试。')
    elif data['enabled']:print('登录自启已就绪，邮件已启用。')
    else:print('登录自启已就绪，请在进展簿「提醒与邮件」里选择邮件类型并核对地址。')

def install(folder):
    check(sys.platform=='darwin' and os.getuid()!=0)
    native_keychain();cipher()
    spec=definition(folder)
    PLIST.parent.mkdir(mode=0o700,parents=True,exist_ok=True)
    prior=owns(folder)
    if prior:check(plistlib.loads(PLIST.read_bytes())==spec)
    if active(folder):
        check(prior)
        return wait_ready(folder)
    with (folder/'.mail.lock').open('a') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
    if not prior:
        with PLIST.open('xb') as f:
            f.write(plistlib.dumps(spec));f.flush();os.fsync(f.fileno())
    try:
        check(subprocess.run(['/usr/bin/plutil','-lint',str(PLIST)],capture_output=True).returncode==0)
        result=command('bootstrap',DOMAIN,PLIST)
        if result.returncode and not active(folder):raise RuntimeError('登录项加载失败。请检查当前用户的后台登录项权限。')
        return wait_ready(folder)
    except BaseException:
        if not prior and owns(folder):
            if active(folder):command('bootout',SERVICE)
            if not active(folder) and plistlib.loads(PLIST.read_bytes())==spec:PLIST.unlink()
        raise

def uninstall(folder):
    if not owns(folder):return
    if active(folder):
        check(command('bootout',SERVICE).returncode==0)
        for _ in range(40):
            if not active(folder):break
            time.sleep(.15)
        check(not active(folder))
    check(owns(folder))
    PLIST.unlink()
    write(folder/'mail-live.js','window.progressMail(null);\n')

def main():
    os.umask(0o077)
    action=sys.argv[1];folder=Path(sys.argv[2]).resolve(strict=True)
    cfg,_,_=settings(folder)
    check(folder.stat().st_uid==os.getuid() and folder.stat().st_mode&0o077==0)
    if action=='serve':
        run(folder,None,provider=Provider(folder,cfg['channel']))
    elif action=='status':
        check(owns(folder) and active(folder));show(wait_ready(folder))
    elif action=='install':show(install(folder))
    elif action=='setup':
        current=install(folder)
        show(current)
        if current['ready'] and input('已配置邮箱。仅需更换邮箱或授权码时输入 CHANGE，直接回车退出 > ').strip()!='CHANGE':return
        t=configure(remember=True)
        account=enroll(folder,cfg['channel'],t,native_keychain())
        show(wait_ready(folder,account))
        print('设置已保存。可以关掉终端，之后登录会自动运行。')
    elif action=='uninstall':
        print('将停止本机邮件并移除登录项。保留浏览器设置、加密日程及钥匙串，重新安装后可恢复。')
        if input('确定停用请输入 STOP > ').strip()=='STOP':
            uninstall(folder)
            print('已停止并移除登录自启。')
    else:raise ValueError()

if __name__=='__main__':
    try:main()
    except (KeyboardInterrupt,EOFError):print('已取消。')
    except BlockingIOError:print('另一个发送进程正在运行，请先停止手动发送窗口。');sys.exit(1)
    except RuntimeError as exc:
        if type(exc) is RuntimeError and str(exc).startswith(('未能连到','登录项加载失败')):print(str(exc))
        else:print('设置未完成，请检查登录项和本机钥匙串权限。')
        sys.exit(1)
    except Exception:
        print('未能完成，请检查当前用户、邮件服务、登录项或钥匙串。')
        sys.exit(1)
