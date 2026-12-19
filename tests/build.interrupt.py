"""Loaded as sitecustomize only in the private stub build used by build.safety.py."""
import os
from pathlib import Path
import sys
import threading
import time

WINDOWS = os.name == 'nt'
if WINDOWS:
    import _winapi
EXT = '.exe' if WINDOWS else ''


def interrupt():
    (project.parent / 'interrupted').write_text(point)
    if WINDOWS:
        _winapi.TerminateProcess(_winapi.GetCurrentProcess(), 86)
    else:
        os._exit(86)


def wait_for_child():
    while not (project.parent / 'orphan.ready').exists():
        time.sleep(0.01)
    interrupt()


def observe_commit(event, args):
    if event != 'os.rename':
        return
    src, dst = Path(args[0]).absolute(), Path(args[1]).absolute()
    if ((point == 'staged' and dst == tx) or
            (point == 'before-exe' and dst == project / ('bin/ZanAgent' + EXT)) or
            (point == 'after-exe' and dst == tx / 'committed') or
            (point == 'committed' and src == tx)):
        # The audit event precedes the rename. No cleanup or PID lookup.
        interrupt()


project = Path(__file__).resolve().parent.parent / 'test project'
tx = project / 'bin/.zan-build-transaction'
if (project.parent.name.startswith('zan-build-check-') and
        Path.cwd() == project and sys.argv[-1:] == ['bin'] and
        Path(sys.argv[0]).resolve() == project / 'scripts/build_transaction.py' and
        (project.parent / ('stub' + EXT)).is_file()):
    point = (project.parent / 'point').read_text()
    if point == 'orphan':
        threading.Thread(target=wait_for_child, daemon=True).start()
    else:
        sys.addaudithook(observe_commit)
