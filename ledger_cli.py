"""Bootstrap, verify, back up and reopen a local SQLite ledger. No hosted account."""
from pathlib import Path
import argparse, fcntl, hashlib, hmac, http.client, json, os, re, secrets, sys, time
sys.path.insert(0,str(Path(__file__).resolve().parent))
import build, ledger, readback, turn

def load(file):
    return json.loads(file.read_text(encoding='utf-8'))

def seed_database(folder,doc,prefs=None,archives=None,locked=False):
    readback.settings(folder)
    profile=load(folder/'profile.json')
    with (folder/'.lock').open('a') as lock:
        if not locked:fcntl.flock(lock,fcntl.LOCK_EX)
        state=load(folder/'state.json')
        rows=[]
        for f in (folder/'confirmed').glob('*.json'):
            row=readback.current(folder,f.stem,profile,turn)
            ledger.check(row['pid']==f.stem)  # Imported approvals may have the zero base revision.
            rows.append(row)
        return ledger.create(folder,doc,state,rows,prefs,archives)

def init(root,backup=None):
    root=root.resolve()
    if root.exists():raise ValueError('Choose a new folder')
    if backup:
        seed=load(backup)
        meta=seed.pop('bundle',{})
        if meta.get('kind')!='full' or meta.get('v')!=1:raise ValueError('Expected a full v1 backup')
        channel=meta['channel']
        ledger.check(re.fullmatch('[a-z0-9_-]{1,60}',channel))
    else:
        seed=build.example()
        seed['edition']='personal'
        channel='local-'+secrets.token_hex(8)
    ledger.validate_doc(seed)
    folder=build.workspace(root,seed,channel)
    profile=load(folder/'profile.json')
    profile.update(scope=[str(root)],roots={str(root):[]})
    turn.atomic(folder/'profile.json',turn.encode(profile))
    readback.configure(folder,root/'index.html',root,[root])
    seed_database(folder,seed)
    build.render(root,seed,{},channel,'data/feed.js','index.html',reader=folder)
    return folder

def wake(folder):
    ledger.policy(folder)
    readback.settings(folder)
    ledger.reconcile(folder)
    readback.wake(folder)
    for i in range(50):
        conn=None
        try:
            endpoint=(folder/'readback-live.js').read_text().strip()
            cfg=json.loads(endpoint.removeprefix('window.progressLocal(').removesuffix(');'))
            if cfg and cfg.get('ledger')==1:
                nonce=secrets.token_hex(16)
                conn=http.client.HTTPConnection('127.0.0.1',int(cfg['port']),timeout=1)
                conn.request('POST','/hello',nonce,{'Origin':'null','Content-Type':'text/plain'})
                res=conn.getresponse()
                if res.status==200 and hmac.compare_digest(res.read(),hmac.digest(bytes.fromhex(cfg['key']),('hello:'+nonce).encode(),'sha256').hex().encode()):return
        except (OSError,ValueError,KeyError,AttributeError,http.client.HTTPException):pass
        finally:
            if conn:conn.close()
        time.sleep(.1)
    raise RuntimeError('Local receiver unavailable')

def audit(folder):
    with ledger.session(folder) as db:
        ledger.check(db.execute('PRAGMA integrity_check').fetchone()[0]=='ok')
        ledger.check(not db.execute('PRAGMA foreign_key_check').fetchall())
        doc=ledger.document(db)
        ledger.validate_doc(doc)
        entries={e['id']:e for e in ledger.packet(db)['packet']['changes']}
        originals=load(folder/'state.json')['events']
        missing=sum(e!=entries.get(e['id']) for e in originals)
        return dict(items=len(doc['items']),decisions=len(doc.get('decisions',[])),inbox=len(entries),
                    missing=missing,revision=ledger.local_state(db)['rev'],integrity='ok')

def main():
    os.umask(0o077)
    p=argparse.ArgumentParser(description=__doc__)
    commands=p.add_subparsers(dest='command',required=True)
    new=commands.add_parser('init')
    new.add_argument('root',type=Path)
    new.add_argument('--from-backup',type=Path)
    for op in ('check','wake','backup'):
        c=commands.add_parser(op)
        c.add_argument('folder',type=Path)
        if op=='backup':c.add_argument('destination',type=Path)
    args=p.parse_args()
    folder=init(args.root,args.from_backup) if args.command=='init' else args.folder.resolve(strict=True)
    if args.command in ('init','wake'):wake(folder)
    if args.command=='backup':
        with (folder/'.lock').open('a') as lock:
            fcntl.flock(lock,fcntl.LOCK_EX)
            ledger.ingest(folder,load(folder/'state.json'))
            ledger.backup(folder,args.destination)
        print('SHA-256',hashlib.sha256(args.destination.read_bytes()).hexdigest())
    report=audit(folder)
    print(ledger.dump(report))
    if report['missing']:raise SystemExit('Inbox awaiting replay')
    if args.command in ('init','wake'):print(readback.settings(folder)[0]['page'])

if __name__=='__main__':main()
