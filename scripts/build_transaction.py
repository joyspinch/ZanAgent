"""Python 3.11+, invoked by build.sh. Only development installs are transactional."""
from contextlib import contextmanager
from functools import partial
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import sys
import uuid

ROOT = Path(__file__).absolute().parents[1]
BIN = ROOT / 'bin'
TX = BIN / '.zan-build-transaction'
WINDOWS = os.name == 'nt'
EXT = '.exe' if WINDOWS else ''
APP = 'ZanAgent' + EXT
LOADER = 'WebView2Loader.dll'
GENERATED = ('src/WebAssets.zan', 'src/web_assets.bin')
NOTICES = ('scripts/licenses/monaco.txt', 'web/assets/monaco/ThirdPartyNotices.txt')
LICENSES = tuple('bin/licenses/' + Path(n).name for n in NOTICES)
# The journal never supplies a path. The executable is installed last.
TARGETS = (*GENERATED, *LICENSES, 'bin/web_assets.bin',
           *(('bin/' + LOADER,) if WINDOWS else ()), 'bin/' + APP)


@contextmanager
def build_lock():
    # Bind to the project, not an editable script. Direct build children retain
    # the lock if the driver dies while waiting for them. No stale PID files.
    if WINDOWS:
        import ctypes
        from ctypes import wintypes
        kernel = ctypes.WinDLL('kernel32', use_last_error=True)
        event = kernel.CreateEventW
        event.argtypes = [wintypes.LPVOID, wintypes.BOOL, wintypes.BOOL, wintypes.LPCWSTR]
        event.restype = wintypes.HANDLE
        directory = ROOT.stat()
        name = f'Global\\ZanAgent.Build.{directory.st_dev:x}.{directory.st_ino:x}'
        handle = event(None, False, False, name)
        error = ctypes.get_last_error()
        if not handle:
            raise ctypes.WinError(error)
        try:
            if error == 183:  # ERROR_ALREADY_EXISTS, until the last handle closes
                raise RuntimeError('Another process holds the build lock')
            os.set_handle_inheritable(handle, True)
            startup = subprocess.STARTUPINFO(lpAttributeList={'handle_list': [handle]})
            yield partial(subprocess.run, startupinfo=startup, check=True)
        finally:
            kernel.CloseHandle(wintypes.HANDLE(handle))
    else:
        import fcntl
        fd = os.open(ROOT, os.O_RDONLY)
        try:
            try:
                fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError as exc:
                raise RuntimeError('Another process holds the build lock') from exc
            yield partial(subprocess.run, pass_fds=(fd,), check=True)
        finally:
            os.close(fd)


def checked(path, directory=False):
    """Reject links, including dangling links and Windows junctions, before use."""
    for part in (*reversed(path.parents), path):
        try:
            info = part.lstat()
        except FileNotFoundError:
            return None
        if stat.S_ISLNK(info.st_mode) or getattr(info, 'st_file_attributes', 0) & 0x400:
            raise ValueError(f'Linked build path: {part}')
        if part != path or directory:
            if not stat.S_ISDIR(info.st_mode):
                raise ValueError(f'Not a directory: {part}')
        elif not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
            raise ValueError(f'Not a private regular file: {part}')
    return info


def digest(path):
    if checked(path) is None:
        return None
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def require(path):
    if checked(path) is None or not path.stat().st_size:
        raise ValueError(f'Missing or empty build input/output: {path}')


def walk(folder, skip_modules=False):
    checked(folder, directory=True)
    for entry in folder.iterdir():
        if skip_modules and entry.name == 'node_modules':
            continue
        if entry.is_dir():
            yield from walk(entry, skip_modules)
        else:
            checked(entry)
            yield entry


def directory_id(folder):
    info = checked(folder, directory=True)
    if info is None:
        raise ValueError(f'Missing build directory: {folder}')
    root = ROOT.stat()
    return f'{root.st_dev}:{root.st_ino} {info.st_dev}:{info.st_ino}'.encode('ascii')


def owner(folder):
    return b'ZanAgent scratch v1 ' + directory_id(folder) + b' ' + folder.name.encode('ascii') + b'\n'


