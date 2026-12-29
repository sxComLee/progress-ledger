"""Opt-in, local email process. No credentials in configuration or browser storage."""
from datetime import datetime,timedelta,timezone
from email.message import EmailMessage
from email.utils import formatdate,make_msgid
from email.policy import SMTP
from getpass import getpass
from pathlib import Path
import fcntl,hmac,json,os,re,secrets,shutil,smtplib,ssl,subprocess,sys,threading,time
if __name__=='__main__':sys.path.insert(0,str(Path(__file__).resolve().parent))
from readback import Receiver,HTTPServer,settings,pack,write,check,TOKEN

TZ=timezone(timedelta(hours=8))
RULE={'id','kind','mode','freq','start','end','times','calendar','leap','short','select','month','day','nth','weekday','days','untilTime','dates','every','advance','cursor','enabledAt'}
CLOCK=re.compile(r'(?:[01]\d|2[0-3]):[0-5]\d')
MINUTE=re.compile(r'\d{4}-\d\d-\d\dT\d\d:\d\d')
ID=re.compile(r'[\w-]{1,80}')
def now():
    return datetime.now(TZ).isoformat(timespec='minutes')[:16]
def read(p,default):
    check(not p.is_symlink())
    return json.loads(p.read_text(encoding='utf8')) if p.exists() else default

def validate(model):
    check(set(model)-{'alerts'}=={'enabled','daily','at','since','items','stats'} and type(model.get('alerts',True)) is bool)
    check(all(type(model[k]) is bool for k in ('enabled','daily')))
    check(CLOCK.fullmatch(model['at']) and MINUTE.fullmatch(model['since']))
    stats=model['stats']
    check(set(stats)=={'date','recent','pending'} and re.fullmatch(r'\d{4}-\d\d-\d\d',stats['date']))
    check(all(type(stats[k]) is int and stats[k]>=0 for k in ('recent','pending')))
    check(type(model['items']) is list and len(model['items'])<=5000)
    for item in model['items']:
        check(set(item)=={'title','id','date','time','wait','alarms'} and ID.fullmatch(item['id']))
        check(type(item['title']) is str and len(item['title'])<=180 and not re.search(r'[\x00-\x1f]',item['title']))
        check(type(item['wait']) is bool and (not item['date'] or re.fullmatch(r'\d{4}-\d\d-\d\d',item['date'])))
        check(not item['time'] or CLOCK.fullmatch(item['time']))
        check(type(item['alarms']) is list and len(item['alarms'])<=100)
        for rule in item['alarms']:
            check(set(rule)<=RULE and ID.fullmatch(rule['id']))
            check(not rule.get('enabledAt') or MINUTE.fullmatch(rule['enabledAt']))
            check(not rule.get('cursor') or MINUTE.fullmatch(rule['cursor']))
            for k,x in rule.items():
                if k=='id':continue
                check(all(type(v) is int or type(v) is str and re.fullmatch('[a-zA-Z0-9:-]{0,24}',v) for v in (x if type(x) is list else [x])) or k=='leap' and x=='both')
    return model

def compute(model,minute,lower):
    node=shutil.which('node')
    check(node and Path(node).is_absolute())
    script="""const c=require('./web/alarm.js'),x=JSON.parse(require('fs').readFileSync(0,'utf8'));
    for(const r of x.model.items)for(const q of r.alarms){if(c.issue(q))throw Error('rule')}
    process.stdout.write(JSON.stringify(c.mail(x.model,x.minute,x.lower)))"""
    proc=subprocess.run([node,'-e',script],cwd=Path(__file__).resolve().parent,
        input=pack(dict(model=model,minute=minute,lower=lower)),text=True,stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,timeout=12,env={'PATH':os.environ.get('PATH','')})
    check(proc.returncode==0)
    return json.loads(proc.stdout)

def message(sender,recipient,notice):
    mail=EmailMessage(policy=SMTP)
    mail['Subject']='进展簿 · '+notice['subject']
    mail['From']=sender;mail['To']=recipient;mail['Date']=formatdate(localtime=True)
    mail['Message-ID']=make_msgid(domain=sender.split('@')[-1])
    mail.set_content(notice['body']+'\n\n由本机进展簿发送。请在「提醒与邮件」中调整或停用。',charset='utf-8')
    return mail

