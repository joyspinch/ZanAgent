#!/bin/bash
# Windows x64 offline package. Do not include local templates or user settings.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
rebuild=1
format=tar.gz
for arg in "$@"; do
    case "$arg" in
        --no-build) rebuild=0 ;;
        --zip) format=zip ;;
        *) echo 'Usage: bash scripts/publish_package.sh [--no-build] [--zip]' >&2; exit 2 ;;
    esac
done
if [[ ! -f bin/sdk/toolchain/zanc.exe || -n ${SDK_SOURCE:-} ]]; then
    python -B scripts/stage_sdk.py --sdk "${SDK_SOURCE:-${ZAN_HOME:-../zan-lang}}"
fi
export ZAN_HOME="$PWD/bin/sdk"
export ZANC="$ZAN_HOME/toolchain/zanc.exe"
if (( rebuild )); then bash scripts/build.sh --publish; fi
python -B scripts/package_windows.py --format "$format" --out "${PACKAGE_DIR:-dist}"
