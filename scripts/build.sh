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
if [ -z "$ZANC" ]; then
    echo "Error: zanc compiler not found. Set ZANC or ZAN_HOME." >&2
    exit 1
fi

ZANC_DIR="$(cd "$(dirname "$ZANC")" && pwd)"
SDK_ROOT="$(cd "$ZANC_DIR/.." && pwd)"
if [ -d "$SDK_ROOT/stdlib" ]; then
    export ZAN_HOME="$SDK_ROOT" ZAN_STDLIB_DIR="$SDK_ROOT/stdlib" ZAN_TOOLCHAIN_DIR="$SDK_ROOT/toolchain"
    if [ "$EXE_EXT" = ".exe" ]; then
        export ZAN_HOME="$(cygpath -m "$ZAN_HOME")" ZAN_STDLIB_DIR="$(cygpath -m "$ZAN_STDLIB_DIR")" ZAN_TOOLCHAIN_DIR="$(cygpath -m "$ZAN_TOOLCHAIN_DIR")"
    fi
fi
PKG_ARGS=()
if [ -d "$SDK_ROOT/packages" ]; then
    PKG_ARGS+=(--pkg-dir "$SDK_ROOT/packages")
elif [ -d "$ROOT_DIR/.zan-packages" ]; then
    PKG_ARGS+=(--pkg-dir "$ROOT_DIR/.zan-packages")
fi

dest=bin
stamp=""
build_flags=()
case "${1:-}" in
    --publish)
        dest=bin/publish
        build_flags+=(--publish -O2 --define PUBLISH)
        # SDK 0.2.22 miscompiles nullable reference strings (Length reports 0).
        # Preserve the existing reference semantics until the SDK regression test passes.
        if [[ -f "$SDK_ROOT/VERSION" && "$(tr -d '\r\n' < "$SDK_ROOT/VERSION")" == 0.2.22 ]]; then
            echo "SDK 0.2.22: publishing with --no-strict-null (nullable string compatibility)"
            build_flags+=(--no-strict-null)
        fi
        if [ "$EXE_EXT" = ".exe" ]; then build_flags+=(--subsystem windows); fi
        ;;
    "") ;;
    *) echo "Usage: bash scripts/build.sh [--publish]" >&2; exit 2 ;;
esac
mkdir -p "$dest"
if [[ "$dest" == bin/publish && "$EXE_EXT" == .exe ]]; then
    stamp="$(python -B scripts/package_windows.py --inputs "$ZANC")"
fi

echo "==> 1. 打包前端静态资源 (zanc: $ZANC)..."
PACK_DIR="$(mktemp -d)"
trap 'rm -f "$PACK_DIR/PackWeb${EXE_EXT}"; rmdir "$PACK_DIR" 2>/dev/null || true' EXIT
"$ZANC" tools/PackWeb.zan --auto-stdlib "${PKG_ARGS[@]}" -o "$PACK_DIR/PackWeb${EXE_EXT}"
"$PACK_DIR/PackWeb${EXE_EXT}" web src/WebAssets.zan

echo "==> 2. 编译 ZanAgent 原生应用..."
ICON_ARGS=()
if [ "$EXE_EXT" = ".exe" ]; then
    ICON_ARGS+=(--icon assets/app.ico)
fi
"$ZANC" src "${ICON_ARGS[@]}" "${build_flags[@]}" --auto-stdlib "${PKG_ARGS[@]}" --embed "src/web_assets.bin=web_assets.bin" -o "$dest/ZanAgent${EXE_EXT}"
cp -f src/web_assets.bin "$dest/web_assets.bin"
if [ "$EXE_EXT" = ".exe" ] && [ -f "$ZANC_DIR/WebView2Loader.dll" ]; then
    cp -f "$ZANC_DIR/WebView2Loader.dll" "$dest/WebView2Loader.dll"
fi
if [[ -n "$stamp" ]]; then
    python -B scripts/package_windows.py --record "$ZANC" "$stamp"
fi

echo "==> 构建完成: $dest/ZanAgent${EXE_EXT}"