class NotConnected(Exception):
    """The network was unavailable before any mail was submitted."""

class SMTPTransport:
    def __init__(self,host,port,sender,recipient,password):
        self.host,self.port,self.sender,self.target,self.password=host,port,sender,recipient,password
    def connect(self):
        context=ssl.create_default_context()
        if self.port==465:s=smtplib.SMTP_SSL(self.host,self.port,timeout=12,context=context)
        else:
            s=smtplib.SMTP(self.host,self.port,timeout=12)
            s.starttls(context=context)
        s.login(self.sender,self.password)
        return s
    def deliver(self,mail):
        try:
            connection=self.connect()
        except (smtplib.SMTPException,ssl.SSLError):
            raise
        except OSError as exc:
            raise NotConnected() from exc
        with connection as client:
            check(not client.send_message(mail,from_addr=self.sender,to_addrs=[self.target]))

class Mailbox:
    def __init__(self,folder,transport,*,store=None,reason=""):
        self.folder=folder; self.transport=transport
        self.path=folder/'mail-state.json'
        self.lock=threading.RLock()
        self.version=secrets.token_hex(16)
        self.state=read(self.path,{'delivered':{},'until':''})
        self.owner='';self.model=None;self.failed=False;self.offline=False
        self.store=store
        self.reason=reason
        self.target=transport.target if transport else ''
        if store:
            saved=store.load()
            if saved:
                check(TOKEN.fullmatch(saved['owner']))
                model=validate(saved['model'])
                check(model['enabled'])
                compute(model,now(),now())
                self.owner=saved['owner'];self.model=model
    def status(self):
        with self.lock:
            return dict(target=self.target,owner=self.owner,version=self.version,uncertain=self.failed,
                auto=bool(self.store or self.reason),ready=bool(self.transport),reason=self.reason,
                account=self.store.account if self.store else '',offline=self.offline,
                enabled=bool(self.model and self.model['enabled']))
    def update(self,body):
        with self.lock:
            check(set(body)=={'owner','target','version','model','nonce'} and TOKEN.fullmatch(body['owner']))
            check(self.transport and (not self.owner or self.owner==body['owner']))
            check(self.version==body['version'] and self.target==body['target'])
            model=validate(body['model'])
            if model!=self.model:
                if model['enabled']:compute(model,now(),now())
                if self.store:self.store.save(body['owner'],model)
                self.model=model
                self.owner=body['owner'] if model['enabled'] else ''
                if not model['enabled']:self.offline=False;self.failed=False
                self.version=secrets.token_hex(16)
                self.state['until']=''
                self.processed=None
            return dict(self.status(),ok=True)
    def tick(self,minute):
        with self.lock:
            if not self.model or not self.model['enabled'] or getattr(self,'processed',None)==minute:return
            stamp=datetime.fromisoformat(minute)
            start=(stamp-timedelta(hours=24)).isoformat(timespec='minutes')
            lower=max(start,self.state['until'] or start)
            if lower>minute:lower=minute
            jobs=compute(self.model,minute,lower)
            # Persist an attempt before SMTP. An ambiguous completion cannot lead to an automatic duplicate.
            for job in jobs:
                k=job['key']
                if k in self.state['delivered']:continue
                msg=message(self.transport.sender,self.target,job)
                self.state['delivered'][k]={'at':minute,'status':'uncertain'}
                write(self.path,pack(self.state))
                try:
                    self.transport.deliver(msg)
                    self.state['delivered'][k]['status']='sent'
                    self.offline=False
                    print(minute,'投递完成',flush=True)
                except NotConnected:
                    # No message reached SMTP. Retry next minute, keeping the original window.
                    self.state['delivered'].pop(k)
                    self.offline=True
                    write(self.path,pack(self.state));self.processed=minute
                    return
                except Exception:
                    self.failed=True
                    print(minute,'未能确认投递，请核对收件箱和发件服务。本次不会重复发信。',flush=True)
                write(self.path,pack(self.state))
            self.state['until']=minute
            cutoff=(stamp-timedelta(days=35)).isoformat(timespec='minutes')
            self.state['delivered']={k:t for k,t in self.state['delivered'].items() if t['at']>=cutoff}
            write(self.path,pack(self.state));self.processed=minute

