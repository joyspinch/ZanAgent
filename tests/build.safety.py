"""Cross-platform (Windows/macOS/Linux), Python 3.11+, Bash. Run python3 -B tests/build.safety.py.

--baseline DIR replays the known pre-fix script in disposable copies.
--real uses a private copy of the bundled SDK and real sources, without a desktop.
"""
import argparse
import hashlib
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import sys
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager

WINDOWS = os.name == 'nt'
if WINDOWS:
    import _winapi

EXT = '.exe' if WINDOWS else ''
RUN_KW = {'creationflags': subprocess.CREATE_NO_WINDOW} if WINDOWS else {}

ROOT = Path(__file__).resolve().parents[1]
BASH = (Path(os.environ['ProgramFiles']) / 'Git/bin/bash.exe') if WINDOWS else Path(shutil.which('bash') or '/bin/bash')
ORIGINAL = '044809ea30bad728199f72e1313d4d3700ec0c8731622c7b686c016ec8f703ab'
EXE = 'bin/ZanAgent' + EXT
DLL = 'bin/WebView2Loader.dll'
LOADER = 'bin/sdk/toolchain/WebView2Loader.dll'
ASSET = 'bin/web_assets.bin'
INDEX = 'src/WebAssets.zan'
PACK = 'src/web_assets.bin'
LICENSES = {'bin/licenses/monaco.txt': 'scripts/licenses/monaco.txt',
            'bin/licenses/ThirdPartyNotices.txt': 'web/assets/monaco/ThirdPartyNotices.txt'}
OUTPUTS = (EXE, *((DLL,) if WINDOWS else ()), ASSET, INDEX, PACK, *LICENSES)
KEEP = ('bin/licenses/other.txt', 'bin/other.dat', 'bin/publish/keep.txt',
        'bin/sdk/keep.txt', 'src/keep.txt', 'bin/.zan-build-abcdefgh/user.txt',
        'bin/.zan-build-transaction-other/keep.txt',
        'bin/.zan-build-0123456789abcdef0123456789abcdef/user.txt',
        'bin/.zan-build-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/.owner',
        'bin/.zan-build-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/user.txt')
TX = 'bin/.zan-build-transaction'

POSIX_STUB = r'''#!__PYTHON__
import os
from pathlib import Path
import shutil
import sys
import time


def option(args, name):
    i = args.index(name)
    if i + 1 >= len(args):
        raise ValueError(name)
    return args[i + 1]


def pack(web, output):
    root = Path(web).resolve()
    index = []
    blob = bytearray()
    for base, _, files in os.walk(root):
        for name in sorted(files):
            path = Path(base) / name
            rel = '/' + path.relative_to(root).as_posix()
            data = path.read_bytes()
            index.append(f'index.Add("{rel}", new WebAssetEntry("{rel}", "application/octet-stream", {len(blob)}, {len(data)}));\n')
            blob.extend(b ^ 0xa5 for b in data)
    if len(blob) == 0 or os.environ.get('FIXTURE_EMPTY_PACK') == '1':
        print('fixture: no pack output')
        return 0
    out = Path(output)
    out.write_text(''.join(index), encoding='utf-8')
    (out.parent / 'web_assets.bin').write_bytes(bytes(blob))
    return 0


def main(args):
    self_path = Path(__file__).resolve()
    if len(args) == 2 and Path(args[0]).is_dir():
        return pack(args[0], args[1])
    if '--publish' in args:
        raise RuntimeError('Unexpected publish')
    packages = os.environ.get('FIXTURE_PACKAGES', '')
    if packages and Path(option(args, '--pkg-dir')).resolve() != Path(packages).resolve():
        raise RuntimeError('Wrong package directory')
    output = Path(option(args, '-o'))
    if args[0].endswith('PackWeb.zan'):
        shutil.copyfile(self_path, output)
        output.chmod(0o755)
        return 0
    gate = os.environ.get('FIXTURE_GATE', '')
    if gate:
        Path(gate + '.ready').write_text('compiler', encoding='utf-8')
        release = Path(gate + '.release')
        for _ in range(1500):
            if release.exists():
                break
            time.sleep(0.02)
        if not release.exists():
            raise TimeoutError('compiler gate')
    if os.environ.get('FIXTURE_FAIL') == '1':
        output.write_text('partial compiler output', encoding='utf-8')
        print('fixture: compiler failed after writing', file=sys.stderr)
        return 17
    pack_path = option(args, '--embed').split('=')[0]
    output.write_bytes(b'fixture exe\n' + Path(pack_path).read_bytes())
    output.chmod(0o755)
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
'''


