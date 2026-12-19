"""Loaded as sitecustomize only in the private stub build used by build.safety.py."""
import _winapi
from pathlib import Path
import sys
import threading
import time


def interrupt():
    (project.parent / 'interrupted').write_text(point)
    _winapi.TerminateProcess(_winapi.GetCurrentProcess(), 86)


def wait_for_child():
    while not (project.parent / 'orphan.ready').exists():
        time.sleep(0.01)
    interrupt()


def observe_commit(event, args):
    if event != 'os.rename':
        return
    src, dst = Path(args[0]).absolute(), Path(args[1]).absolute()
    if ((point == 'staged' and dst == tx) or
            (point == 'before-exe' and dst == project / 'bin/ZanAgent.exe') or
            (point == 'after-exe' and dst == tx / 'committed') or
            (point == 'committed' and src == tx)):
        # The audit event precedes the rename. No cleanup or PID lookup.
        interrupt()


project = Path(__file__).resolve().parent.parent / 'test project'
tx = project / 'bin/.zan-build-transaction'
if (project.parent.name.startswith('zan-build-check-') and
        Path.cwd() == project and sys.argv[-1:] == ['bin'] and
        Path(sys.argv[0]).resolve() == project / 'scripts/build_transaction.py' and
        (project.parent / 'stub.exe').is_file()):
    point = (project.parent / 'point').read_text()
    if point == 'orphan':
        threading.Thread(target=wait_for_child, daemon=True).start()
    else:
        sys.addaudithook(observe_commit)
