"""Run python -B tests/editor.rpc-transport.py with the bundled SDK (Windows).

The second mode is a framed stdio peer launched by the real Zan transport.
Only the private build copy exposes the size of the response table.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time


def frame(message):
    body = json.dumps(message, separators=(',', ':')).encode()
    return b'Content-Length: %d\r\n\r\n' % len(body) + body


def peer():
    held = None
    stream = sys.stdin.buffer
    while line := stream.readline():
        assert line.startswith(b'Content-Length: ')
        assert stream.readline() == b'\r\n'
        msg = json.loads(stream.read(int(line.split(b':')[1])))
        dap = 'command' in msg
        action = msg['command' if dap else 'method']
        key = msg.get('seq' if dap else 'id')

        def response(value, number=key):
            if dap:
                return frame(dict(type='response', request_seq=number, command=action,
                                  success=True, body=value))
            return frame(dict(jsonrpc='2.0', id=number, result=value))

        data = response(action)
        if action in ('late', 'hold'):
            assert held is None
            held = data
            if action == 'late':
                # Only release when the caller's timeout has already returned.
                continue
            data = frame(dict(jsonrpc='2.0', method='held'))
        elif action == 'release':
            assert held is not None
            data += held  # Reply to the second concurrent request first.
            held = None
        elif action == 'duplicate':
            data += response('second')
        elif action == 'orphan':
            data = response('unsolicited', number=key + 100000) + data
        elif action == 'continue':
            data += frame(dict(type='event', event='stopped'))
        elif action == 'notify':
            assert key is None
            data = frame(dict(jsonrpc='2.0', method='diagnostics'))
        elif action == 'stall':
            data = frame(dict(jsonrpc='2.0', method='held'))
        elif action == 'error':
            data = frame(dict(jsonrpc='2.0', id=key, error={'code': -32601}))
        elif action == 'edge':
            time.sleep(.009)
        elif action == 'broken':
            os.close(0)
        sys.stdout.buffer.write(data)
        sys.stdout.buffer.flush()
        if action in ('broken', 'stall'):
            time.sleep(15)  # Closed input or live unread pipe, until Stop.
            return
        if action == 'last':
            return


def resolve_toolchain(sdk, repo):
    is_win = os.name == 'nt'
    exe_ext = '.exe' if is_win else ''
    compiler = None
    env_zanc = os.environ.get('ZANC', '').strip()
    candidates = []
    if env_zanc:
        candidates.append(Path(env_zanc))
    candidates.extend([
        sdk / 'toolchain' / f'zanc{exe_ext}',
        repo / '../zan-lang/build' / f'zanc{exe_ext}',
        repo / '../zan-lang/bin' / f'zanc{exe_ext}',
    ])
    for cand in candidates:
        if cand.is_file():
            compiler = cand.resolve()
            break
    if compiler is None:
        compiler = (sdk / 'toolchain' / f'zanc{exe_ext}').resolve()

    stdlib = None
    for cand in [Path(os.environ.get('ZAN_STDLIB_DIR', '')) if os.environ.get('ZAN_STDLIB_DIR') else None,
                 sdk / 'stdlib', compiler.parent.parent / 'stdlib']:
        if cand and cand.is_dir():
            stdlib = cand.resolve()
            break

    packages = None
    for cand in [Path(os.environ.get('ZAN_PACKAGES_PATH', '')) if os.environ.get('ZAN_PACKAGES_PATH') else None,
                 sdk / 'packages', repo / '.zan-packages', repo / '../zan-packages-split']:
        if cand and cand.is_dir():
            packages = cand.resolve()
            break

    return compiler, stdlib or (sdk / 'stdlib'), packages or (sdk / 'packages')


def is_reparse_or_symlink(p):
    if os.name == 'nt':
        return bool(p.lstat().st_file_attributes & 0x400)
    return p.is_symlink()


def run(source, sdk):
    repo = Path(__file__).resolve().parent.parent
    compiler, stdlib, packages = resolve_toolchain(sdk, repo)
    probe = Path(__file__).parent / 'transport/RpcTransportProbe.zan'
    parent = Path(tempfile.gettempdir()).resolve()
    work = Path(tempfile.mkdtemp(dir=parent, prefix='zan-rpc-'))
    identity = work.stat()
    try:
        for path in (source, probe, Path(__file__), compiler):
            print(path.name, hashlib.sha256(path.read_bytes()).hexdigest(), flush=True)
        text = source.read_text(encoding='utf-8')
        anchor = '    public bool IsRunning()'
        assert text.count(anchor) == 1
        counter = ('    internal int TestEntries() {\n'
                   '        lock (this.stateLock) { return this.responses.Count; }\n'
                   '    }\n\n')
        (work / 'RpcStdioTransport.zan').write_text(text.replace(anchor, counter + anchor), encoding='utf-8')
        shutil.copyfile(probe, work / probe.name)
        shutil.copyfile(__file__, work / 'peer.py')
        cache = work / 'cache'
        cache.mkdir()
        env = dict(os.environ, ZAN_HOME=str(compiler.parent.parent), ZAN_SDK_PATH=str(sdk),
                   ZAN_TOOLCHAIN_DIR=str(compiler.parent), ZAN_STDLIB_DIR=str(stdlib),
                   ZAN_PACKAGES_PATH=str(packages), ZAN_BUILD_CACHE='0',
                   ZAN_RUNTIME_CACHE_DIR=str(cache))
        if sys.platform == 'darwin' and not env.get('ZAN_LLVM_LIB'):
            cmake_cache = compiler.parent / 'CMakeCache.txt'
            if cmake_cache.is_file():
                for ln in cmake_cache.read_text(encoding='utf-8', errors='ignore').splitlines():
                    if ln.startswith('LLVM_DIR:') and '/cmake/llvm' in ln:
                        llvm_lib = ln.split('=', 1)[1].rsplit('/cmake/llvm', 1)[0]
                        if (Path(llvm_lib) / 'libLLVM.dylib').is_file():
                            env['ZAN_LLVM_LIB'] = str(Path(llvm_lib) / 'libLLVM.dylib')
                            env.setdefault('DYLD_FALLBACK_LIBRARY_PATH', llvm_lib)
                        break
        settings = dict(cwd=work, env=env, stdin=subprocess.DEVNULL)
        if os.name == 'nt':
            settings['creationflags'] = subprocess.IDLE_PRIORITY_CLASS | subprocess.CREATE_NO_WINDOW
        exe = work / ('probe.exe' if os.name == 'nt' else 'probe')
        build = subprocess.run([str(compiler), probe.name, 'RpcStdioTransport.zan', '--auto-stdlib',
                                '--pkg-dir', str(packages), '-o', str(exe)], timeout=300, **settings)
        print('compiler exit', build.returncode, flush=True)
        if build.returncode:
            return build.returncode
        result = subprocess.run([str(exe), sys.executable, str(work / 'peer.py'), str(work)], timeout=75, **settings)
        print('probe exit', result.returncode, flush=True)
        return result.returncode
    finally:
        if (work.parent != parent or work.resolve() != work or not work.name.startswith('zan-rpc-')
                or not os.path.samestat(identity, work.stat())
                or any(is_reparse_or_symlink(p) for p in (work, *work.rglob('*')))):
            raise RuntimeError(f'Unexpected test directory, retained {work}')
        shutil.rmtree(work)


if __name__ == '__main__':
    if sys.argv[1:] == ['--peer']:
        peer()
    else:
        repo = Path(__file__).resolve().parent.parent
        parser = argparse.ArgumentParser()
        parser.add_argument('--source', type=Path, default=repo / 'src/workbench/RpcStdioTransport.zan')
        parser.add_argument('--sdk', type=Path, default=repo / 'bin/sdk')
        args = parser.parse_args()
        sys.exit(run(args.source.resolve(), args.sdk.resolve()))
