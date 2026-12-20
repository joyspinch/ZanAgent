"""Assemble a self-contained offline Unix/macOS SDK next to ZanAgent (bin/sdk)."""
import argparse
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import sys
import tarfile
import tempfile

ROOT = Path(__file__).resolve().parents[1]
BIN = ROOT / 'bin'
REQUIRED_TOOLS = ('zanc', 'zan-pm', 'zan-lsp', 'zan-dap', 'zanfmt', 'zandoc', 'zan-check')
OPTIONAL_TOOLS = ('zan-mvc', 'zan-gui-aot')
CROSS_SYSROOTS = (
    'macos', 'ios', 'win-x64', 'win-arm64', 'linux-musl', 'linux-arm64',
    'linux-riscv64', 'wasm32', 'android-arm64', 'android-x64',
    'ohos-x64', 'ohos-arm64', 'apk-shell', 'hap-shell',
)
SKIP = {
    'rt_cache', 'node_modules', '.git', '.github', '.zan_agent', '.zanbuild',
    '_scratch', '.build', 'obj', 'logs', '__pycache__', '.ds_store', 'thumbs.db',
}
SUFFIXES = ('.log', '.tmp', '.bak', '.pyc', '.db', '.db-shm', '.db-wal', '.pdb', '.ilk', '.swp', '.verify')


def copy_entry(src: Path, dst: Path, *, skip_build_outputs: bool = False):
    dst.parent.mkdir(parents=True, exist_ok=True)
    if src.is_symlink():
        raise ValueError(f'Linked input not allowed: {src}')
    if src.is_dir():
        def ignore(folder, names):
            reject = set(SKIP)
            if skip_build_outputs:
                reject |= {'bin', 'build', 'dist', 'out', 'uploads', 'node_modules', '.zan-cache', 'test-out'}
            out = []
            for n in names:
                p = Path(folder) / n
                if n.lower() in reject or n.lower().endswith(SUFFIXES) or p.is_symlink():
                    out.append(n)
            return out
        shutil.copytree(src, dst, ignore=ignore, dirs_exist_ok=True)
    else:
        shutil.copy2(src, dst)


def find_packages_dir(src: Path, explicit: Path | None) -> Path | None:
    if explicit and explicit.is_dir():
        return explicit.resolve()
    for cand in (
        src / 'packages',
        ROOT / '.zan-packages',
        ROOT.parent / 'zan-packages-split',
    ):
        if cand.is_dir() and any(cand.glob('*/zan.pkg')):
            return cand.resolve()
    return None


def parse_cmake_cache(build_dir: Path) -> dict[str, str]:
    cache = build_dir / 'CMakeCache.txt'
    out: dict[str, str] = {}
    if not cache.is_file():
        return out
    for line in cache.read_text(encoding='utf-8', errors='replace').splitlines():
        for key in ('LLVM_TOOLS_BINARY_DIR', 'LLVM_DIR', 'CMAKE_C_COMPILER'):
            if line.startswith(key + ':'):
                _, _, val = line.partition('=')
                out[key] = val.strip()
    return out


def infer_brew_prefixes(cmake: dict[str, str]) -> list[Path]:
    prefixes: list[Path] = []
    for raw in (cmake.get('LLVM_DIR', ''), cmake.get('LLVM_TOOLS_BINARY_DIR', ''), cmake.get('CMAKE_C_COMPILER', '')):
        if not raw:
            continue
        try:
            for parent in Path(raw).resolve().parents:
                if (parent / 'Cellar').is_dir() and (parent / 'opt').is_dir():
                    if parent not in prefixes:
                        prefixes.append(parent)
                    break
        except OSError:
            continue
    for std in (Path('/opt/homebrew'), Path('/usr/local'), Path.home() / '.homebrew'):
        if std.is_dir() and std not in prefixes:
            prefixes.append(std)
    return prefixes