def remove_scratch(folder, proof):
    # No paths from build logs or marker contents. Never follow a junction
    # during recursive cleanup, even inside an otherwise owned directory.
    marker = folder / '.owner'
    if (owner(folder) != proof or checked(marker) is None or marker.read_bytes() != proof):
        raise ValueError(f'Build directory changed: {folder}')
    for _ in walk(folder):
        pass
    for entry in folder.iterdir():
        if entry != marker:
            if entry.is_dir():
                checked(entry, directory=True)
                shutil.rmtree(entry)
            else:
                checked(entry)
                entry.unlink()
    marker.unlink()
    folder.rmdir()


def reclaim_scratch():
    for folder in BIN.iterdir():
        if not re.fullmatch(r'\.zan-build-[0-9a-f]{32}', folder.name):
            continue
        try:
            proof = owner(folder)
            marker = folder / '.owner'
            if checked(marker) is None or marker.stat().st_size != len(proof) or marker.read_bytes() != proof:
                continue
            remove_scratch(folder, proof)
        except (OSError, ValueError) as exc:
            print(f'Preserving unverified scratch: {exc}', file=sys.stderr)


@contextmanager
def scratch():
    checked(BIN, directory=True)
    folder = BIN / ('.zan-build-' + uuid.uuid4().hex)
    folder.mkdir(mode=0o700)
    proof = owner(folder)
    with (folder / '.owner').open('xb') as stream:
        stream.write(proof)
    try:
        yield folder
    finally:
        remove_scratch(folder, proof)


def snapshot():
    return {name: digest(ROOT / name) for name in TARGETS}


def identity(path):
    info = checked(path)
    return None if info is None else (info.st_dev, info.st_ino, info.st_mtime_ns)


def preflight(compiler):
    before = snapshot()
    for source, name in zip(NOTICES, LICENSES):
        require(ROOT / source)
        if before[name] is not None and before[name] != digest(ROOT / source):
            raise ValueError(f'Refusing to replace local license: {name}')
    if WINDOWS:
        require(compiler.parent / LOADER)
    return before


def inputs(compiler):
    files = {'tools/PackWeb.zan': ROOT / 'tools/PackWeb.zan', 'zan.proj': ROOT / 'zan.proj',
             NOTICES[0]: ROOT / NOTICES[0]}
    if WINDOWS:
        files['assets/app.ico'] = ROOT / 'assets/app.ico'
        files['bin/' + LOADER] = compiler.parent / LOADER
    for base in ('src', 'web'):
        for path in walk(ROOT / base, skip_modules=True):
            name = path.relative_to(ROOT).as_posix()
            if name not in GENERATED:
                files[name] = path
    return files


def compile_app(run, work, compiler, packages, flags, dest, packer):
    common = ['--auto-stdlib']
    if packages:
        common.extend(['--pkg-dir', packages])
    icon = ['--icon', 'assets/app.ico'] if WINDOWS else []
    print(f'==> 1. Pack web assets ({compiler})', flush=True)
    run([compiler, 'tools/PackWeb.zan', *common, '-o', packer], cwd=work)
    run([packer, 'web', GENERATED[0]], cwd=work)
    for name in GENERATED:
        require(work / name)
    packed = [digest(work / name) for name in GENERATED]
    print('==> 2. Compile ZanAgent', flush=True)
    # Keep src/... diagnostic and debug paths relative to the project as before.
    run([compiler, 'src', *icon, *flags, *common, '--embed',
         'src/web_assets.bin=web_assets.bin', '-o', f'{dest}/{APP}'], cwd=work)
    require(work / dest / APP)
    if packed != [digest(work / name) for name in GENERATED]:
        raise ValueError('Generated assets changed during compilation')
    shutil.copyfile(work / GENERATED[1], work / dest / 'web_assets.bin')


