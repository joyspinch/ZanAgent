#!/usr/bin/env python3
"""Cross-platform (Windows/macOS/Linux) runner for tests/agent.worker.cjs.

Usage:
  python3 -B tests/agent.worker.py [scenario ...]
  python3 -B tests/agent.worker.py --sdk ../zan-lang --publish recovery
  python3 -B tests/agent.worker.py --build-only
"""
import argparse
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import sys
import tempfile
import uuid

WINDOWS = os.name == 'nt'
EXT = '.exe' if WINDOWS else ''
ROOT = Path(__file__).resolve().parents[1]

ARTIFACT_RE = re.compile(
    r'^(?:(?:zanc2_zanrt_core|zan_embed_api|zan_inflate|'
    r'zanrt_(?:io_mt|io|sync|wasm|file|decimal|co|mem|crash|'
    r'timer_(?:base|diag|sched|gc|dbl)|'
    r'crypto_Hw(?:Aes|Asym|Base64|Cpu|Crc|Gcm|Hash|Pixel|Sm4))'
    r')\.(?:obj|o)|libzan(?:crash|crypto|timer)\.a)(?:\.(?:stamp|lock))?$'
)


def assert_worker_directory(path: Path):
    cur = path
    while True:
        info = cur.lstat()
        if not stat.S_ISDIR(info.st_mode) or stat.S_ISLNK(info.st_mode):
            raise RuntimeError(f'Missing or linked Worker directory: {cur}')
        if WINDOWS and (info.st_file_attributes & stat.FILE_ATTRIBUTE_REPARSE_POINT):
            raise RuntimeError(f'Linked Worker directory: {cur}')
        if cur.parent == cur:
            break
        cur = cur.parent


def resolve_sdk(explicit: str | None) -> Path:
    if explicit:
        return Path(explicit).resolve()
    env_home = os.environ.get('ZAN_HOME')
    if env_home and Path(env_home).is_dir():
        return Path(env_home).resolve()
    return (ROOT.parent / 'zan-lang').resolve()


def resolve_compiler(sdk: Path) -> Path:
    for rel in (f'toolchain/zanc{EXT}', f'build/zanc{EXT}', f'bin/zanc{EXT}'):
        cand = sdk / rel
        if cand.is_file():
            return cand
    found = shutil.which(f'zanc{EXT}')
    if found:
        return Path(found).resolve()
    raise FileNotFoundError(f'zanc{EXT} not found under {sdk} or PATH')


def resolve_packages(sdk: Path, explicit: str | None) -> Path:
    candidates = []
    if explicit:
        candidates.append(Path(explicit))
    if os.environ.get('ZAN_PACKAGES_PATH'):
        candidates.append(Path(os.environ['ZAN_PACKAGES_PATH']))
    candidates.extend([
        sdk / 'packages',
        ROOT / '.zan-packages',
        ROOT.parent / 'zan-packages-split',
    ])
    for cand in candidates:
        if cand.is_dir():
            return cand.resolve()
    raise FileNotFoundError('Could not locate Zan packages directory (set ZAN_PACKAGES_PATH or --packages)')


def detect_macos_llvm_lib(compiler: Path) -> str | None:
    if sys.platform != 'darwin' or os.environ.get('ZAN_LLVM_LIB'):
        return os.environ.get('ZAN_LLVM_LIB')
    cands = []
    cache = compiler.parent / 'CMakeCache.txt'
    if cache.is_file():
        text = cache.read_text(encoding='utf-8', errors='replace')
        m = re.search(r'^LLVM_DIR:[^=]*=(.+)/cmake/llvm$', text, re.M)
        if m:
            cands.append(Path(m.group(1)))
    cands.extend([
        Path.home() / '.homebrew/opt/llvm/lib',
        Path('/opt/homebrew/opt/llvm/lib'),
        Path('/usr/local/opt/llvm/lib'),
    ])
    for d in cands:
        lib = d / 'libLLVM.dylib'
        if lib.is_file():
            return str(lib)
    return None


def resolve_node() -> str | None:
    found = shutil.which('node')
    if found:
        return found
    cands = [Path('/opt/homebrew/bin/node'), Path('/usr/local/bin/node')]
    bases = [Path.home()]
    for parent in ROOT.parents:
        if parent not in bases and len(parent.parts) >= 2:
            bases.append(parent)
    for base in bases:
        local_dir = base / '.local'
        if local_dir.is_dir():
            cands.extend(sorted(local_dir.glob('node-*/bin/node'), reverse=True))
    for cand in cands:
        if cand.is_file() and os.access(cand, os.X_OK):
            return str(cand)
    return None


