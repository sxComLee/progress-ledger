"""Build a source-only, local candidate archive. Runtime data is never selected."""
import argparse
import os
from pathlib import Path
import re
from zipfile import ZipFile, ZIP_DEFLATED, ZipInfo
from io import BytesIO
from hashlib import sha256


ROOT=Path(__file__).resolve().parent
FILES=(
    'ledger.py','ledger_cli.py','sync_port.py','web/sqlite.js','tests/test_ledger.py','SQLite.md',
    'web/outcomes.js','web/outcomes.css',
    '.gitignore','LICENSE','README.md','接入其他Agent.md','agent_bridge.py','host_client.py','readback.py',
    'setup_local.py','demo_adapter.py','reminder_protocol.py','mail_worker.py','mail_login.py','tests/test_mail_login.py',
    'web/alarm.js','web/reminders.js','web/notice-mail.js','web/reminders.css','tests/test_reminders.py','source_bundle.py','build.py','turn.py',
    'tests/test_turn.py','tests/test_adapter.py','tests/test_delivery.py','tests/test_readback.py','tests/test_project_choice.py',
    'web/template.html','web/ui.css','web/ui.js','web/areas.js','web/calendar.js',
    'web/capture.js','web/changes.js','web/core.js','web/editor.js','web/events.js',
    'web/export.js','web/sections.js','web/corrections.js','web/journal.js','web/revisions.js','web/readback.js','web/review.js','web/week.js',
)
# Match concrete home paths. Bare directory prefixes occur in the privacy filter.
LOCAL=re.compile(r'/(?:Users|home)/[\w.-]+(?:/|\b)|/private/var/(?:folders|tmp)/|/Volumes/[\w.-]+/|(?<![\w.])[\w.-]+@[\w.-]+\.[a-zA-Z]{2,}|BEGIN [A-Z ]*PRIVATE KEY')
def package(root=ROOT):
    buf=BytesIO()
    with ZipFile(buf,'w') as archive:
        for name in sorted(FILES):
            path=root/name
            if not path.is_file() or path.resolve()!=path.absolute():
                raise ValueError('Missing source or symlink: '+name)
            raw=path.read_bytes()
            text=raw.decode('utf-8')
            # The inherited privacy unit test deliberately rejects a fixed email example.
            if name=='tests/test_turn.py':
                text=text.replace('a'+'@'+'b.com','')
            if LOCAL.search(text):
                raise ValueError('Check local reference in '+name)
            info=ZipInfo('progress-turn/'+name)
            info.compress_type=ZIP_DEFLATED
            info.external_attr=0o100644 << 16
            archive.writestr(info,raw)
    value=buf.getvalue()
    with ZipFile(BytesIO(value)) as archive:
        if archive.testzip() is not None or sorted(archive.namelist())!=sorted('progress-turn/'+n for n in FILES):
            raise ValueError('Archive verification failed')
    return value


if __name__=='__main__':
    os.umask(0o077)
    parser=argparse.ArgumentParser(description='导出通用源码候选包，仅使用固定清单。')
    parser.add_argument('dest',type=Path,help='尚不存在的 zip 文件')
    args=parser.parse_args()
    if args.dest.suffix.lower()!='.zip':parser.error('请选择扩展名 .zip')
    try:
        content=package()
        with args.dest.open('xb') as out:out.write(content)
        if args.dest.read_bytes()!=content:raise OSError('Readback failed')
        print(len(FILES),'files',sha256(content).hexdigest())
    except (OSError,ValueError) as exc:
        parser.error(str(exc))
