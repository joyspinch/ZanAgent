"""Record macOS/Linux publish builds and assemble verified offline distributions (.tar.gz/.zip/.app/.dmg)."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import plistlib
import re
import shutil
import stat
import subprocess
import sys
import tarfile
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[1]
BIN = ROOT / 'bin'
APP = BIN / 'publish'
SDK = BIN / 'sdk'
EXE = APP / 'ZanAgent'
RECEIPT = APP / 'build.json'
FILES = ('ZanAgent', 'web_assets.bin')

SKIP = {'rt_cache', 'node_modules', '.git', '.github', '.zan_agent', '.zanbuild', '_scratch',
        '.build', 'obj', 'logs', '__pycache__', '.ds_store', 'thumbs.db', '.zan'}
SUFFIXES = ('.log', '.tmp', '.bak', '.pyc', '.db', '.db-shm', '.db-wal', '.pdb', '.ilk', '.swp', '.verify')

MACHO_MAGICS = (b'\xcf\xfa\xed\xfe', b'\xfe\xed\xfa\xcf', b'\xca\xfe\xba\xbe', b'\xce\xfa\xed\xfe')


def sha(path: Path) -> str:
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def resolve_compiler(explicit: Path | None = None) -> Path:
    if explicit and explicit.is_file():
        return explicit.resolve()
    env_zanc = os.environ.get('ZANC')
    if env_zanc and Path(env_zanc).is_file():
        return Path(env_zanc).resolve()
    for cand in (
        SDK / 'toolchain/zanc',
        Path(os.environ['ZAN_HOME']) / 'toolchain/zanc' if os.environ.get('ZAN_HOME') else None,
        Path(os.environ['ZAN_HOME']) / 'build/zanc' if os.environ.get('ZAN_HOME') else None,
        ROOT.parent / 'zan-lang/build/zanc',
        ROOT.parent / 'zan-lang/bin/zanc',
    ):
        if cand and cand.is_file():
            return cand.resolve()
    found = shutil.which('zanc')
    if found:
        return Path(found).resolve()
    raise FileNotFoundError('zanc compiler not found. Set ZANC or ZAN_HOME.')


def inputs(compiler: Path) -> str:
    paths = [ROOT / f for f in (
        'scripts/build.sh', 'scripts/build_transaction.py',
        'scripts/licenses/monaco.txt', 'tools/PackWeb.zan', 'zan.proj',
    )]
    if (ROOT / 'assets/app.ico').is_file():
        paths.append(ROOT / 'assets/app.ico')
    paths.extend(p for p in (ROOT / 'src').rglob('*.zan') if p != ROOT / 'src/WebAssets.zan')
    paths.extend(p for p in (ROOT / 'web').rglob('*') if p.is_file())
    hashes = {p.relative_to(ROOT).as_posix(): sha(p) for p in paths}
    hashes['compiler'] = sha(compiler)
    ver_file = compiler.resolve().parents[1] / 'VERSION'
    hashes['sdk'] = ver_file.read_text(encoding='utf-8').strip() if ver_file.is_file() else ''
    return hashlib.sha256(json.dumps(hashes, sort_keys=True).encode()).hexdigest()


def probe_binary(exe: Path) -> tuple[str, str]:
    with exe.open('rb') as f:
        magic = f.read(4)
    if sys.platform == 'darwin':
        if magic not in MACHO_MAGICS:
            raise ValueError(f'Expected a macOS Mach-O executable: {exe}')
    else:
        if magic != b'\x7fELF':
            raise ValueError(f'Expected a Linux ELF executable: {exe}')
    with tempfile.TemporaryDirectory() as work:
        env = {k: v for k, v in os.environ.items() if not k.startswith(('ZAN', 'LLM_'))}
        env.update(dict.fromkeys(('HOME', 'TMPDIR', 'TEMP', 'TMP'), work))
        result = subprocess.run([str(exe), '--version'], env=env, cwd=work,
                                capture_output=True, timeout=10, check=True)
        match = re.fullmatch(rb'ZanAgent (\d+\.\d+\.\d+) ((?:macos|linux)-(?:arm64|x64)) publish',
                             result.stdout.strip())
        if not match or (Path(work) / '.zan').exists():
            raise ValueError(f'Not a publish build or --version opened a workspace: {result.stdout!r}')
        return match[1].decode(), match[2].decode()


def receipt(compiler: Path) -> dict:
    ver, plat = probe_binary(EXE)
    return {
        'version': ver,
        'platform': plat,
        'inputs': inputs(compiler),
        'sha256': {n: sha(APP / n) for n in FILES},
    }


def raise_error(error):
    raise error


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
    if SDK.is_dir():
        for base, dirs, files in os.walk(SDK, onerror=raise_error):
            dirs[:] = sorted(d for d in dirs if d.lower() not in SKIP)
            for d in dirs:
                path = Path(base) / d
                if path.is_symlink():
                    raise ValueError(f'Linked SDK directory: {path}')
            for name in sorted(files):
                if name.lower() in SKIP or name.lower().endswith(SUFFIXES):
                    continue
                path = Path(base) / name
                if path.is_symlink():
                    raise ValueError(f'Linked SDK file: {path}')
                yield path, path.relative_to(BIN).as_posix()


def sdk_tag() -> str:
    ver_file = SDK / 'VERSION'
    if ver_file.is_file():
        sdk = ver_file.read_text(encoding='utf-8').strip()
        if not re.fullmatch(r'[\w.-]+', sdk):
            raise ValueError(f'Invalid SDK version: {sdk}')
        return f'-sdk-{sdk}'
    return ''


def assemble_app_bundle(bundle_dir: Path, ver: str):
    macos_dir = bundle_dir / 'Contents/MacOS'
    res_dir = bundle_dir / 'Contents/Resources'
    macos_dir.mkdir(parents=True, exist_ok=True)
    res_dir.mkdir(parents=True, exist_ok=True)

    plist = {
        'CFBundleDevelopmentRegion': 'en',
        'CFBundleDisplayName': 'ZanAgent',
        'CFBundleExecutable': 'ZanAgent',
        'CFBundleIdentifier': 'com.zanlang.ZanAgent',
        'CFBundleInfoDictionaryVersion': '6.0',
        'CFBundleName': 'ZanAgent',
        'CFBundlePackageType': 'APPL',
        'CFBundleShortVersionString': ver,
        'CFBundleVersion': ver,
        'LSMinimumSystemVersion': '13.0',
        'NSHighResolutionCapable': True,
    }
    icns = ROOT / 'assets/app.icns'
    if icns.is_file():
        shutil.copy2(icns, res_dir / 'AppIcon.icns')
        plist['CFBundleIconFile'] = 'AppIcon'

    with (bundle_dir / 'Contents/Info.plist').open('wb') as fp:
        plistlib.dump(plist, fp)

    for src, rel in payload():
        if rel in (*FILES, 'build.json') or rel.startswith('sdk/'):
            dst = macos_dir / rel
        else:
            dst = res_dir / rel
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(src, dst)
    (macos_dir / 'ZanAgent').chmod(0o755)
    for d in ('templates', 'packages'):
        (macos_dir / d).mkdir(exist_ok=True)


def write_zip(archive: Path, root_name: str):
    with zipfile.ZipFile(archive, 'w', zipfile.ZIP_DEFLATED, compresslevel=4) as z:
        for d in ('templates', 'packages'):
            z.mkdir(f'{root_name}/{d}/')
        for src, rel in payload():
            zi = zipfile.ZipInfo.from_file(src, f'{root_name}/{rel}')
            mode = src.stat().st_mode
            if rel == 'ZanAgent':
                mode |= stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH
            zi.external_attr = (mode & 0xFFFF) << 16
            with src.open('rb') as fp:
                z.writestr(zi, fp.read(), compress_type=zipfile.ZIP_DEFLATED, compresslevel=4)


def write_targz(archive: Path, root_name: str):
    with tarfile.open(archive, 'w:gz', compresslevel=4) as tar:
        for d in ('templates', 'packages'):
            entry = tarfile.TarInfo(f'{root_name}/{d}')
            entry.type, entry.mode = tarfile.DIRTYPE, 0o755
            tar.addfile(entry)
        for src, rel in payload():
            info = tar.gettarinfo(src, arcname=f'{root_name}/{rel}')
            if rel == 'ZanAgent':
                info.mode = 0o755
            with src.open('rb') as fp:
                tar.addfile(info, fp)


def package(out: Path, fmt: str, compiler: Path):
    if fmt in ('app', 'dmg') and sys.platform != 'darwin':
        raise ValueError(f'Format {fmt} is only supported on macOS')
    info = receipt(compiler)
    if (not RECEIPT.is_file() or info != json.loads(RECEIPT.read_text(encoding='utf-8')) or
            info['sha256']['web_assets.bin'] != sha(ROOT / 'src/web_assets.bin')):
        raise ValueError('Stale or mismatched build. Run bash scripts/publish_package.sh without --no-build')

    ver, plat = info['version'], info['platform']
    name = f'ZanAgent-{ver}-{plat}{sdk_tag()}'
    out.mkdir(parents=True, exist_ok=True)

    with tempfile.TemporaryDirectory(dir=out) as tmp_str:
        tmp = Path(tmp_str)
        if fmt == 'app':
            bundle = tmp / 'ZanAgent.app'
            assemble_app_bundle(bundle, ver)
            if info != receipt(compiler):
                raise ValueError('Build changed during packaging')
            dest = out / f'{name}.app'
            if dest.exists():
                shutil.rmtree(dest)
            bundle.replace(dest)
            manifest = out / f'{dest.name}.sha256'
            lines = []
            for p in sorted(dest.rglob('*')):
                if p.is_file():
                    lines.append(f'{sha(p)}  {p.relative_to(out).as_posix()}\n')
            manifest.write_text(''.join(lines), encoding='ascii')
            print('Created', dest)
            return

        if fmt == 'dmg':
            stage = tmp / 'dmg-root'
            stage.mkdir()
            assemble_app_bundle(stage / 'ZanAgent.app', ver)
            os.symlink('/Applications', stage / 'Applications')
            dest = out / f'{name}.dmg'
            archive = tmp / dest.name
            subprocess.run([
                'hdiutil', 'create',
                '-volname', f'ZanAgent {ver}',
                '-srcfolder', str(stage),
                '-ov', '-format', 'UDZO',
                str(archive),
            ], check=True)
        elif fmt == 'zip':
            dest = out / f'{name}.zip'
            archive = tmp / dest.name
            write_zip(archive, 'ZanAgent')
        else:
            dest = out / f'{name}.tar.gz'
            archive = tmp / dest.name
            write_targz(archive, name)

        if info != receipt(compiler):
            raise ValueError('Build changed during packaging')
        checksum = tmp / (dest.name + '.sha256')
        checksum.write_text(f'{sha(archive)}  {dest.name}\n', encoding='ascii')
        archive.replace(dest)
        checksum.replace(out / checksum.name)
    print('Created', dest)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--inputs', type=Path)
    parser.add_argument('--record', nargs=2, metavar=('COMPILER', 'INPUTS'))
    parser.add_argument('--compiler', type=Path, default=None)
    parser.add_argument('--out', type=Path, default=ROOT / 'dist')
    parser.add_argument('--format', choices=('tar.gz', 'zip', 'app', 'dmg'), default='tar.gz')
    args = parser.parse_args()
    if args.inputs:
        print(inputs(args.inputs))
    elif args.record:
        record = receipt(Path(args.record[0]))
        if record['inputs'] != args.record[1]:
            raise ValueError('Sources changed during compilation')
        RECEIPT.write_text(json.dumps(record, indent=2) + '\n', encoding='utf-8')
    else:
        package(args.out, args.format, resolve_compiler(args.compiler))


if __name__ == '__main__':
    main()
