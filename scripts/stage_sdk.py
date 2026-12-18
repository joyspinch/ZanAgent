"""Assemble an offline Windows SDK next to ZanAgent without modifying the SDK checkout."""
import argparse
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import time

ROOT = Path(__file__).resolve().parents[1]
BIN = ROOT / 'bin'
TOOLS = ('zanc zan-mvc zan-lsp zan-dap zan-gui-aot zanfmt zandoc zan-check ld ld.lld llvm-ar llvm-nm opt llc').split()
SKIP = {'rt_cache', 'node_modules', '.git', '.github', '.zan_agent', '.zanbuild', '_scratch', '.build', 'obj', 'logs', '__pycache__', '.ds_store', 'thumbs.db'}
SUFFIXES = ('.log', '.tmp', '.bak', '.pyc', '.db', '.db-shm', '.db-wal', '.pdb', '.ilk', '.swp', '.verify')


def assemble(src, out, gdb):
    dev = (src / 'build/zanc.exe').is_file()
    tools = src / ('build' if dev else 'toolchain')

    def copy(path, dest):
        target = out / dest
        target.parent.mkdir(parents=True, exist_ok=True)
        if path.is_symlink() or getattr(os.path, 'isjunction', lambda _: False)(path):
            raise ValueError(f'Linked input: {path}')
        if path.is_dir():
            def ignore(folder, names):
                reject = SKIP | ({'bin', 'build', 'uploads', 'node_modules'} if dest == 'templates' else set())
                return [n for n in names if n.lower() in reject or n.lower().endswith(SUFFIXES) or
                        getattr(os.lstat(Path(folder) / n), 'st_file_attributes', 0) & 0x400]
            shutil.copytree(path, target, ignore=ignore, dirs_exist_ok=True)
        else:
            shutil.copy2(path, target)

    if not dev:
        # A released SDK can contain new platforms, offline tools and manifests unknown to this build.
        if not (tools / 'zanc.exe').is_file() or src in out.parents:
            raise ValueError(f'Expected an unpacked SDK with toolchain/zanc.exe: {src}')
        copy(src, '.')
        if not (out / 'toolchain/WebView2Loader.dll').is_file():
            copy(BIN / 'WebView2Loader.dll', 'toolchain/WebView2Loader.dll')
        verify(out)
        return

    # Match the source-only trees in Zan's Windows SDK plan. Ignored application data,
    # build outputs and local experiment files must not become templates or examples.
    source_trees = ['examples', 'templates', 'tools', 'src/runtime', 'src/accel']
    if (src / '.git').exists():
        listing = subprocess.check_output(['git', '-C', src, 'ls-files', '--cached', '--others', '--exclude-standard', '-z', '--', *source_trees])
        for rel in listing.decode('utf8').split('\0'):
            if not rel:
                continue
            path = src / rel
            if not path.is_file() or path.suffix.lower() in SUFFIXES or set(Path(rel).parts) & (SKIP | {'bin','build','uploads'}):
                continue
            copy(path, rel.removeprefix('src/'))
    else:
        for rel in source_trees:
            copy(src / rel, rel.removeprefix('src/'))
    for name in ['VERSION', 'assets/zan.ico', 'stdlib', 'packages']:
        copy(src / name, name)
    for notice in src.glob('LICENSE*'):
        copy(notice, notice.name)
    copy(src / 'assets/zan.ico', 'toolchain/zan.ico')
    sources = src / 'scripts/compiler_sources.txt'
    copy(sources, 'bootstrap/compiler_sources.txt')
    for line in sources.read_text(encoding='utf-8-sig').splitlines():
        name = line.strip()
        if name and not name.startswith('#'):
            if Path(name).is_absolute() or '..' in Path(name).parts:
                raise ValueError(f'Invalid compiler source: {name}')
            copy(src / 'src' / (name + '.zan'), 'bootstrap/' + name + '.zan')
    copy(out / 'runtime/Core', 'bootstrap/runtime/Core')
    copy(out / 'tools/ai_pack', 'ai')
    for doc in (out / 'ai/docs').glob('*.md'):
        copy(doc, doc.name if doc.name == 'AI_README.md' else 'docs/' + doc.name)
    copy(out / 'tools/mcp_server/gallery.json', 'knowledge/gallery.seed.json')
    knowledge = tools / 'knowledge'
    for name in ['symbols.json', 'packages-catalog.json', 'gallery.json', 'examples-catalog.json']:
        if name == 'symbols.json' or (knowledge / name).exists():
            copy(knowledge / name, 'knowledge/' + name)
    for name in TOOLS + ['zan-pm']:
        exe = name + '.exe'
        if name != 'zan-pm' or (tools / exe).exists():
            copy(tools / exe, 'toolchain/' + exe)
    copy(tools / 'zan-mcp.exe', 'tools/zan-mcp.exe')
    loader = tools / 'WebView2Loader.dll'
    copy(loader if loader.exists() else BIN / loader.name, 'toolchain/WebView2Loader.dll')
    llvm = tools / 'LLVM-C.dll'
    if not llvm.exists():
        cache = (tools / 'CMakeCache.txt').read_text(encoding='utf8')
        match = re.search(r'^ZAN_LLVM_LLC_EXECUTABLE:[^=]+=(.+)$', cache, re.M)
        if match:
            llvm = Path(match[1]).with_name(llvm.name)
    copy(llvm, 'toolchain/LLVM-C.dll')
    targets = {d.name for d in (src / 'toolchain').iterdir() if d.is_dir() and d.name != 'debugger'}
    # Some sysroots (e.g. riscv64) exist only in the build output.
    platforms = 'linux-arm64 linux-riscv64 win-arm64 wasm32 riscv64 macos ios ohos-x64 ohos-arm64 android-arm64 android-x64'
    targets.update(name for name in platforms.split() if (tools / name).is_dir())
    for name in sorted(targets | {'mingw', 'win-x64', 'linux-musl'}):
        path = tools / name
        if not path.is_dir():
            path = src / 'toolchain' / name
        copy(path, 'toolchain/' + name)
    debugger = src / 'toolchain/debugger/bin/gdb.exe'
    if not gdb:
        gdb = debugger if debugger.exists() else shutil.which('gdb.exe')
    if not gdb:
        raise ValueError('Specify --gdb with the path to gdb.exe')
    gdb = Path(gdb).resolve(strict=True)
    real = gdb.parents[1] / 'gdb64/bin/gdb.exe'
    if real.is_file():
        gdb = real
    for path in [gdb, *gdb.parent.glob('*.dll'), gdb.parent / 'Lib', gdb.parent / 'DLLs']:
        if path.exists():
            copy(path, 'toolchain/debugger/bin/' + path.name)
    share = gdb.parents[1] / 'share'
    if share.is_dir():
        copy(share, 'toolchain/debugger/share')
    subprocess.run(['pwsh.exe', '-NoProfile', '-File', src / 'scripts/gen_ai_index.ps1', '-Dist', out], check=True)
    verify(out)


