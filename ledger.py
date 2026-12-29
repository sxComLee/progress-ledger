"""Local ledger, schema 1. Runtime tickets never enter the database or sync interface."""
from __future__ import annotations
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
import fcntl, hashlib, json, os, re, secrets, sqlite3

NAME = 'ledger.sqlite3'
MARK = 'ledger.json'
VERSION = 1
MAX = 24 * 1024 * 1024
ID = re.compile(r'[\w-]{1,128}',re.ASCII)
REF = re.compile('[a-f0-9]{28}')
REV = re.compile('[a-f0-9]{32}')
PREFS = ('.mail-prefs.v1','.shortlist','.backup.v1')
SCHEMA = """
CREATE TABLE ledger (id INTEGER PRIMARY KEY CHECK(id=1), instance TEXT UNIQUE NOT NULL,
 channel TEXT NOT NULL, rev INTEGER NOT NULL, metadata TEXT NOT NULL, counters TEXT NOT NULL);
CREATE TABLE items (id TEXT PRIMARY KEY, position INTEGER UNIQUE, body TEXT NOT NULL);
CREATE TABLE decisions (id TEXT PRIMARY KEY, position INTEGER UNIQUE, body TEXT NOT NULL);
CREATE TABLE inbox (seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE,
 body TEXT NOT NULL, from_hook INTEGER NOT NULL DEFAULT 0);
CREATE TABLE seen (id TEXT PRIMARY KEY REFERENCES inbox(id), position INTEGER UNIQUE);
CREATE TABLE confirmed (pid TEXT PRIMARY KEY, body TEXT NOT NULL, paused INTEGER NOT NULL);
CREATE TABLE settings (name TEXT PRIMARY KEY, body TEXT NOT NULL);
CREATE TABLE archives (digest TEXT PRIMARY KEY, kind TEXT, recorded TEXT, body TEXT NOT NULL);
CREATE TABLE undo_log (rev INTEGER PRIMARY KEY, recorded TEXT, previous TEXT NOT NULL);
CREATE TABLE sync_log (seq INTEGER PRIMARY KEY AUTOINCREMENT, event_id TEXT NOT NULL UNIQUE,
 rev INTEGER NOT NULL, entity TEXT NOT NULL, object_id TEXT NOT NULL, operation TEXT NOT NULL);
CREATE TABLE sync_incoming (source TEXT NOT NULL, event_id TEXT NOT NULL,
 base INTEGER NOT NULL, body TEXT NOT NULL, PRIMARY KEY(source,event_id));
PRAGMA user_version=1;
"""
class Conflict(ValueError):
    pass

def check(b):
    if not b:raise ValueError('Ledger validation failed')

def dump(v):
    return json.dumps(v,ensure_ascii=False,separators=(',',':'),allow_nan=False)

def now():
    return datetime.now(timezone.utc).isoformat(timespec='seconds')

def enabled(folder):
    return (folder/MARK).is_file()

def policy(folder):
    p=folder/MARK
    check(not p.is_symlink() and not (folder/NAME).is_symlink())
    cfg=json.loads(p.read_text())
    check(cfg['v']==VERSION and REV.fullmatch(cfg['instance']))
    check(json.loads((folder/'profile.json').read_text())['channel']==cfg['channel'])
    return cfg

def open_db(p,readonly=False):
    check(p.is_file() and not p.is_symlink())
    db=sqlite3.connect(p.resolve().as_uri()+('?mode=ro' if readonly else '?mode=rw'),uri=True,
                       timeout=3,isolation_level=None)
    db.row_factory=sqlite3.Row
    db.execute('PRAGMA foreign_keys=ON')
    db.execute('PRAGMA trusted_schema=OFF')
    if not readonly:db.execute('PRAGMA synchronous=FULL')
    return db

@contextmanager
def session(folder,write=False):
    cfg=policy(folder)
    db=open_db(folder/NAME,not write)
    try:
        db.execute('BEGIN IMMEDIATE' if write else 'BEGIN')
        row=db.execute('SELECT instance,channel FROM ledger').fetchone()
        check(db.execute('PRAGMA user_version').fetchone()[0]==VERSION)
        check(tuple(row)==(cfg['instance'],cfg['channel']))
        yield db
        db.commit()
    finally:db.close()