def find_llvm_tool(name: str, build_dir: Path, cmake: dict[str, str]) -> Path | None:
    cands: list[Path] = [build_dir / name]
    llvm_bin = cmake.get('LLVM_TOOLS_BINARY_DIR', '')
    llvm_dir = cmake.get('LLVM_DIR', '')
    cc = cmake.get('CMAKE_C_COMPILER', '')
    if llvm_bin:
        cands.append(Path(llvm_bin) / name)
    if llvm_dir:
        cands.append(Path(llvm_dir) / '../bin' / name)
        cands.append(Path(llvm_dir) / '../../../bin' / name)
    if cc:
        cands.append(Path(cc).parent / name)
    for env_key in ('LLVM_ROOT', 'LLVM_PATH'):
        val = os.environ.get(env_key)
        if val:
            cands.append(Path(val) / 'bin' / name)
    for bp in infer_brew_prefixes(cmake):
        for sub in ('bin', 'opt/llvm@20/bin', 'opt/lld@20/bin', 'opt/llvm/bin', 'opt/lld/bin'):
            cands.append(bp / sub / name)
    found = shutil.which(name)
    if found:
        cands.append(Path(found))
    for p in cands:
        try:
            rp = p.resolve()
            if rp.is_file() and os.access(rp, os.X_OK):
                return rp
        except OSError:
            continue
    return None


def find_llvm_lib(build_dir: Path, cmake: dict[str, str]) -> Path | None:
    lib_names = ('libLLVM.dylib',) if sys.platform == 'darwin' else ('libLLVM.so', 'libLLVM-20.so')
    cands: list[Path] = []
    if os.environ.get('ZAN_LLVM_LIB'):
        cands.append(Path(os.environ['ZAN_LLVM_LIB']))
    llvm_dir = cmake.get('LLVM_DIR', '')
    llvm_bin = cmake.get('LLVM_TOOLS_BINARY_DIR', '')
    for lib_name in lib_names:
        if llvm_dir:
            cands.append(Path(llvm_dir) / '../..' / lib_name)
            cands.append(Path(llvm_dir) / '../../../lib' / lib_name)
        if llvm_bin:
            cands.append(Path(llvm_bin) / '../lib' / lib_name)
        for prefix in (
            Path.home() / '.homebrew/opt/llvm/lib',
            Path('/opt/homebrew/opt/llvm@20/lib'),
            Path('/opt/homebrew/opt/llvm/lib'),
            Path('/usr/local/opt/llvm/lib'),
        ):
            cands.append(prefix / lib_name)
    for p in cands:
        try:
            rp = p.resolve()
            if rp.is_file():
                return rp
        except OSError:
            continue
    return None


def extract_archive(archive: Path, dest: Path):
    with tarfile.open(archive, 'r:gz') as tar:
        members = tar.getmembers()
        roots = set()
        for m in members:
            parts = Path(m.name).parts
            if not parts or '..' in parts or Path(m.name).is_absolute():
                raise ValueError(f'Unsafe archive member: {m.name}')
            if m.issym() or m.islnk():
                raise ValueError(f'Linked archive member not supported: {m.name}')
            roots.add(parts[0])
        strip = len(roots) == 1 and next(iter(roots)).startswith('zan-sdk-')
        for m in members:
            parts = Path(m.name).parts
            rel_parts = parts[1:] if strip else parts
            if not rel_parts:
                continue
            target = dest.joinpath(*rel_parts)
            if m.isdir():
                target.mkdir(parents=True, exist_ok=True)
            elif m.isfile():
                target.parent.mkdir(parents=True, exist_ok=True)
                src_fp = tar.extractfile(m)
                if src_fp is None:
                    continue
                with src_fp, target.open('wb') as out_fp:
                    shutil.copyfileobj(src_fp, out_fp)
                target.chmod(m.mode & 0o777)


