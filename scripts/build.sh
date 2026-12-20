#!/bin/bash
set -e

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

EXE_EXT=""
case "$(uname -s)" in
    MINGW*|MSYS*|CYGWIN*) EXE_EXT=".exe" ;;
esac

if [ -z "$ZANC" ]; then
    for cand in \
        "${ROOT_DIR}/bin/sdk/toolchain/zanc${EXE_EXT}" \
        "${ZAN_HOME}/toolchain/zanc${EXE_EXT}" \
        "${ZAN_HOME}/build/zanc${EXE_EXT}" \
        "${ZAN_HOME}/bin/zanc${EXE_EXT}" \
        "${ROOT_DIR}/../zan-lang/build/zanc${EXE_EXT}" \
        "${ROOT_DIR}/../zan-lang/bin/zanc${EXE_EXT}"; do
        if [ -n "$cand" ] && [ -x "$cand" ]; then
            ZANC="$cand"
            break
        fi
    done
fi
if [ -z "$ZANC" ]; then
    ZANC="$(command -v zanc || true)"
fi
if [[ -n "$ZANC" && "$ZANC" != */* && ! -f "$ZANC" ]]; then
    ZANC="$(command -v "$ZANC" || true)"
fi
SDK_ROOT=""
if [[ -n "$ZANC" && -d "$(dirname "$ZANC")" ]]; then
    SDK_ROOT="$(cd "$(dirname "$ZANC")/.." && pwd)"
fi
if [ "$(uname -s)" = "Darwin" ] && [ -z "${ZAN_LLVM_LIB:-}" ]; then
    cmake_llvm=""
    if [[ -n "$ZANC" && -f "$(dirname "$ZANC")/CMakeCache.txt" ]]; then
        cmake_llvm="$(sed -n 's/^LLVM_DIR:[^=]*=\(.*\)\/cmake\/llvm$/\1/p' "$(dirname "$ZANC")/CMakeCache.txt" | head -n 1)"
    fi
    for llvm_lib in \
        "$(dirname "${ZANC:-/nonexistent}")" \
        "$cmake_llvm" \
        "${HOME}/.homebrew/opt/llvm/lib" \
        "/opt/homebrew/opt/llvm/lib" \
        "/usr/local/opt/llvm/lib"; do
        if [ -n "$llvm_lib" ] && [ -f "${llvm_lib}/libLLVM.dylib" ]; then
            export ZAN_LLVM_LIB="${llvm_lib}/libLLVM.dylib"
            if [ -z "${DYLD_FALLBACK_LIBRARY_PATH:-}" ]; then
                export DYLD_FALLBACK_LIBRARY_PATH="${llvm_lib}"
            fi
            break
        fi
    done
fi
if [[ -n "$SDK_ROOT" && -d "$SDK_ROOT/stdlib" ]]; then
    export ZAN_HOME="$SDK_ROOT" ZAN_STDLIB_DIR="$SDK_ROOT/stdlib" ZAN_TOOLCHAIN_DIR="$SDK_ROOT/toolchain"
    if [ "$EXE_EXT" = ".exe" ]; then
        export ZAN_HOME="$(cygpath -m "$ZAN_HOME")" ZAN_STDLIB_DIR="$(cygpath -m "$ZAN_STDLIB_DIR")" ZAN_TOOLCHAIN_DIR="$(cygpath -m "$ZAN_TOOLCHAIN_DIR")"
    fi
fi
pkg_dir=""
if [[ -n "$ZAN_PACKAGES_PATH" && -d "$ZAN_PACKAGES_PATH" ]]; then
    pkg_dir="$ZAN_PACKAGES_PATH"
elif [[ -n "$SDK_ROOT" && -d "$SDK_ROOT/packages" ]]; then
    pkg_dir="$SDK_ROOT/packages"
elif [ -d "$ROOT_DIR/.zan-packages" ]; then
    pkg_dir="$ROOT_DIR/.zan-packages"
elif [ -d "$ROOT_DIR/../zan-packages-split" ]; then
    pkg_dir="$ROOT_DIR/../zan-packages-split"
fi

dest=bin
build_flags=()
case "${1:-}" in
    --publish)
        dest=bin/publish
        build_flags+=(--publish -O2 --define PUBLISH)
        # SDK 0.2.22 miscompiles nullable reference strings (Length reports 0).
        # Preserve the existing reference semantics until the SDK regression test passes.
        if [[ -n "$SDK_ROOT" && -f "$SDK_ROOT/VERSION" && "$(tr -d '\r\n' < "$SDK_ROOT/VERSION")" == 0.2.22 ]]; then
            echo "SDK 0.2.22: publishing with --no-strict-null (nullable string compatibility)"
            build_flags+=(--no-strict-null)
        fi
        if [ "$EXE_EXT" = ".exe" ]; then build_flags+=(--subsystem windows); fi
        ;;
    "") ;;
    *) echo "Usage: bash scripts/build.sh [--publish]" >&2; exit 2 ;;
esac
# Pass paths as separate arguments so Git Bash converts them for native Python.
# The driver owns the lock through recovery, compilation and installation.
for py in python3 python; do
    if command -v "$py" >/dev/null && "$py" -B -c \
        'import sys; sys.exit(sys.version_info < (3, 11) or (sys.argv[1] == ".exe" and sys.platform != "win32"))' "$EXE_EXT" 2>/dev/null; then
        exec "$py" -B scripts/build_transaction.py "$ZANC" "$pkg_dir" "$dest" "${build_flags[@]}"
    fi
done
echo "Error: Python 3.11+ required (python3 or python, standard library only)." >&2
exit 1