def validate_doc(doc):
    check(type(doc) is dict and doc.get('v')==2 and doc.get('edition')=='personal' and not doc.get('replay'))
    check(type(doc.get('items')) is list and 0<len(doc['items'])<5000)
    check(type(doc.get('decisions',[])) is list and type(doc.get('inbox',[])) is list)
    for row in doc['items']:
        check(ID.fullmatch(row['id']) and all(isinstance(row.get(k),str) for k in
              ('area','sub','title','state','goal','fact','block','act','src','date','time','review','owner','checkpoint','link','apple')))
        check(row['area'].strip() and row['sub'].strip() and row['title'].strip())
        check(all(type(row[k]) is list for k in ('history','steps','notes')))
    for row in doc.get('decisions',[]):
        check(type(row['skip']) is bool and isinstance(row['pid'],str) and type(row['id']) is str and row['id'])
    for k in ('items','decisions','inbox'):
        rows=doc.get(k,[])
        check(len({r['id'] for r in rows})==len(rows))
    check(len(dump(doc).encode())<=MAX)

def event(db,rev,entity,object_id,op='upsert'):
    db.execute('INSERT INTO sync_log(event_id,rev,entity,object_id,operation) VALUES(?,?,?,?,?)',
        (secrets.token_hex(16),rev,entity,object_id,op))

def insert_events(db,rows,native):
    # An event ID is immutable. A later delivery may promote an imported source to a hook source.
    for row in reversed(rows):
        eid=row['id']
        check(REF.fullmatch(eid) and all(isinstance(row[k],str) for k in
               ('at','source','text','thread','evidence','kind','by','ref')))
        old=db.execute('SELECT body,from_hook FROM inbox WHERE id=?',(eid,)).fetchone()
        if old:
            if json.loads(old['body'])!=row:raise Conflict('Different evidence for one event')
            if native and not old['from_hook']:db.execute('UPDATE inbox SET from_hook=1 WHERE id=?',(eid,))
        else:
            db.execute('INSERT INTO inbox(id,body,from_hook) VALUES(?,?,?)',(eid,dump(row),int(native)))

def ingest(folder,state):
    # The transport journal is also a durable spool when SQLite is temporarily unavailable.
    with session(folder,True) as db:
        insert_events(db,state['events'],True)
        db.execute('UPDATE ledger SET counters=? WHERE counters<>?',(dump(state['counters']),)*2)

def reconcile(folder):
    # If a previous hook stopped between journal fsync and database commit,
    # recover the native rows under the same lock. Never import browser actions here.
    with (folder/'.lock').open('rb') as lock:
        fcntl.flock(lock,fcntl.LOCK_SH)
        state=json.loads((folder/'state.json').read_text())
        with session(folder) as db:
            native={row[0] for row in db.execute('SELECT id FROM inbox WHERE from_hook=1')}
            counters=json.loads(db.execute('SELECT counters FROM ledger').fetchone()[0])
        if counters!=state['counters'] or any(row['id'] not in native for row in state['events']):
            ingest(folder,state)

def document(db):
    doc=json.loads(db.execute('SELECT metadata FROM ledger').fetchone()[0])
    for name in ('items','decisions'):
        if name in doc:doc[name]=[json.loads(r[0]) for r in db.execute('SELECT body FROM '+name+' ORDER BY position')]
    if 'inbox' in doc:
        doc['inbox']=[json.loads(r[0]) for r in db.execute(
            'SELECT body FROM seen JOIN inbox USING(id) ORDER BY position')]
    return doc