def assemble_from_dev(src: Path, out: Path, packages_dir: Path | None):
    build = src / 'build'
    if not (build / 'zanc').is_file():
        raise ValueError(f'Missing build/zanc in dev checkout: {src}')

    # 1. Source trees (tracked files only when inside git repo, avoiding scratch/build outputs)
    source_trees = ['examples', 'templates', 'tools', 'src/runtime', 'src/accel']
    if (src / '.git').exists():
        listing = subprocess.check_output(
            ['git', '-C', str(src), 'ls-files', '--cached', '--others', '--exclude-standard', '-z', '--', *source_trees]
        )
        for rel in listing.decode('utf-8').split('\0'):
            if not rel:
                continue
            p = src / rel
            if not p.is_file() or p.is_symlink() or p.suffix.lower() in SUFFIXES:
                continue
            if set(Path(rel).parts) & (SKIP | {'bin', 'build', 'uploads'}):
                continue
            dest_rel = rel.removeprefix('src/')
            copy_entry(p, out / dest_rel)
    else:
        for rel in source_trees:
            if (src / rel).exists():
                copy_entry(src / rel, out / rel.removeprefix('src/'), skip_build_outputs=(rel == 'templates'))

    for name in ('VERSION', 'stdlib'):
        copy_entry(src / name, out / name)
    for notice in src.glob('LICENSE*'):
        if notice.is_file() and not notice.is_symlink():
            copy_entry(notice, out / notice.name)

    # Packages (from src/packages or sibling zan-packages-split), skipping per-package build/ artifacts
    pkgs = find_packages_dir(src, packages_dir)
    if pkgs:
        copy_entry(pkgs, out / 'packages', skip_build_outputs=True)

    # Installer scripts & docs
    for rel in (
        'scripts/zan_installer.py', 'scripts/zan_windows_installer.py',
        'scripts/zan_unix_installer.py', 'scripts/zan_mobile_installer.py',
        'docs/APP_INSTALLER.md',
    ):
        if (src / rel).is_file():
            copy_entry(src / rel, out / rel)

    # Bootstrap compiler sources
    sources = src / 'scripts/compiler_sources.txt'
    if sources.is_file():
        copy_entry(sources, out / 'bootstrap/compiler_sources.txt')
        for line in sources.read_text(encoding='utf-8-sig').splitlines():
            name = line.strip()
            if name and not name.startswith('#'):
                if Path(name).is_absolute() or '..' in Path(name).parts:
                    raise ValueError(f'Invalid compiler source: {name}')
                copy_entry(src / 'src' / (name + '.zan'), out / ('bootstrap/' + name + '.zan'))
        if (out / 'runtime/Core').is_dir():
            copy_entry(out / 'runtime/Core', out / 'bootstrap/runtime/Core')

    # Knowledge & AI docs
    if (out / 'tools/ai_pack').is_dir():
        copy_entry(out / 'tools/ai_pack', out / 'ai')
        for doc in (out / 'ai/docs').glob('*.md'):
            copy_entry(doc, out / (doc.name if doc.name == 'AI_README.md' else 'docs/' + doc.name))
    if (out / 'tools/mcp_server/gallery.json').is_file():
        copy_entry(out / 'tools/mcp_server/gallery.json', out / 'knowledge/gallery.seed.json')
    knowledge = build / 'knowledge'
    if knowledge.is_dir():
        for name in ('symbols.json', 'packages-catalog.json', 'gallery.json', 'examples-catalog.json'):
            if (knowledge / name).is_file():
                copy_entry(knowledge / name, out / ('knowledge/' + name))

    # 2. Compiler & companion CLIs
    (out / 'toolchain').mkdir(parents=True, exist_ok=True)
    if (build / 'zanc2_stage2').is_file():
        zanc_src = build / 'zanc2_stage2'
    elif (build / 'zanc2').is_file():
        zanc_src = build / 'zanc2'
    else:
        zanc_src = build / 'zanc'
    copy_entry(zanc_src, out / 'toolchain/zanc')
    (out / 'toolchain/zanc').chmod(0o755)

    for exe in REQUIRED_TOOLS[1:]:
        p = build / exe
        if not p.is_file():
            raise ValueError(f'Missing required CLI in build/: {p}')
        copy_entry(p, out / 'toolchain' / exe)
        (out / 'toolchain' / exe).chmod(0o755)

    for exe in OPTIONAL_TOOLS:
        p = build / exe
        if p.is_file():
            copy_entry(p, out / 'toolchain' / exe)
            (out / 'toolchain' / exe).chmod(0o755)

    if (build / 'zan-mcp').is_file():
        copy_entry(build / 'zan-mcp', out / 'tools/zan-mcp')
        (out / 'tools/zan-mcp').chmod(0o755)
        copy_entry(build / 'zan-mcp', out / 'toolchain/zan-mcp')
        (out / 'toolchain/zan-mcp').chmod(0o755)

    cmake = parse_cmake_cache(build)
    llvm_ar = find_llvm_tool('llvm-ar', build, cmake)
    if llvm_ar:
        shutil.copy2(llvm_ar, out / 'toolchain/llvm-ar')
        (out / 'toolchain/llvm-ar').chmod(0o755)
    ld_lld = find_llvm_tool('ld.lld', build, cmake)
    if ld_lld:
        shutil.copy2(ld_lld, out / 'toolchain/ld.lld')
        (out / 'toolchain/ld.lld').chmod(0o755)

    llvm_lib = find_llvm_lib(build, cmake)
    if llvm_lib:
        lib_name = 'libLLVM.dylib' if sys.platform == 'darwin' else 'libLLVM.so'
        shutil.copy2(llvm_lib, out / 'toolchain' / lib_name)

    # Relocate macOS dylibs so staged tools don't depend on local Homebrew paths
    manifest_script = src / 'scripts/sdk_stage_manifest.py'
    if sys.platform == 'darwin' and manifest_script.is_file() and llvm_ar:
        reloc_cmd = [
            sys.executable, '-I', '-B', str(manifest_script),
            'relocate-macos', '--sdk', str(out), '--build', str(build), '--archiver', str(llvm_ar),
        ]
        if ld_lld:
            reloc_cmd.extend(['--linker', str(ld_lld)])
        native_dirs: list[Path] = []
        llvm_dir = cmake.get('LLVM_DIR', '')
        if llvm_dir and (Path(llvm_dir) / '../..').is_dir():
            native_dirs.append((Path(llvm_dir) / '../..').resolve())
        if llvm_lib and llvm_lib.parent.is_dir():
            native_dirs.append(llvm_lib.parent.resolve())
        if ld_lld and (ld_lld.parent.parent / 'lib').is_dir():
            native_dirs.append((ld_lld.parent.parent / 'lib').resolve())
        # Infer Homebrew prefix from llvm_lib / llvm_ar (handles custom ~/.homebrew too)
        brew_prefixes: list[Path] = [Path('/opt/homebrew'), Path('/usr/local'), Path.home() / '.homebrew']
        for anchor in (llvm_lib, llvm_ar, ld_lld):
            if not anchor:
                continue
            for parent in anchor.resolve().parents:
                if (parent / 'Cellar').is_dir() and (parent / 'opt').is_dir():
                    brew_prefixes.insert(0, parent)
                    break
        for prefix in brew_prefixes:
            for formula in ('lld', 'lld@20', 'zstd', 'z3', 'xz', 'zlib'):
                cand = prefix / 'opt' / formula / 'lib'
                if cand.is_dir():
                    native_dirs.append(cand.resolve())
        seen_dirs: set[Path] = set()
        for d in native_dirs:
            if d not in seen_dirs:
                seen_dirs.add(d)
                reloc_cmd.extend(['--native-dir', str(d)])
        subprocess.run(reloc_cmd, check=True)

    # 3. Cross-compilation sysroots & precompiled runtime bundles
    for sysroot in CROSS_SYSROOTS:
        cand = build / sysroot
        if not cand.is_dir():
            cand = src / 'toolchain' / sysroot
        if cand.is_dir():
            copy_entry(cand, out / 'toolchain' / sysroot)

    rt_bundles = build / 'pure-zan-rt'
    if rt_bundles.is_dir():
        zanc_mtime = zanc_src.stat().st_mtime
        rt_manifests = list(rt_bundles.glob('*/zan-runtime.sha256'))
        if rt_manifests and all(m.stat().st_mtime >= zanc_mtime for m in rt_manifests):
            copy_entry(rt_bundles, out / 'toolchain/runtime-bundles')
        else:
            print('Note: skipping stale dev build/pure-zan-rt (older than zanc); zanc will build runtime from bundled runtime/ sources.', file=sys.stderr)