def cleanup_worker_build(temp_root: Path, build_dir: Path, cache_dir: Path, worker_exe: Path):
    if not re.fullmatch(r'zan-worker-build-[a-f0-9]{32}', build_dir.name):
        raise RuntimeError(f'Unexpected Worker build path: {build_dir}')
    if build_dir.parent != temp_root or cache_dir != build_dir / 'rt_cache':
        raise RuntimeError(f'Unexpected Worker build layout: {build_dir}')
    assert_worker_directory(build_dir)
    if cache_dir.exists():
        assert_worker_directory(cache_dir)
        for entry in list(cache_dir.iterdir()):
            info = entry.lstat()
            if not stat.S_ISDIR(info.st_mode) and not stat.S_ISLNK(info.st_mode) and ARTIFACT_RE.fullmatch(entry.name):
                entry.unlink()
        if not any(cache_dir.iterdir()):
            cache_dir.rmdir()
    if worker_exe.exists():
        info = worker_exe.lstat()
        if not stat.S_ISDIR(info.st_mode) and not stat.S_ISLNK(info.st_mode):
            worker_exe.unlink()
    leftover = list(build_dir.iterdir())
    if leftover:
        # Remove compiler-emitted object/debug siblings only if they match worker basename
        for entry in leftover:
            info = entry.lstat()
            if not stat.S_ISDIR(info.st_mode) and not stat.S_ISLNK(info.st_mode) and entry.name.startswith(worker_exe.name + '.'):
                entry.unlink()
    if any(build_dir.iterdir()):
        raise RuntimeError(f'Unrecognized entries remain in {build_dir}: {[p.name for p in build_dir.iterdir()]}')
    build_dir.rmdir()


def main():
    parser = argparse.ArgumentParser(description='Cross-platform Worker integration test runner')
    parser.add_argument('--sdk', default=None, help='Path to Zan SDK checkout/install')
    parser.add_argument('--packages', default=None, help='Path to Zan packages directory')
    parser.add_argument('--publish', action='store_true', help='Compile worker with --publish -O2 --define PUBLISH')
    parser.add_argument('--build-only', action='store_true', help='Compile worker test executable and exit without running Node')
    parser.add_argument('scenarios', nargs='*', help='Optional scenario names for tests/agent.worker.cjs')
    args = parser.parse_args()

    sdk = resolve_sdk(args.sdk)
    compiler = resolve_compiler(sdk)
    packages = resolve_packages(sdk, args.packages)

    main_app = (ROOT / 'src/App.zan').resolve()
    src_files = sorted(
        str(p.resolve()) for p in (ROOT / 'src').rglob('*.zan')
        if p.resolve() != main_app
    )
    worker_sources = [
        str((ROOT / 'tests/worker/verify_agent_worker.zan').resolve()),
        str((ROOT / 'tests/worker/WorkerRecovery.zan').resolve()),
        str((ROOT / 'tests/worker/WorkerIntegration.SolutionPoints.zan').resolve()),
    ]

    temp_root = Path(tempfile.gettempdir()).resolve()
    assert_worker_directory(temp_root)
    build_dir = temp_root / f'zan-worker-build-{uuid.uuid4().hex}'
    cache_dir = build_dir / 'rt_cache'
    worker_exe = build_dir / f'worker{EXT}'

    build_dir.mkdir(mode=0o700)
    try:
        assert_worker_directory(build_dir)
        cache_dir.mkdir(mode=0o700)
        assert_worker_directory(cache_dir)

        env = os.environ.copy()
        env['ZAN_HOME'] = str(sdk)
        env['ZAN_PACKAGES_PATH'] = str(packages)
        env['ZAN_RUNTIME_CACHE_DIR'] = str(cache_dir)
        env['ZAN_BUILD_CACHE'] = '0'
        llvm_lib = detect_macos_llvm_lib(compiler)
        if llvm_lib:
            env['ZAN_LLVM_LIB'] = llvm_lib
            env.setdefault('DYLD_FALLBACK_LIBRARY_PATH', str(Path(llvm_lib).parent))

        flags = []
        if args.publish:
            flags.extend(['--publish', '-O2', '--define', 'PUBLISH'])
            ver_file = sdk / 'VERSION'
            if ver_file.is_file() and ver_file.read_text(encoding='utf-8').strip() == '0.2.22':
                flags.append('--no-strict-null')

        cmd = [
            str(compiler),
            *worker_sources,
            *src_files,
            *flags,
            '--auto-stdlib',
            '--pkg-dir', str(packages),
            '-o', str(worker_exe),
        ]
        print(f'==> Building worker test binary ({compiler.name})', flush=True)
        subprocess.run(cmd, cwd=ROOT, env=env, check=True)
        if not worker_exe.is_file():
            raise RuntimeError(f'Worker binary was not produced: {worker_exe}')
        print(f'==> Built {worker_exe}', flush=True)

        if args.build_only:
            return

        node = resolve_node()
        if not node:
            raise FileNotFoundError('Node.js (node) is required to run tests/agent.worker.cjs (or pass --build-only)')
        node_dir = str(Path(node).parent)
        path_parts = env.get('PATH', '').split(os.pathsep)
        if node_dir not in path_parts:
            env['PATH'] = node_dir + os.pathsep + env.get('PATH', '')
        subprocess.run([node, str(ROOT / 'tests/agent.worker.cjs'), str(worker_exe), *args.scenarios],
                       cwd=ROOT, env=env, check=True)
    finally:
        try:
            cleanup_worker_build(temp_root, build_dir, cache_dir, worker_exe)
        except Exception as exc:
            print(f'Warning: Worker cleanup incomplete at {build_dir}: {exc}', file=sys.stderr)


if __name__ == '__main__':
    main()