def put_document(db,doc,rev,old=None):
    validate_doc(doc)
    if old is not None:
        # A stale client or partial import must never discard an entire project.
        check({i['id'] for i in old['items']}<={i['id'] for i in doc['items']})
    for name in ('items','decisions'):
        before={r['id']:r for r in (old or {}).get(name,[])}
        rows=doc.get(name,[])
        db.execute('DELETE FROM '+name)
        for i,row in enumerate(rows):
            db.execute('INSERT INTO '+name+' VALUES(?,?,?)',(row['id'],i,dump(row)))
            if before.pop(row['id'],None)!=row:event(db,rev,name,row['id'])
        for rid in before:event(db,rev,name,rid,'remove')
    rows=doc.get('inbox',[])
    insert_events(db,rows,False)
    db.execute('DELETE FROM seen')
    db.executemany('INSERT INTO seen VALUES(?,?)',((r['id'],i) for i,r in enumerate(rows)))
    meta={k:[] if k in ('items','decisions','inbox') else v for k,v in doc.items()}
    db.execute('UPDATE ledger SET rev=?, metadata=?',(rev,dump(meta)))
    event(db,rev,'ledger','root')
    check(document(db)==doc)

def projection(folder,pid):
    with session(folder) as db:
        obj=db.execute('SELECT body FROM confirmed WHERE pid=?',(pid,)).fetchone()
        return json.loads(obj[0]) if obj else None

def local_state(db):
    q={}
    for pid,body,paused in db.execute('SELECT pid,body,paused FROM confirmed'):
        q[pid]={'base':json.loads(body)['rev'],'paused':bool(paused)}
    prefs={k:json.loads(v) for k,v in db.execute('SELECT name,body FROM settings')}
    return dict(rev=db.execute('SELECT rev FROM ledger').fetchone()[0],queue=q,prefs=prefs)

def packet(db,after=None):
    row=db.execute('SELECT channel,rev,counters FROM ledger').fetchone()
    seq=db.execute('SELECT coalesce(max(seq),0) FROM inbox').fetchone()[0]
    cursor=[row['rev'],seq,hashlib.sha256(row['counters'].encode()).hexdigest()[:16]]
    result={'cursor':cursor,'rev':row['rev']}
    if after!=cursor:
        changes=[json.loads(r[0]) for r in db.execute('SELECT body FROM inbox ORDER BY seq DESC')]
        result['packet']=dict(v=1,channel=row['channel'],at=now(),changes=changes,context=[],sources=json.loads(row['counters']))
    return result

def archive(db,kind,value):
    raw=dump(value)
    digest=hashlib.sha256(raw.encode()).hexdigest()
    db.execute('INSERT OR IGNORE INTO archives VALUES(?,?,?,?)',(digest,kind,now(),raw))
    return digest

def setting(db,name,value):
    check(name in PREFS)
    if value is None:
        db.execute('DELETE FROM settings WHERE name=?',(name,))
        return
    check(type(value) is dict and len(dump(value).encode())<=MAX)
    if name=='.mail-prefs.v1':
        check(not set(value)-{'enabled','alerts','daily','at','since','id','target','account','stop'})
        check(all(type(value[k]) is bool for k in ['enabled','alerts','daily']))
    db.execute('INSERT OR REPLACE INTO settings VALUES(?,?)',(name,dump(value)))

def create(folder,doc,state,confirmed,prefs=None,legacy=None):
    """One-shot create under the caller's transport lock. Publish the marker last."""
    profile=json.loads((folder/'profile.json').read_text())
    config={'v':VERSION,'instance':secrets.token_hex(16),'channel':profile['channel']}
    path=folder/NAME
    check(not (folder/MARK).exists() and not (folder/MARK).is_symlink())
    with path.open('xb'):pass
    os.chmod(path,0o600)
    db=open_db(path)
    try:
        db.executescript(SCHEMA)
        db.execute('BEGIN IMMEDIATE')
        db.execute('INSERT INTO ledger VALUES(1,?,?,0,?,?)',(config['instance'],config['channel'],'{}',dump(state['counters'])))
        insert_events(db,state['events'],True)
        put_document(db,doc,1)
        for row in confirmed:
            pid=row['pid']
            check(row['name']==profile['projects'][pid] and row['channel']==config['channel'] and REV.fullmatch(row['rev']))
            paused=not row['fields'] and not row.get('criteriaOnly')
            db.execute('INSERT INTO confirmed VALUES(?,?,?)',(pid,dump(row),int(paused)))
            event(db,1,'confirmed',pid,'remove' if paused else 'upsert')
        for k,v in (prefs or {}).items():setting(db,k,v)
        for k,v in (legacy or {}).items():archive(db,k,v)
        check(db.execute('PRAGMA integrity_check').fetchone()[0]=='ok')
        check(not db.execute('PRAGMA foreign_key_check').fetchall())
        db.commit()
    finally:db.close()
    tmp=folder/('.ledger-'+secrets.token_hex(10))
    try:
        with tmp.open('x') as f:
            os.chmod(tmp,0o600);f.write(dump(config));f.flush();os.fsync(f.fileno())
        os.link(tmp,folder/MARK)
    finally:tmp.unlink(missing_ok=True)
    return config