def stage(run, work, compiler, packages, before):
    (work / 'bin/licenses').mkdir(parents=True)
    expected = {}
    for name, source in inputs(compiler).items():
        expected[name] = digest(source)
        target = work / name
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(source, target)
        if digest(target) != expected[name]:
            raise ValueError(f'Input changed while copying: {name}')
    for source, name in zip(NOTICES, LICENSES):
        shutil.copyfile(work / source, work / name)
    compile_app(run, work, compiler, packages, [], 'bin', work / ('PackWeb' + EXT))
    blob = (work / GENERATED[1]).read_bytes()
    exe_bytes = (work / 'bin' / APP).read_bytes()
    if blob != (work / 'bin/web_assets.bin').read_bytes() or (
        blob not in exe_bytes and b'web_assets.bin\x00' not in exe_bytes
    ):
        raise ValueError('Executable does not contain the staged asset pack')
    if expected != {n: digest(p) for n, p in inputs(compiler).items()}:
        raise ValueError('Build inputs changed during compilation')
    for source, name in zip(NOTICES, LICENSES):
        if digest(work / name) != expected[source]:
            raise ValueError(f'Staged license changed: {name}')
    if WINDOWS and digest(work / 'bin' / LOADER) != expected['bin/' + LOADER]:
        raise ValueError('Staged WebView2 loader changed')
    if snapshot() != before:
        raise ValueError('Installation changed during build')


def prepare(work, before):
    batch = work / 'batch'
    batch.mkdir()
    records = {}
    for i, name in enumerate(TARGETS):
        new = work / name
        require(new)
        old, after = before[name], digest(new)
        if name in LICENSES and old is not None and old != after:
            raise ValueError(f'License changed: {name}')
        records[name] = [old, after, new.stat().st_ino]
        if old == after:
            continue
        if old is not None:
            backup = batch / f'{i}.old'
            shutil.copy2(ROOT / name, backup)
            if digest(backup) != old:
                raise ValueError(f'Changed during backup: {name}')
        new.rename(batch / f'{i}.new')
    data = json.dumps(records, sort_keys=True).encode()
    with (batch / 'pending').open('xb') as stream:
        # A journal copied from a different directory cannot authorize recovery.
        stream.write(hashlib.sha256(directory_id(batch) + data).digest() + data)
        stream.flush()
        os.fsync(stream)
    if snapshot() != before or checked(TX, directory=True) is not None:
        raise ValueError('Installation changed before commit')
    batch.rename(TX)


def read_batch(installing=False):
    checked(TX, directory=True)
    names = {p.name for p in TX.iterdir()}
    markers = names & {'pending', 'committed'}
    if len(markers) != 1:
        raise ValueError('Missing or ambiguous build journal')
    marker = markers.pop()
    require(TX / marker)
    raw = (TX / marker).read_bytes()
    if hashlib.sha256(directory_id(TX) + raw[32:]).digest() != raw[:32]:
        raise ValueError('Damaged build journal')
    records = json.loads(raw[32:])
    if not isinstance(records, dict) or records.keys() != set(TARGETS):
        raise ValueError('Unexpected build journal targets')
    allowed = {marker}
    for i, name in enumerate(TARGETS):
        row = records[name]
        if not isinstance(row, list) or len(row) != 3:
            raise ValueError(f'Malformed build journal entry: {name}')
        old, new, inode = row
        if (type(inode) is not int or not isinstance(new, str) or not re.fullmatch('[0-9a-f]{64}', new)
                or (old is not None and (not isinstance(old, str) or not re.fullmatch('[0-9a-f]{64}', old)))
                or (name in LICENSES and old not in (None, new))):
            raise ValueError(f'Invalid build journal entry: {name}')
        if old != new:
            for suffix, expected in [('old', old), ('new', new)]:
                item = f'{i}.{suffix}'
                if expected and (installing or item in names):
                    if digest(TX / item) != expected:
                        raise ValueError(f'Damaged transaction file: {item}')
                    allowed.add(item)
    if names != allowed:
        raise ValueError('Unknown files in build transaction')
    return marker, records