class Handler(Receiver):
    def allowed(self):
        return self.headers.get_all('Origin')==['null'] and self.headers.get_all('Host')==['127.0.0.1:'+str(self.server.server_port)] and self.path in ('/status','/snapshot')
    def do_POST(self):
        try:
            check(self.allowed() and self.headers.get_content_type()=='text/plain' and 'Transfer-Encoding' not in self.headers)
            size=int(self.headers['Content-Length']);check(0<size<=2000000)
            signature,body=self.rfile.read(size).decode().split('\n',1)
            def mac(s):return hmac.digest(self.server.key,s.encode(),'sha256').hex()
            check(hmac.compare_digest(signature,mac(self.path[1:]+':'+body)))
            obj=json.loads(body);check(TOKEN.fullmatch(obj['nonce']))
            reply=self.server.box.status() if self.path=='/status' else self.server.box.update(obj)
            text=pack(reply)
            return self.reply(200,mac(signature+':'+text)+'\n'+text)
        except Exception:self.reply(403)

def run(folder,transport,stop=None,*,provider=None):
    cfg,_,_=settings(folder)
    with (folder/'.mail.lock').open('a') as fd,HTTPServer(('127.0.0.1',0),Handler) as server:
        fcntl.flock(fd,fcntl.LOCK_EX|fcntl.LOCK_NB)
        server.box=provider.current() if provider else Mailbox(folder,transport)
        server.key=secrets.token_bytes(32)
        server.timeout=2 if provider else 1
        server.handle_error=lambda *a:None
        live=folder/'mail-live.js'
        spec=pack(dict(channel=cfg['channel'],key=server.key.hex(),port=server.server_port))
        write(live,'window.progressMail('+spec+');\n')
        if not provider:print('本机发送窗口就绪。请在进展簿里打开「提醒与邮件」并确认收件地址。网页随后可以关闭。保留此窗口，按 Ctrl+C 停止。',flush=True)
        try:
            while stop is None or not stop.is_set():
                server.handle_request()
                if not (folder/'readback.json').is_file():break
                try:
                    if provider:server.box=provider.current()
                    server.box.tick(now())
                except Exception:
                    server.box.failed=True
                    print('检查日程失败，请核对本机时间和 Node.js 环境。',flush=True)
                    time.sleep(4)
        finally:write(live,'window.progressMail(null);\n')

def configure(*,remember=False):
    print('登录邮箱以验证设置。此步骤不会发送测试邮件。')
    if remember:
        print('邮箱设置和应用授权码将存入本机钥匙串，已启用的日程会加密保存在本机。')
        print('更换配置后需要在进展簿里重新核对收件地址。')
    else:print('授权码仅保留在本次进程内。')
    host=input('SMTP 服务器域名 > ').strip()
    check(re.fullmatch(r'[A-Za-z0-9.-]+',host))
    port=int(input('端口 465 或 587，默认 465 > ').strip() or 465);check(port in (465,587))
    sender=input('发件邮箱 > ').strip()
    recipient=input('收件邮箱，直接回车发给自己 > ').strip() or sender
    check(all(re.fullmatch(r'[^<>,;@\s]+@[\w.-]+\.[a-zA-Z]+',a) for a in (sender,recipient)))
    print('发件服务',host,port,'发件人',sender,'收件人',recipient)
    prompt='核对无误，同意登录并保存到本机钥匙串请输入 YES > ' if remember else '核对无误并同意登录请输入 YES > '
    check(input(prompt).strip()=='YES')
    check(sys.stdin.isatty())
    t=SMTPTransport(host,port,sender,recipient,getpass('邮箱应用授权码（不显示） > '))
    check(t.password)
    with t.connect():pass
    return t

if __name__=='__main__':
    os.umask(0o077)
    try:
        folder=Path(sys.argv[1]).resolve(strict=True)
        settings(folder)
        check(shutil.which('node'))
        run(folder,configure())
    except (EOFError,KeyboardInterrupt):print('已停止')
    except BlockingIOError:print('发送窗口已经运行。')
    except Exception:
        print('未能启动，请检查 Node.js、发件服务、输入值与邮箱授权。不会保存登录信息。')
        raise SystemExit(1)
