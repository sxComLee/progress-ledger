"""No network client or scheduler. Future adapters must be opted in separately."""
from typing import Protocol
import json
import ledger

class SyncPort(Protocol):
    def pull(self,after:int,limit:int=100)->dict: ...
    def stage(self,source:str,event_id:str,base:int,fields:dict)->str: ...

class LocalSync:
    """Cursor contains metadata only. Only current, explicitly shared projections are readable."""
    def __init__(self,folder):
        self.folder=folder

    def pull(self,after,limit=100):
        ledger.check(type(after) is int and after>=0 and type(limit) is int and 1<=limit<=200)
        with ledger.session(self.folder) as db:
            rows=db.execute("SELECT seq,event_id,rev,object_id,operation FROM sync_log "
                            "WHERE entity='confirmed' AND seq>? ORDER BY seq LIMIT ?",(after,limit)).fetchall()
            return dict(v=1,next=rows[-1]['seq'] if rows else after,events=[dict(r) for r in rows])

    def current(self,pid):
        ledger.check(ledger.ID.fullmatch(pid))
        row=ledger.projection(self.folder,pid)
        return dict(pid=pid,fields=row['fields'] if row else {},rev=row['rev'] if row else None)

    def stage(self,source,event_id,base,fields):
        # Untrusted updates stop here. They cannot confirm, edit the ledger or change a hook.
        ledger.check(ledger.ID.fullmatch(source) and ledger.ID.fullmatch(event_id) and type(base) is int and base>=0)
        ledger.check(type(fields) is dict and len(ledger.dump(fields).encode())<=16384)
        with ledger.session(self.folder,True) as db:
            old=db.execute('SELECT base,body FROM sync_incoming WHERE source=? AND event_id=?',(source,event_id)).fetchone()
            if old:return 'duplicate' if old[0]==base and json.loads(old[1])==fields else 'conflict'
            rev=db.execute('SELECT rev FROM ledger').fetchone()[0]
            db.execute('INSERT INTO sync_incoming VALUES(?,?,?,?)',(source,event_id,base,ledger.dump(fields)))
            return 'pending' if base==rev else 'conflict'
