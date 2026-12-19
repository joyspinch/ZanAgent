#!/bin/bash
# Cross-platform offline release packaging (Windows / macOS / Linux).
# Do not include local templates or user settings.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

rebuild=1
format=tar.gz
for arg in "$@"; do
    case "$arg" in
        --no-build) rebuild=0 ;;
        --zip) format=zip ;;
        --tar.gz) format=tar.gz ;;
        --app) format=app ;;
        --dmg) format=dmg ;;
        *) echo 'Usage: bash scripts/publish_package.sh [--no-build] [--tar.gz|--zip|--app|--dmg]' >&2; exit 2 ;;
    esac
done

case "$(uname -s)" in
    MINGW*|MSYS*|CYGWIN*)
        if [[ "$format" != "tar.gz" && "$format" != "zip" ]]; then
            echo "Error: --$format is only supported on macOS" >&2
            exit 2
        fi
        if [[ ! -f bin/sdk/toolchain/zanc.exe || -n ${SDK_SOURCE:-} ]]; then
            python -B scripts/stage_sdk.py --sdk "${SDK_SOURCE:-${ZAN_HOME:-../zan-lang}}"
        fi
        export ZAN_HOME="$PWD/bin/sdk"
        export ZANC="$ZAN_HOME/toolchain/zanc.exe"
        if (( rebuild )); then bash scripts/build.sh --publish; fi
        python -B scripts/package_windows.py --format "$format" --out "${PACKAGE_DIR:-dist}"
        ;;
    *)
        if (( rebuild )); then bash scripts/build.sh --publish; fi
        for py in python3 python; do
            if command -v "$py" >/dev/null && "$py" -B -c 'import sys; sys.exit(sys.version_info < (3, 11))' 2>/dev/null; then
                exec "$py" -B scripts/package_unix.py --format "$format" --out "${PACKAGE_DIR:-dist}"
            fi
        done
        echo "Error: Python 3.11+ required." >&2
        exit 1
        ;;
esac