def complete_layout(out):
    # The packaged runtime lives under runtime/ rather than the compiler checkout's
    # src/runtime/. Keep manifest discovery from walking into an enclosing user project.
    runtime = out / 'runtime'
    if runtime.is_dir() and not any((runtime / n).exists() for n in ('zan.pkg', 'zan.proj', 'zan.json')):
        version = (out / 'VERSION').read_text(encoding='utf-8-sig').strip()
        (runtime / 'zan.pkg').write_text(f'name = "Zan.Runtime"\nversion = "{version}"\n', encoding='utf8')
    if (out / 'README.txt').exists():
        return
    (out / 'README.txt').write_text(
        'Zan SDK for Windows x64, bundled with ZanAgent\n\n'
        'Build: toolchain\\zanc.exe hello.zan --auto-stdlib --pkg-dir packages -o hello.exe\n'
        'Tools: toolchain (compiler, LSP, DAP, GDB), tools\\zan-mcp.exe\n'
        'Sources: stdlib, packages, templates, examples, runtime, accel, bootstrap\n'
        'Reference: docs, ai, AI_README.md, llms.txt, knowledge\n\n'
        'Put custom packages and templates NEXT TO the sdk directory. Updates replace this directory.\n',
        encoding='utf8')


def check_layout(out):
    required = ['VERSION', 'stdlib', 'packages', 'templates', 'runtime', 'accel', 'examples', 'docs', 'ai',
                'bootstrap/compiler_sources.txt', 'llms.txt', 'knowledge/symbols.json', 'tools/zan-mcp.exe',
                'toolchain/WebView2Loader.dll', 'toolchain/LLVM-C.dll', 'toolchain/mingw/lib/libkernel32.a',
                'toolchain/linux-musl/libc.a', 'toolchain/win-x64/zanrt_io.o']
    required.extend('toolchain/' + tool + '.exe' for tool in TOOLS)
    for name in required:
        if not (out / name).exists():
            raise ValueError(f'SDK missing {name}')
    for directory, pattern in [('templates', '*/*/zan.proj'), ('packages', '*/zan.pkg'), ('stdlib', '**/*.zan')]:
        if not any((out / directory).glob(pattern)):
            raise ValueError(f'Empty SDK directory {directory}')