def recover():
    if checked(TX, directory=True) is None:
        return
    marker, records = read_batch()
    committed = marker == 'committed'
    # Validate the entire set before undoing anything. A missing backup is
    # acceptable only if its original contents are already back in place.
    changes = []
    for i, name in enumerate(TARGETS):
        target = ROOT / name
        old, new, inode = records[name]
        current = digest(target)
        if current == (new if committed else old):
            continue
        if committed or current != new or target.stat().st_ino != inode:
            raise ValueError(f'External change, preserving transaction: {name}')
        backup = TX / f'{i}.old'
        if old is not None and digest(backup) != old:
            raise ValueError(f'Missing backup: {name}')
        changes.append((target, backup, old, new, inode))
    for target, backup, old, new, inode in reversed(changes):
        if digest(target) != new or target.stat().st_ino != inode:
            raise ValueError(f'Changed during rollback: {target}')
        if old is None:
            target.unlink()
        else:
            backup.replace(target)
    if snapshot() != {n: records[n][int(committed)] for n in TARGETS}:
        raise ValueError('Build recovery verification failed')
    # Retire the whole validated transaction before deleting anything in it.
    with scratch() as trash:
        TX.rename(trash / 'retired')
    if not committed:
        print('Restored previous development build.', flush=True)


def install(originals):
    marker, records = read_batch(installing=True)
    if marker != 'pending':
        raise ValueError('Expected a pending installation')
    for i, name in enumerate(TARGETS):
        target = ROOT / name
        old, new, inode = records[name]
        source = TX / f'{i}.new'
        if old != new and (digest(source) != new or source.stat().st_ino != inode):
            raise ValueError(f'Staged file changed: {name}')
        if digest(target) != old or identity(target) != originals[name]:
            raise ValueError(f'Changed before installation: {name}')
        if new == old:
            continue
        if old is not None:
            source.replace(target)
        else:
            target.parent.mkdir(exist_ok=True)
            if WINDOWS:
                source.rename(target)  # Windows rename refuses an existing destination.
            else:
                os.link(source, target)
                source.unlink()
    if snapshot() != {n: records[n][1] for n in TARGETS}:
        raise ValueError('Installation verification failed')
    (TX / 'pending').rename(TX / 'committed')


def publish(run, compiler, packages, flags):
    # Retain the existing publish layout and receipt under the same build lock.
    dest = 'bin/publish'
    checked(ROOT / dest, directory=True)
    (ROOT / dest).mkdir(exist_ok=True)
    check_list = [*GENERATED, f'{dest}/{APP}', f'{dest}/web_assets.bin', f'{dest}/build.json']
    if WINDOWS:
        check_list.append(f'{dest}/{LOADER}')
    for name in check_list:
        checked(ROOT / name)
    packager = 'scripts/package_windows.py' if WINDOWS else 'scripts/package_unix.py'
    receipt = [sys.executable, '-B', packager]
    stamp = run([*receipt, '--inputs', compiler], cwd=ROOT, text=True, stdout=subprocess.PIPE).stdout.strip()
    with scratch() as tmp:
        compile_app(run, ROOT, compiler, packages, flags, dest, tmp / ('PackWeb' + EXT))
    if WINDOWS and (compiler.parent / LOADER).is_file():
        shutil.copyfile(compiler.parent / LOADER, ROOT / dest / LOADER)
    run([*receipt, '--record', compiler, stamp], cwd=ROOT)


def main(zanc, packages, dest, *flags):
    with build_lock() as run:
        checked(BIN, directory=True)
        recover()
        if BIN.exists():
            reclaim_scratch()
        compiler = Path(zanc).absolute()
        if not zanc or not compiler.is_file():
            raise ValueError('zanc compiler not found. Set ZANC or ZAN_HOME.')
        if packages:
            packages = Path(packages).absolute()
        BIN.mkdir(exist_ok=True)
        if dest == 'bin/publish' and '--publish' in flags:
            publish(run, compiler, packages, flags)
        elif dest == 'bin' and not flags:
            originals = {name: identity(ROOT / name) for name in TARGETS}
            before = preflight(compiler)
            try:
                with scratch() as work:
                    stage(run, work, compiler, packages, before)
                    if originals != {name: identity(ROOT / name) for name in TARGETS}:
                        raise ValueError('Installation replaced during compilation')
                    prepare(work, before)
                install(originals)
            finally:
                recover()
        else:
            raise ValueError('Use bash scripts/build.sh [--publish]')
        print(f'==> Built {dest}/{APP}')


if __name__ == '__main__':
    try:
        main(*sys.argv[1:])
    except (OSError, ValueError, RuntimeError, subprocess.CalledProcessError) as exc:
        sys.exit(f'Build failed: {exc}')