def apply(folder,req,validate_fields):
    """Signed local client only. Inbox append and document CAS have independent revisions."""
    check(type(req) is dict and req.get('instance')==policy(folder)['instance'])
    op=req.get('op')
    check(op in ('open','poll','commit','preferences','sharing','preserve'))
    if op=='open':reconcile(folder)
    with session(folder,op not in ('open','poll')) as db:
        if op=='open':return {**local_state(db),**packet(db),'doc':document(db)}
        if op=='poll':return packet(db,req.get('cursor'))
        if op=='preserve':
            # Preserve a late, old-browser copy for manual comparison. No automatic merge.
            validate_doc(req['doc'])
            return {'saved':archive(db,'browser',req['doc'])}
        base=local_state(db)
        if type(req.get('rev')) is not int or req['rev']!=base['rev']:raise Conflict('stale')
        rev=base['rev']+1
        if op in ('commit','sharing'):
            old=document(db)
            changes=req.get('briefs',{})
            check(type(changes) is dict)
            db.execute('INSERT INTO undo_log VALUES(?,?,?)',(base['rev'],now(),dump(dict(doc=old,local=base,
                summaries=[json.loads(r[0]) for r in db.execute('SELECT body FROM confirmed')]))))
            db.execute('DELETE FROM undo_log WHERE rev<=?',(base['rev']-25,))
            if op=='commit':
                put_document(db,req['doc'],rev,old)
                if req.get('restoring'):
                    opts=base['prefs'].get('.mail-prefs.v1',{})
                    if opts.get('enabled'):setting(db,'.mail-prefs.v1',{**opts,'enabled':False,'stop':True})
            else:check(len(changes)==1)
            profile=json.loads((folder/'profile.json').read_text())
            for pid,entry in changes.items():
                check(pid in profile['projects'] and type(entry.get('paused')) is bool)
                paused=entry['paused']
                check(not (op=='commit' and base['queue'].get(pid,{}).get('paused')))
                fields=entry['fields']
                validate_fields(fields)
                check(not paused or fields=={})
                body=dict(v=1,pid=pid,channel=profile['channel'],name=profile['projects'][pid],
                          fields=fields,at=now(),rev=secrets.token_hex(16))
                if not fields and not paused:body['criteriaOnly']=True
                db.execute('INSERT OR REPLACE INTO confirmed VALUES(?,?,?)',(pid,dump(body),int(paused)))
                event(db,rev,'confirmed',pid,'remove' if paused else 'upsert')
        if op=='preferences':setting(db,req['name'],req['value'])
        db.execute('UPDATE ledger SET rev=?',(rev,))
        return local_state(db)

def backup(folder,dest):
    """SQLite Online Backup API, never copy a database mid-transaction."""
    dest=Path(dest)
    with dest.open('xb'):pass
    os.chmod(dest,0o600)
    with session(folder) as db:
        other=open_db(dest)
        try:
            db.backup(other)
            check(other.execute('PRAGMA integrity_check').fetchone()[0]=='ok')
            check(not other.execute('PRAGMA foreign_key_check').fetchall())
            check(document(other)==document(db))
        finally:other.close()
