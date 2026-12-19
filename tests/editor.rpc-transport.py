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


def run(source, sdk):
    compiler = sdk / 'toolchain/zanc.exe'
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
        env = dict(os.environ, ZAN_HOME=str(sdk), ZAN_SDK_PATH=str(sdk),
                   ZAN_TOOLCHAIN_DIR=str(sdk / 'toolchain'), ZAN_STDLIB_DIR=str(sdk / 'stdlib'),
                   ZAN_PACKAGES_PATH=str(sdk / 'packages'), ZAN_BUILD_CACHE='0',
                   ZAN_RUNTIME_CACHE_DIR=str(cache))
        settings = dict(cwd=work, env=env, stdin=subprocess.DEVNULL,
                        creationflags=subprocess.IDLE_PRIORITY_CLASS | subprocess.CREATE_NO_WINDOW)
        exe = work / 'probe.exe'
        build = subprocess.run([compiler, probe.name, 'RpcStdioTransport.zan', '--auto-stdlib',
                                '--pkg-dir', sdk / 'packages', '-o', exe], timeout=300, **settings)
        print('compiler exit', build.returncode, flush=True)
        if build.returncode:
            return build.returncode
        result = subprocess.run([exe, sys.executable, work / 'peer.py', work], timeout=75, **settings)
        print('probe exit', result.returncode, flush=True)
        return result.returncode
    finally:
        if (work.parent != parent or work.resolve() != work or not work.name.startswith('zan-rpc-')
                or not os.path.samestat(identity, work.stat())
                or any(p.lstat().st_file_attributes & 0x400 for p in (work, *work.rglob('*')))):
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