def complete_layout(out: Path):
    runtime = out / 'runtime'
    if runtime.is_dir() and not any((runtime / n).exists() for n in ('zan.pkg', 'zan.proj', 'zan.json')):
        version = (out / 'VERSION').read_text(encoding='utf-8-sig').strip()
        (runtime / 'zan.pkg').write_text(f'name = "Zan.Runtime"\nversion = "{version}"\n', encoding='utf-8')
    if not (out / 'README.txt').exists():
        plat = 'macOS' if sys.platform == 'darwin' else 'Linux'
        (out / 'README.txt').write_text(
            f'Zan SDK for {plat}, bundled with ZanAgent\n\n'
            'Build: toolchain/zanc hello.zan --auto-stdlib --pkg-dir packages -o hello\n'
            'Tools: toolchain (compiler, LSP, DAP, PM, formatter, doc, check)\n'
            'Sources: stdlib, packages, templates, examples, runtime, accel\n\n'
            'Put custom packages and templates NEXT TO the sdk directory. Updates replace this directory.\n',
            encoding='utf-8',
        )


def check_and_verify(out: Path):
    for rel in ('VERSION', 'stdlib', 'templates', 'runtime', 'toolchain/zanc'):
        if not (out / rel).exists():
            raise ValueError(f'Staged Unix SDK missing required entry: {rel}')
    for directory, pattern in [('templates', '*/*/zan.proj'), ('stdlib', '**/*.zan')]:
        if not any((out / directory).glob(pattern)):
            raise ValueError(f'Empty SDK directory: {directory}')
    if not (out / 'packages').is_dir() or not any((out / 'packages').glob('*/zan.pkg')):
        raise ValueError('Staged Unix SDK missing packages/*/zan.pkg (pass --packages or stage a full SDK)')
    complete_layout(out)

    # Ensure executables are executable
    for exe_name in (*REQUIRED_TOOLS, *OPTIONAL_TOOLS, 'llvm-ar', 'ld.lld', 'zan-mcp'):
        p = out / 'toolchain' / exe_name
        if p.is_file():
            p.chmod(p.stat().st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)
    mcp_tool = out / 'tools/zan-mcp'
    if mcp_tool.is_file():
        mcp_tool.chmod(mcp_tool.stat().st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)

    # Verify compiler runs in a clean isolated environment (no host ZAN_* leakage)
    env = {k: v for k, v in os.environ.items() if not k.upper().startswith(('ZAN', 'PYTHON'))}
    env['PATH'] = '/usr/bin:/bin'
    for lib_name in ('libLLVM.dylib', 'libLLVM.so'):
        lib_path = out / 'toolchain' / lib_name
        if lib_path.is_file():
            env['ZAN_LLVM_LIB'] = str(lib_path)
            break
    subprocess.run(
        [str(out / 'toolchain/zanc'), '--version'],
        cwd=out, env=env, check=True, timeout=20, stdout=subprocess.DEVNULL,
    )
    (out / '.zanagent-sdk').write_text('Generated by scripts/stage_sdk_unix.py\n', encoding='utf-8')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--sdk', type=Path, default=Path(os.getenv('ZAN_HOME') or ROOT.parent / 'zan-lang'))
    parser.add_argument('--packages', type=Path, default=None)
    args = parser.parse_args()

    src = args.sdk.resolve(strict=True)
    BIN.mkdir(exist_ok=True)
    target = BIN / 'sdk'
    if target.exists() and (target.resolve() != BIN.resolve() / 'sdk' or not (target / '.zanagent-sdk').is_file()):
        parser.error(f'Refusing to replace unmanaged directory {target}')

    with tempfile.TemporaryDirectory(dir=BIN, prefix='.stage-') as tmp:
        stage = Path(tmp) / 'sdk'
        stage.mkdir()
        old = BIN / '.sdk-previous'
        if old.exists():
            parser.error(f'Previous backup still present at {old}')

        if src.is_file() and src.name.endswith(('.tar.gz', '.tgz')):
            extract_archive(src, stage)
            if not any((stage / 'packages').glob('*/zan.pkg')):
                pkgs = find_packages_dir(src.parent, args.packages)
                if pkgs:
                    copy_entry(pkgs, stage / 'packages')
        elif src.is_dir() and (src / 'toolchain/zanc').is_file():
            if src in stage.parents or src == target:
                raise ValueError(f'SDK source overlaps staging target: {src}')
            copy_entry(src, stage)
            if not any((stage / 'packages').glob('*/zan.pkg')):
                pkgs = find_packages_dir(src, args.packages)
                if pkgs:
                    copy_entry(pkgs, stage / 'packages')
        elif src.is_dir() and (src / 'build/zanc').is_file():
            assemble_from_dev(src, stage, args.packages)
        else:
            raise ValueError(
                f'Expected a zan-sdk-*.tar.gz archive, unpacked SDK (toolchain/zanc), or dev checkout (build/zanc): {src}'
            )

        check_and_verify(stage)

        if target.exists():
            target.rename(old)
        try:
            stage.rename(target)
        except OSError:
            if old.exists():
                old.rename(target)
            raise
        if old.exists() and old.resolve() == BIN.resolve() / '.sdk-previous':
            shutil.rmtree(old)

    (BIN / 'templates').mkdir(exist_ok=True)
    (BIN / 'packages').mkdir(exist_ok=True)
    ver = (target / 'VERSION').read_text(encoding='utf-8-sig').strip()
    tpl_count = len(list((target / 'templates').glob('*/*/zan.proj')))
    pkg_count = len(list((target / 'packages').glob('*/zan.pkg')))
    print(f'Staged Unix Zan SDK {ver} -> {target} ({tpl_count} templates, {pkg_count} packages)')


if __name__ == '__main__':
    main()
