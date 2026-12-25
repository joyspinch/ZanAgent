"""Record Windows builds and assemble only matching offline distributions."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import struct
import subprocess
import tarfile
import tempfile
import zipfile

from stage_sdk import ROOT, BIN, SKIP, SUFFIXES, check_layout

APP = BIN / 'publish'
SDK = BIN / 'sdk'
EXE = APP / 'ZanAgent.exe'
COMPILER = SDK / 'toolchain/zanc.exe'
RECEIPT = APP / 'build.json'
FILES = ('ZanAgent.exe', 'WebView2Loader.dll', 'web_assets.bin')


def sha(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def inputs(compiler):
    paths = [ROOT / f for f in ('scripts/build.sh', 'scripts/build_transaction.py',
                               'scripts/licenses/monaco.txt', 'tools/PackWeb.zan', 'zan.proj', 'assets/app.ico')]
    paths.extend(p for p in (ROOT / 'src').rglob('*.zan') if p != ROOT / 'src/WebAssets.zan')
    paths.extend(p for p in (ROOT / 'web').rglob('*') if p.is_file())
    hashes = {p.relative_to(ROOT).as_posix(): sha(p) for p in paths}
    hashes['compiler'] = sha(compiler)
    version = compiler.resolve().parents[1] / 'VERSION'
    hashes['sdk'] = version.read_text().strip() if version.is_file() else ''
    return hashlib.sha256(json.dumps(hashes, sort_keys=True).encode()).hexdigest()


def version(exe):
    with exe.open('rb') as f:
        f.seek(60)
        f.seek(struct.unpack('<I', f.read(4))[0])
        pe = f.read(94)
    if pe[:6] != b'PE\0\0\x64\x86' or pe[92:94] != b'\x02\0':
        raise ValueError('Expected a Windows x64 GUI executable')
    with tempfile.TemporaryDirectory() as work:
        env = {k: v for k, v in os.environ.items() if not k.startswith(('ZAN', 'LLM_'))}
        env.update(dict.fromkeys(('HOME','USERPROFILE','APPDATA','LOCALAPPDATA','TEMP','TMP'), work))
        result = subprocess.run([exe, '--version'], env=env, cwd=work, capture_output=True,
                                creationflags=subprocess.CREATE_NO_WINDOW, timeout=10, check=True)
        match = re.fullmatch(rb'ZanAgent (\d+\.\d+\.\d+) windows-x64 publish', result.stdout.strip())
        if not match or (Path(work) / '.zan').exists():
            raise ValueError('Not a publish build or --version opened a workspace')
        return match[1].decode()


def receipt(compiler):
    return {'version': version(EXE), 'inputs': inputs(compiler), 'sha256': {n: sha(APP / n) for n in FILES}}


def payload():
    for n in (*FILES, 'build.json'):
        yield APP / n, n
    yield ROOT / 'README.md', 'README.md'
    yield ROOT / 'scripts/QuickStart.txt', 'QuickStart.txt'
    yield ROOT / 'web/assets/markdown-it/LICENSE.txt', 'licenses/markdown-it.txt'
    yield ROOT / 'scripts/licenses/monaco.txt', 'licenses/monaco.txt'
    yield ROOT / 'web/assets/monaco/ThirdPartyNotices.txt', 'licenses/ThirdPartyNotices.txt'
    standards_dir = ROOT / 'docs/standards'
    if standards_dir.is_dir():
        for name in sorted(os.listdir(standards_dir)):
            path = standards_dir / name
            if path.is_file() and not path.is_symlink() and name.endswith('.md'):
                yield path, f'docs/standards/{name}'
    for base, dirs, files in os.walk(SDK, onerror=raise_error):
        dirs[:] = sorted(d for d in dirs if d.lower() not in SKIP | {'.zan'})
        for d in dirs:
            path = Path(base) / d
            if os.lstat(path).st_file_attributes & 0x400:
                raise ValueError(f'Linked SDK directory: {path}')
        for name in sorted(files):
            if name.lower() in SKIP or name.lower().endswith(SUFFIXES):
                continue
            path = Path(base) / name
            if path.is_symlink():
                raise ValueError(f'Linked SDK file: {path}')
            yield path, path.relative_to(BIN).as_posix()


def raise_error(error):
    raise error


def package(out, fmt):
    check_layout(SDK)
    for n in ('LICENSE', 'LICENSE.zh-CN', 'toolchain/debugger/bin/gdb.exe'):
        if not (SDK / n).is_file():
            raise ValueError(f'Missing SDK file {n}')
    sdk = (SDK / 'VERSION').read_text().strip()
    if not re.fullmatch(r'[\w.-]+', sdk):
        raise ValueError('Invalid SDK version')
    info = receipt(COMPILER)
    if (not RECEIPT.exists() or info != json.loads(RECEIPT.read_text()) or
            info['sha256']['web_assets.bin'] != sha(ROOT / 'src/web_assets.bin') or
            info['sha256']['WebView2Loader.dll'] != sha(SDK / 'toolchain/WebView2Loader.dll')):
        raise ValueError('Stale or mismatched build. Run bash scripts/publish_package.sh without --no-build')
    name = f'ZanAgent-{info["version"]}-rc-win-x64-sdk-{sdk}'
    out.mkdir(parents=True, exist_ok=True)
    dest = out / (name + '.' + fmt)
    with tempfile.TemporaryDirectory(dir=out) as tmp:
        archive = Path(tmp) / dest.name
        if fmt == 'zip':
            with zipfile.ZipFile(archive, 'w', zipfile.ZIP_DEFLATED, compresslevel=4) as z:
                for n in ('templates', 'packages'):
                    z.mkdir('ZanAgent/' + n + '/')
                for src, rel in payload():
                    z.write(src, 'ZanAgent/' + rel)
        else:
            with tarfile.open(archive, 'w:gz', compresslevel=4) as tar:
                for n in ('templates', 'packages'):
                    entry = tarfile.TarInfo(name + '/' + n)
                    entry.type, entry.mode = tarfile.DIRTYPE, 0o755
                    tar.addfile(entry)
                for src, rel in payload():
                    tar.add(src, name + '/' + rel, recursive=False)
        if info != receipt(COMPILER):
            raise ValueError('Build changed during packaging')
        checksum = Path(tmp) / (dest.name + '.sha256')
        checksum.write_text(f'{sha(archive)}  {dest.name}\n', encoding='ascii')
        archive.replace(dest)
        checksum.replace(out / checksum.name)
    print('Created', dest)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--inputs', type=Path)
    parser.add_argument('--record', nargs=2, metavar=('COMPILER', 'INPUTS'))
    parser.add_argument('--out', type=Path, default=ROOT / 'dist')
    parser.add_argument('--format', choices=('zip','tar.gz'), default='tar.gz')
    args = parser.parse_args()
    if args.inputs:
        print(inputs(args.inputs))
    elif args.record:
        record = receipt(Path(args.record[0]))
        if record['inputs'] != args.record[1]:
            raise ValueError('Sources changed during compilation')
        RECEIPT.write_text(json.dumps(record, indent=2) + '\n', encoding='utf8')
    else:
        package(args.out, args.format)