def require(condition, message):
    if not condition:
        raise AssertionError(message)


def sha(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def snapshot(root):
    return {p: sha(root / p) if (root / p).exists() else None for p in OUTPUTS}


def changed(root, before):
    after = snapshot(root)
    return [p for p in before if before[p] != after[p]]


def write(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)


def plain(path):
    info = path.lstat()
    if WINDOWS:
        require(not (info.st_file_attributes & stat.FILE_ATTRIBUTE_REPARSE_POINT),
                f'Unexpected link: {path}')
    else:
        require(not stat.S_ISLNK(info.st_mode), f'Unexpected link: {path}')


@contextmanager
def temporary():
    base = Path(tempfile.gettempdir()).resolve(strict=True)
    require(not base.is_relative_to(ROOT), 'Use a temporary directory outside the checkout')
    root = Path(tempfile.mkdtemp(prefix='zan-build-check-', dir=base))
    try:
        yield root
    finally:
        plain(root)
        require(root.resolve(strict=True) == root and root.parent == base and
                root.name.startswith('zan-build-check-'), f'Unsafe cleanup: {root}')
        shutil.rmtree(root)


def environment(work):
    env = {k: v for k, v in os.environ.items() if not k.upper().startswith(
        ('ZAN', 'LLM_', 'FIXTURE_', 'BASH_ENV', 'BASH_FUNC_', 'PYTHON', 'WEBVIEW2_'))}
    profile = work / 'profile'
    profile.mkdir(exist_ok=True)
    env.update(dict.fromkeys(('HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'TEMP', 'TMP', 'TMPDIR'),
                             str(profile)))
    env['PYTHONDONTWRITEBYTECODE'] = '1'
    py_dir = str(Path(sys.executable).resolve().parent)
    cur_path = env.get('PATH', '')
    if py_dir not in cur_path.split(os.pathsep):
        env['PATH'] = py_dir + (os.pathsep + cur_path if cur_path else '')
    return env


def stub(work):
    if WINDOWS:
        csc = Path(os.environ['SystemRoot']) / 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
        out = work / 'stub.exe'
        subprocess.run([csc, '/nologo', '/noconfig', '/target:exe', f'/out:{out}',
                        Path(__file__).with_name('build.stub.cs').resolve()],
                       cwd=work, env=environment(work), check=True, timeout=30)
        return out
    out = work / 'stub'
    out.write_text(POSIX_STUB.replace('__PYTHON__', sys.executable), encoding='utf-8')
    out.chmod(0o755)
    return out


class Fixture:
    def __init__(self, work, source, compiler):
        self.root = root = work / 'test project'
        self.env = environment(work)
        self.real = compiler is None
        self.env['ZANC'] = (root / ('bin/sdk/toolchain/zanc' + EXT)).as_posix()
        self.env['ZAN_HOME'] = (root / 'bin/sdk').as_posix()
        base_files = ['scripts/build.sh', 'tools/PackWeb.zan', *LICENSES.values()]
        if WINDOWS or (source / 'assets/app.ico').is_file():
            base_files.append('assets/app.ico')
        for name in base_files:
            write(root / name, (source / name).read_bytes())
        if not WINDOWS:
            (root / 'scripts/build.sh').chmod(0o755)
        print('Build script SHA256:', sha(root / 'scripts/build.sh'), flush=True)
        if source == ROOT:
            driver = 'scripts/build_transaction.py'
            write(root / driver, (source / driver).read_bytes())
            print('Transaction driver SHA256:', sha(root / driver), flush=True)
        write(root / 'zan.proj', (ROOT / 'zan.proj').read_bytes())
        if self.real:
            self.copy_sources()
        else:
            if WINDOWS:
                write(root / LOADER, (source / LOADER).read_bytes())
            version_src = source / 'bin/sdk/VERSION'
            write(root / 'bin/sdk/VERSION', version_src.read_bytes() if version_src.is_file() else b'0.2.22\n')
            Path(self.env['ZANC']).parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(compiler, self.env['ZANC'])
            if not WINDOWS:
                Path(self.env['ZANC']).chmod(0o755)
            packages = root / 'bin/sdk/packages'
            packages.mkdir()
            self.env['FIXTURE_PACKAGES'] = packages.as_posix()
            write(root / 'src/App.zan', b'class App {}')
            write(root / 'web/index.html', b'build A')
        for name in KEEP:
            write(root / name, ('preserve ' + name).encode())

    def check_keep(self):
        for name in KEEP:
            require((self.root / name).read_bytes() == ('preserve ' + name).encode(), f'Changed {name}')

    def copy_sources(self):
        def exclude(folder, names):
            ignored = []
            for name in names:
                path = Path(folder) / name
                if name in ('rt_cache', '__pycache__', '.zan') or path in (ROOT / INDEX, ROOT / PACK):
                    ignored.append(name)
                else:
                    plain(path)
            return ignored

        for name in ('src', 'web', 'bin/sdk'):
            plain(ROOT / name)
            shutil.copytree(ROOT / name, self.root / name, ignore=exclude, dirs_exist_ok=True)
        if WINDOWS:
            require(sha(self.root / LOADER) == sha(ROOT / LOADER), 'SDK loader copy mismatch')
        require(sha(Path(self.env['ZANC'])) == sha(ROOT / ('bin/sdk/toolchain/zanc' + EXT)), 'SDK copy mismatch')

    def version(self):
        folder = self.root.parent / 'startup'
        folder.mkdir(exist_ok=True)
        result = subprocess.run([self.root / EXE, '--version'], env=environment(self.root.parent),
                                cwd=folder, capture_output=True, check=True, timeout=10, **RUN_KW)
        pat = rb'ZanAgent \d+\.\d+\.\d+ windows-x64 development' if WINDOWS else rb'ZanAgent \d+\.\d+\.\d+ (?:macos|linux)-(?:arm64|x64) development'
        require(re.fullmatch(pat, result.stdout.strip())
                and not (folder / '.zan').exists(), f'Unexpected --version response: {result!r}')
        print(result.stdout.strip().decode(), snapshot(self.root), flush=True)

    def run(self, **controls):
        result = subprocess.run([BASH, 'scripts/build.sh'], cwd=self.root, env=self.env | controls,
                                stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                timeout=600 if self.real else 40, **RUN_KW)
        self.check_keep()
        return result.returncode, result.stdout.decode('utf-8', 'replace')

    def success(self):
        status, log = self.run()
        require(status == 0, log)
        self.verify()

    def verify(self):
        root = self.root
        require(not (root / TX).exists(), 'Transaction still active after success')
        pairs = {ASSET: PACK, **LICENSES}
        if WINDOWS:
            pairs[DLL] = LOADER
        for target, source in pairs.items():
            require(sha(root / target) == sha(root / source), f'SHA mismatch: {target}')
        pack = (root / ASSET).read_bytes()
        require(pack and pack in (root / EXE).read_bytes(), 'Missing or mismatched embedded pack')
        entries = re.findall(r'new WebAssetEntry\("/([^"]+)", "[^"]+", (\d+), (\d+)\)',
                             (root / INDEX).read_text(encoding='utf-8'))
        cursor = 0
        names = set()
        xor = bytes(b ^ 0xa5 for b in range(256))
        for name, offset, length in entries:
            end = cursor + int(length)
            require(int(offset) == cursor and name not in names and end <= len(pack), f'Invalid row {name}')
            require(pack[cursor:end].translate(xor) == (root / 'web' / name).read_bytes(), f'Stale {name}')
            names.add(name)
            cursor = end
        require(cursor == len(pack) and 'index.html' in names, 'Incomplete pack')
        if self.real:
            self.version()


@contextmanager
def held(path):
    # Permit reading for preflight and SHA checks, deny writing and deletion.
    handle = _winapi.CreateFile(str(path), _winapi.GENERIC_READ, 1, 0, _winapi.OPEN_EXISTING, 0, 0)
    try:
        yield
    finally:
        _winapi.CloseHandle(handle)


@contextmanager
def fault(root, case):
    if case == 'busy':
        with held(root / ASSET):
            yield {}
        return
    if case in ('compile', 'no-output'):
        yield {'FIXTURE_FAIL' if case == 'compile' else 'FIXTURE_EMPTY_PACK': '1'}
        return
    if case == 'empty':
        files = {p: p.read_bytes() for p in (root / 'web').rglob('*') if p.is_file()}
        for path in files:
            path.unlink()
        try:
            yield {}
        finally:
            for path, data in files.items():
                write(path, data)
        return
    path = root / (LOADER if case == 'dll' else case)
    old = path.read_bytes()
    if case == 'dll':
        path.unlink()
    else:
        path.write_bytes(b'unrecognized user license')
    try:
        yield {}
    finally:
        path.write_bytes(old)


def failures(fixture, baseline):
    root = fixture.root
    fixture.success()
    diagnostics = {**{p: Path(p).name for p in LICENSES}, 'empty': 'ThirdPartyNotices.txt',
                   'no-output': 'fixture: no pack output', 'compile': 'fixture: compiler failed'}
    if WINDOWS:
        diagnostics['dll'] = 'WebView2Loader.dll'
        diagnostics['busy'] = 'web_assets.bin'
    for i, (case, diagnostic) in enumerate(diagnostics.items()):
        write(root / 'web/index.html', f'candidate {i} for {case}'.encode())
        with fault(root, case) as controls:
            before = snapshot(root)
            status, log = fixture.run(**controls)
            delta = changed(root, before)
            print(f'{case}: exit={status} modified={delta}', flush=True)
            if case != 'dll' or not baseline:
                require(diagnostic in log, f'Wrong failure for {case}: {log}')
            if baseline:
                print(log.strip().splitlines()[-1])
                require(not set(delta).intersection(LICENSES), 'Original overwrote user license')
                if case in ('dll', 'no-output'):
                    require(status == 0, log)
                else:
                    require(status != 0, log)
                    if case != 'empty':
                        require(EXE in delta, f'Original failure not reproduced: {log}')
            else:
                require(status != 0 and not delta and not (root / TX).exists(),
                        f'{case} was not atomic: {delta}\n{log}')
                if case == 'busy':
                    require('Restored previous development build' in log, f'No commit rollback: {log}')
        fixture.success()
        print(f'{case}: recovery OK', flush=True)


def interruption_hook(root, point):
    hook = root.parent / 'hook'
    hook.mkdir(exist_ok=True)
    shutil.copyfile(Path(__file__).with_name('build.interrupt.py'), hook / 'sitecustomize.py')
    (root.parent / 'point').write_text(point)
    (root.parent / 'interrupted').unlink(missing_ok=True)
    return hook.as_posix()


def compiler_gate(fixture, case):
    root = fixture.root
    gate = root.parent / case
    controls = {'FIXTURE_GATE': gate.as_posix()}
    ready = gate.with_suffix('.ready')
    before = snapshot(root)
    write(root / 'web/index.html', gate.name.encode())
    victim = root / 'web/removed-during-compile.js'
    if case == 'delete':
        write(victim, b'const inSnapshot = 1;')
    if case == 'orphan':
        controls['PYTHONPATH'] = interruption_hook(root, case)
        ready = root.parent / 'interrupted'
        existing = set((root / 'bin').glob('.zan-build-*'))
    with ThreadPoolExecutor(max_workers=1) as pool:
        first = pool.submit(fixture.run, **controls)
        try:
            deadline = time.monotonic() + 10
            while not ready.exists():
                if first.done():
                    raise AssertionError(f'First build missed compiler gate: {first.result()}')
                require(time.monotonic() < deadline, 'Compiler gate not reached')
                time.sleep(0.02)
            if case == 'delete':
                victim.unlink()
            else:
                status, log = fixture.run()
                require(status != 0 and 'build lock' in log and not first.done() and not changed(root, before),
                        f'Concurrent build not excluded: {log}')
                print(f'{case}: concurrent build rejected:', log.strip().splitlines()[-1], flush=True)
        finally:
            gate.with_suffix('.release').touch()
        status, log = first.result()
    if case == 'orphan':
        residue = set((root / 'bin').glob('.zan-build-*')) - existing
        require(status == 86 and not changed(root, before) and len(residue) == 1,
                f'Expected abandoned stage with protected outputs: {log}')
        fixture.success()
        require(not any(p.exists() for p in residue), f'Abandoned compiler output: {residue}')
    elif case == 'delete':
        delta = changed(root, before)
        print('Deleted web input during compile:', status, delta, log.strip().splitlines()[-1], flush=True)
        require(status != 0 and 'input' in log.lower() and not victim.exists() and not delta
                and not (root / TX).exists(), f'Deleted input was not handled safely: {log}')
        fixture.success()
    else:
        require(status == 0 and EXE in changed(root, before), f'First build did not commit: {log}')
        fixture.verify()


def paths(fixture):
    root = fixture.root
    sdk = root / 'local SDK'
    packages = sdk / 'packages'
    packages.mkdir(parents=True)
    stub_src = root.parent / ('stub' + EXT)
    local_zanc = sdk / ('toolchain/zanc' + EXT)
    write(local_zanc, stub_src.read_bytes())
    if not WINDOWS:
        local_zanc.chmod(0o755)
    else:
        write(sdk / 'toolchain/WebView2Loader.dll', (root / LOADER).read_bytes())
    for zanc, folder in [('local SDK/toolchain/zanc' + EXT, packages),
                         ('bin/sdk/toolchain/zanc' + EXT, root / 'bin/sdk/packages')]:
        write(root / 'web/index.html', zanc.encode())
        status, log = fixture.run(ZANC=zanc, FIXTURE_PACKAGES=folder.as_posix())
        require(status == 0, log)
        fixture.verify()
        print('Relative compiler and --pkg-dir OK:', zanc, flush=True)


def interrupted(fixture, point, external=False):
    root = fixture.root
    hook = interruption_hook(root, point)
    marker = root.parent / 'interrupted'
    # The index describes offsets and lengths only. Change the length every time.
    with (root / 'web/index.html').open('ab') as page:
        page.write(f'interrupted {point}, external={external}'.encode())
    # Include absent targets and a different loader so all seven paths participate.
    if point != 'staged':
        for name in LICENSES:
            (root / name).unlink()
    if WINDOWS:
        write(root / LOADER, f'stub loader {point}, external={external}'.encode())
    before = snapshot(root)
    existing = set((root / 'bin').glob('.zan-build-*'))
    status, log = fixture.run(PYTHONPATH=hook)
    delta = changed(root, before)
    require(status == 86 and marker.is_file() and marker.read_text() == point,
            f'Expected interruption {point}, got {status}\n{log}')
    if point == 'staged':
        residue = set((root / 'bin').glob('.zan-build-*')) - existing
        require(not delta and not (root / TX).exists() and len(residue) == 1,
                f'Unexpected staging state: {delta}, {residue}')
        fixture.success()
        require(not any(p.exists() for p in residue), f'Abandoned build directory: {residue}')
        print('Staging interruption: owned residue reclaimed, user directories preserved', flush=True)
        return
    committed = point == 'committed'
    journal = root / TX / ('committed' if committed else 'pending')
    expected = set(OUTPUTS) - ({EXE} if point == 'before-exe' else set())
    require(journal.is_file() and set(delta) == expected,
            f'Expected interruption {point}, got {status}, {delta}\n{log}')
    print(f'Interrupted {point}:', delta, flush=True)
    recovered = snapshot(root) if committed else before
    if external:
        path = root / ASSET
        staged = path.read_bytes()
        path.write_bytes(b'external change after interruption')
        mixed = snapshot(root)
        status, log = fixture.run()
        require(status != 0 and not changed(root, mixed) and (root / TX / 'pending').is_file()
                and 'External change' in log, f'External change not preserved: {log}')
        print('External change preserved:', log.strip().splitlines()[-1], flush=True)
        # Resolve just the deliberate conflict, leaving the real journal for recovery.
        path.write_bytes(staged)
    status, log = fixture.run(FIXTURE_FAIL='1')
    require(status != 0 and 'fixture: compiler failed' in log and not changed(root, recovered)
            and not (root / TX).exists(),
            f'Wrong recovery before compile: {changed(root, recovered)}\n{log}')
    if committed:
        fixture.verify()
    fixture.success()
    print('Recovery before compile and subsequent rebuild OK', flush=True)


def real_deletion(fixture):
    # SDK 0.2.22 creates this object during the native application compile.
    # Require that observation, not a time-based guess about compiler progress.
    root = fixture.root
    victim = root / 'web/removed-during-compile.js'
    write(victim, b'const inSnapshot = 1;')
    before = snapshot(root)
    obj_glob = '.zan-build-*/bin/ZanAgent.exe.obj' if WINDOWS else '.zan-build-*/bin/ZanAgent.o'
    with ThreadPoolExecutor(max_workers=1) as pool:
        build = pool.submit(fixture.run)
        while not build.done():
            if any((root / 'bin').glob(obj_glob)):
                victim.unlink()
                break
            time.sleep(0.05)
        status, log = build.result()
    delta = changed(root, before)
    print('Real deleted input:', status, delta, log[-350:], flush=True)
    require(not victim.exists() and status != 0 and 'inputs changed' in log.lower()
            and not delta and not (root / TX).exists(), log)
    fixture.version()


def real_build(fixture, baseline):
    root = fixture.root
    print('Isolated SDK:', fixture.env['ZANC'], sha(Path(fixture.env['ZANC'])), flush=True)
    fixture.env['ZANC'] = 'bin/sdk/toolchain/zanc' + EXT
    fixture.success()
    with fault(root, 'bin/licenses/monaco.txt') as controls:
        before = snapshot(root)
        with (root / 'web/index.html').open('ab') as f:
            f.write(b'\n<!-- isolated conflict -->')
        status, log = fixture.run(**controls)
        delta = changed(root, before)
        print('Real license conflict:', status, delta, log[-500:], flush=True)
        require(status != 0 and 'monaco.txt' in log and
                set(delta) == ({EXE, ASSET, INDEX, PACK} if baseline else set()), log)
    fixture.version()
    with (root / 'web/index.html').open('ab') as f:
        f.write(b'\n<!-- isolated compiler failure -->')
    broken = root / 'src/BuildFixtureInvalid.zan'
    write(broken, b'class BuildFixtureInvalid { public static void Broken( {\n')
    before = snapshot(root)
    status, log = fixture.run()
    delta = changed(root, before)
    print('Real compiler failure:', status, delta, log[-800:], flush=True)
    require(status != 0 and 'BuildFixtureInvalid.zan' in log and
            set(delta) == ({INDEX, PACK} if baseline else set()), log)
    fixture.version()
    broken.unlink()
    if not baseline:
        real_deletion(fixture)
        fixture.success()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--baseline', type=Path)
    parser.add_argument('--real', action='store_true')
    args = parser.parse_args()
    source = ROOT
    if args.baseline:
        source = args.baseline.resolve(strict=True)
        require(sha(source / 'scripts/build.sh') == ORIGINAL, 'Unexpected baseline build script')
    with temporary() as work:
        fixture = Fixture(work, source, None if args.real else stub(work))
        if args.real:
            real_build(fixture, bool(args.baseline))
        else:
            failures(fixture, bool(args.baseline))
            if not args.baseline:
                paths(fixture)
                for case in ('delete', 'concurrent', 'orphan'):
                    compiler_gate(fixture, case)
                interrupted(fixture, 'staged')
                interrupted(fixture, 'before-exe')
                interrupted(fixture, 'before-exe', external=True)
                interrupted(fixture, 'after-exe')
                interrupted(fixture, 'committed')


if __name__ == '__main__':
    main()