def verify(out):
    check_layout(out)
    complete_layout(out)
    env = {k: v for k, v in os.environ.items() if not k.upper().startswith(('ZAN', 'PYTHON'))}
    env['PATH'] = os.path.join(os.environ['SystemRoot'], 'System32')
    for exe in ['zanc.exe', 'debugger/bin/gdb.exe']:
        subprocess.run([out / 'toolchain' / exe, '--version'], cwd=out, env=env, check=True, timeout=20, stdout=subprocess.DEVNULL)
    (out / '.zanagent-sdk').write_text('Generated by scripts/stage_sdk.py\n', encoding='utf8')


def rename_dir(path, dest):
    # Windows may briefly retain handles on the binaries after the version checks.
    for attempt in range(21):
        try:
            return path.rename(dest)
        except PermissionError:
            if attempt == 20:
                raise
            time.sleep(.25)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--sdk', type=Path, default=os.getenv('ZAN_HOME') or ROOT.parent / 'zan-lang')
    parser.add_argument('--gdb', default=os.getenv('GDB_PATH'))
    args = parser.parse_args()
    BIN.mkdir(exist_ok=True)
    target = BIN / 'sdk'
    if target.exists() and (target.resolve() != BIN.resolve() / 'sdk' or not (target / '.zanagent-sdk').is_file()):
        parser.error(f'Refusing to replace unmanaged directory {target}')
    with tempfile.TemporaryDirectory(dir=BIN, prefix='.stage-') as tmp:
        stage = Path(tmp) / 'sdk'
        old = BIN / '.sdk-previous'
        if old.exists():
            parser.error(f'Previous backup still present at {old}')
        assemble(args.sdk.resolve(strict=True), stage, args.gdb)
        if target.exists():
            rename_dir(target, old)
        try:
            rename_dir(stage, target)
        except OSError:
            if old.exists():
                rename_dir(old, target)
            raise
        if old.exists() and old.resolve() == BIN.resolve() / '.sdk-previous':
            shutil.rmtree(old)
    (BIN / 'templates').mkdir(exist_ok=True)
    (BIN / 'packages').mkdir(exist_ok=True)
    shutil.copy2(target / 'toolchain/WebView2Loader.dll', BIN / 'WebView2Loader.dll')
    print('Zan', (target / 'VERSION').read_text().strip(), target, len(list((target / 'templates').glob('*/*/zan.proj'))), 'templates')


if __name__ == '__main__':
    main()
