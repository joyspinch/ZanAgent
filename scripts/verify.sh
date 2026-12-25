#!/bin/bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

SKIP_BUILD=0
RUN_FULL=0
for arg in "$@"; do
    case "$arg" in
        --skip-build) SKIP_BUILD=1 ;;
        --full) RUN_FULL=1 ;;
    esac
done

if [ "$SKIP_BUILD" -eq 0 ]; then
    echo "==> [1/6] Build ZanAgent & check version"
    BUILD_LOG="$(mktemp)"
    trap 'rm -f "$BUILD_LOG"' EXIT
    bash scripts/build.sh 2>&1 | tee "$BUILD_LOG"
    ./bin/ZanAgent --version

    echo "==> [2/6] Check compiler warning gate (zero S0203/W2210/W2216, 0 repo warnings)"
    REPO_SRC_PAT="ZanAgent/(bin/\.zan-build-[^/]+/)?src/"
    if grep -Eq "${REPO_SRC_PAT}.*warning: \[S0203\]" "$BUILD_LOG"; then
        echo "FAIL: S0203 null-safety warning detected in ZanAgent!" >&2
        grep -E "${REPO_SRC_PAT}.*warning: \[S0203\]" "$BUILD_LOG" >&2
        exit 1
    fi
    if grep -Eq "${REPO_SRC_PAT}.*warning: \[W2210\]" "$BUILD_LOG"; then
        echo "FAIL: W2210 Sendable thread-capture warning detected in ZanAgent!" >&2
        grep -E "${REPO_SRC_PAT}.*warning: \[W2210\]" "$BUILD_LOG" >&2
        exit 1
    fi
    if grep -Eq "${REPO_SRC_PAT}.*warning: \[W2216\]" "$BUILD_LOG"; then
        echo "FAIL: W2216 unguarded exception warning detected!" >&2
        grep -E "${REPO_SRC_PAT}.*warning: \[W2216\]" "$BUILD_LOG" >&2
        exit 1
    fi
    REPO_WARN_COUNT="$(grep -Ec "${REPO_SRC_PAT}.*warning: \[" "$BUILD_LOG" || true)"
    if [ "${REPO_WARN_COUNT:-0}" -gt 0 ]; then
        echo "FAIL: ZanAgent compiler warning count regressed ($REPO_WARN_COUNT > 0)" >&2
        grep -E "${REPO_SRC_PAT}.*warning: \[" "$BUILD_LOG" >&2
        exit 1
    fi
    echo "PASS: ZanAgent repo warnings = 0 (0 S0203, 0 W2210, 0 W2216)"

    echo "==> [2b/6] Check zanc --strict-ai gate on src/ (zero violations)"
    VERIFY_ZANC="${ZANC:-}"
    if [ -z "$VERIFY_ZANC" ]; then
        for cand in \
            "${ROOT_DIR}/bin/sdk/toolchain/zanc" \
            "${ZAN_HOME:-}/toolchain/zanc" \
            "${ZAN_HOME:-}/build/zanc" \
            "${ZAN_HOME:-}/bin/zanc" \
            "${ROOT_DIR}/../zan-lang/build/zanc" \
            "${ROOT_DIR}/../zan-lang/bin/zanc"; do
            if [ -n "$cand" ] && [ -x "$cand" ]; then
                VERIFY_ZANC="$cand"
                break
            fi
        done
    fi
    if [ -z "$VERIFY_ZANC" ]; then
        VERIFY_ZANC="$(command -v zanc || true)"
    fi
    if [ -n "$VERIFY_ZANC" ]; then
        VERIFY_SDK_ROOT="$(cd "$(dirname "$VERIFY_ZANC")/.." && pwd)"
        if [ -d "$VERIFY_SDK_ROOT/stdlib" ]; then
            export ZAN_STDLIB_DIR="${ZAN_STDLIB_DIR:-$VERIFY_SDK_ROOT/stdlib}"
        fi
        VERIFY_PKG_DIR="${ZAN_PACKAGES_PATH:-}"
        if [ -z "$VERIFY_PKG_DIR" ]; then
            if [ -d "$VERIFY_SDK_ROOT/packages" ]; then
                VERIFY_PKG_DIR="$VERIFY_SDK_ROOT/packages"
            elif [ -d "$ROOT_DIR/.zan-packages" ]; then
                VERIFY_PKG_DIR="$ROOT_DIR/.zan-packages"
            elif [ -d "$ROOT_DIR/../zan-packages-split" ]; then
                VERIFY_PKG_DIR="$ROOT_DIR/../zan-packages-split"
            fi
        fi
        STRICT_AI_ARGS=(--check-only --strict-ai --auto-stdlib)
        if [ -n "$VERIFY_PKG_DIR" ]; then
            STRICT_AI_ARGS+=(--pkg-dir "$VERIFY_PKG_DIR")
        fi
        STRICT_AI_LOG="$(mktemp)"
        # shellcheck disable=SC2046
        "$VERIFY_ZANC" "${STRICT_AI_ARGS[@]}" $(find src -name '*.zan' | sort) >"$STRICT_AI_LOG" 2>&1 || true
        if grep -E "^src/.*(error|warning): \[" "$STRICT_AI_LOG"; then
            echo "FAIL: zanc --strict-ai violations detected in src/!" >&2
            rm -f "$STRICT_AI_LOG"
            exit 1
        fi
        rm -f "$STRICT_AI_LOG"
        echo "PASS: zanc --strict-ai src/ violations = 0"
    else
        echo "SKIP: zanc not found for --strict-ai gate"
    fi
else
    echo "==> [1-2/6] Skipping build (--skip-build); verifying existing binary"
    ./bin/ZanAgent --version
fi

echo "==> [3/6] Run Cross-Repo Orchestrator (CLI/Git/MCP/DAG/Wave) E2E test"
python3 tests/orch.cli-git-mcp.py

echo "==> [4/6] Run Headless HTTP RPC, Parallel Wave & Dev Capabilities E2E tests"
python3 tests/orch.http-rpc.py
python3 tests/dev.capabilities.py

echo "==> [5/6] Run Frontend JSC Runtime Smoke Check (if jsc available)"
JSC_BIN="/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc"
if [ -x "$JSC_BIN" ]; then
    "$JSC_BIN" -e '
        var window = globalThis;
        var document = { createElement: function() { return {}; }, getElementById: function() { return null; }, querySelector: function() { return null; }, querySelectorAll: function() { return []; }, addEventListener: function() {} };
        load("web/zan-builtins.js");
        load("web/zan-relations.js");
        load("web/zan-intellisense-catalog.js");
        load("web/zan-intellisense-docs.js");
        load("web/zan-intellisense-providers.js");
        load("web/zan-intellisense.js");
        load("web/app-orchestrator-view.js");
        load("web/app-orchestrator-mcp.js");
        load("web/app-orchestrator.js");
        if (typeof window.ZanIntelliSense === "undefined" && typeof ZanIntelliSense === "undefined") throw new Error("ZanIntelliSense missing");
        if (typeof window.ZanOrchestrator === "undefined" || typeof window.ZanOrchestrator.renderStatus !== "function" || typeof window.ZanOrchestrator.handleOrchEvent !== "function") throw new Error("ZanOrchestrator missing");
        window.ZanOrchestrator.renderStatus({ ok: true, repoCount: 1, dirtyGitRepos: 0, totalTasks: 1, readyTasks: 1, repos: [], mcpServers: [], plan: { totalNodes: 0, completedNodes: 0, readyCount: 0, waves: [], nodes: [] } });
        window.ZanOrchestrator.handleOrchEvent({ type: "node_start", wave: 1, id: "n1", repoId: "r1", title: "Build" });
        window.ZanOrchestrator.handleOrchEvent({ type: "node_done", wave: 1, id: "n1", repoId: "r1", ok: true, state: "COMPLETED", exitCode: 0, durationMs: 12 });
        window.ZanOrchestrator.handleOrchEvent({ type: "wave_done", wave: 1, succeeded: 1, failed: 0, concurrency: 2 });
        print("PASS: JSC frontend module load check passed");
    '
    UI_OUT="$("$JSC_BIN" tests/orch.web-ui.js 2>&1)"
    echo "$UI_OUT"
    if echo "$UI_OUT" | grep -q "FAIL:" || ! echo "$UI_OUT" | grep -q "PASS: orch.web-ui.js behavior assertions passed"; then
        echo "ERROR: Frontend JSC behavior assertions failed!" >&2
        exit 1
    fi
else
    echo "SKIP: jsc not present on this platform"
fi

echo "==> [6/6] Run Node.js Frontend Unit & Regression Test Suite (if node available)"
NODE_BIN="$(command -v node || true)"
if [ -z "$NODE_BIN" ]; then
    for cand in \
        "/opt/homebrew/bin/node" \
        "/usr/local/bin/node" \
        "$HOME/.local"/node-*/bin/node \
        "/Users/${USER:-qq}/.local"/node-*/bin/node; do
        if [ -x "$cand" ]; then
            NODE_BIN="$cand"
            break
        fi
    done
fi
if [ -n "$NODE_BIN" ]; then
    "$NODE_BIN" --test tests/editor.test.cjs tests/editor.*.test.cjs tests/editor.chinese-pinyin.cjs tests/workbench.ux.test.cjs
else
    echo "SKIP: node not found in PATH or ~/.local/node-*"
fi

if [ "$RUN_FULL" -eq 1 ]; then
    echo "==> [7/10] Run Native Zan Integration Suite (--full: tests/verify_phase_all.zan)"
    FULL_ZANC="${VERIFY_ZANC:-${ROOT_DIR}/../zan-lang/build/zanc}"
    if [ -x "$FULL_ZANC" ]; then
        FULL_STDLIB="${ZAN_STDLIB_DIR:-${ROOT_DIR}/../zan-lang/stdlib}"
        FULL_PKGS="${ZAN_PACKAGES_PATH:-${ROOT_DIR}/../zan-packages-split}"
        if [ "$(uname -s)" = "Darwin" ] && [ -z "${ZAN_LLVM_LIB:-}" ] && [ -f "$(dirname "$FULL_ZANC")/CMakeCache.txt" ]; then
            FULL_LLVM="$(sed -n 's/^LLVM_DIR:[^=]*=\(.*\)\/cmake\/llvm$/\1/p' "$(dirname "$FULL_ZANC")/CMakeCache.txt" | head -n 1)"
            if [ -n "$FULL_LLVM" ] && [ -f "${FULL_LLVM}/libLLVM.dylib" ]; then
                export ZAN_LLVM_LIB="${FULL_LLVM}/libLLVM.dylib"
                export DYLD_FALLBACK_LIBRARY_PATH="${DYLD_FALLBACK_LIBRARY_PATH:-$FULL_LLVM}"
            fi
        fi
        PHASE_TMP_BASE="/tmp"
        [ -d "/private/tmp" ] && PHASE_TMP_BASE="/private/tmp"
        PHASE_DIR="$(mktemp -d "${PHASE_TMP_BASE}/zan-phase-check-XXXXXX")"
        cp "$ROOT_DIR/src/web_assets.bin" "$PHASE_DIR/"
        mkdir -p "$PHASE_DIR/bin" "$PHASE_DIR/src"
        cp "$ROOT_DIR/src/App.zan" "$PHASE_DIR/src/"
        # shellcheck disable=SC2046
        ZAN_STDLIB_DIR="$FULL_STDLIB" "$FULL_ZANC" "$ROOT_DIR/tests/verify_phase_all.zan" $(find "$ROOT_DIR/src" -name '*.zan' ! -path "$ROOT_DIR/src/App.zan" | sort) --auto-stdlib --pkg-dir "$FULL_PKGS" -o "$PHASE_DIR/bin/phase_bin"
        PHASE_RC=0
        PHASE_OUT="$(cd "$PHASE_DIR" && env -u LLM_API_KEY -u LLM_BASE_URL HOME="$PHASE_DIR" TMPDIR="$PHASE_DIR" ZAN_HOME="${ROOT_DIR}/../zan-lang" ZAN_STDLIB_DIR="$FULL_STDLIB" ZAN_PACKAGES_PATH="$FULL_PKGS" ./bin/phase_bin 2>&1)" || PHASE_RC=$?
        rm -rf "$PHASE_DIR"
        echo "$PHASE_OUT" | tail -n 20
        if [ "$PHASE_RC" -ne 0 ] || ! echo "$PHASE_OUT" | grep -q "0 项失败"; then
            echo "FAIL: tests/verify_phase_all.zan failed (exit=$PHASE_RC)" >&2
            echo "$PHASE_OUT" | grep "\[FAIL\]" >&2 || true
            exit 1
        fi

        echo "==> [8/10] Run Native RPC Stdio Transport Suite (--full: tests/editor.rpc-transport.py)"
        python3 -B "$ROOT_DIR/tests/editor.rpc-transport.py"

        echo "==> [9/10] Run Atomic Build Transaction Safety Suite (--full: tests/build.safety.py)"
        python3 -B "$ROOT_DIR/tests/build.safety.py"

        echo "==> [10/10] Run Native SDK Ownership Suite (--full: tests/verify_sdk_ownership.zan)"
        OWN_BIN="$(mktemp "${PHASE_TMP_BASE}/zan-sdk-own-XXXXXX")"
        ZAN_STDLIB_DIR="$FULL_STDLIB" "$FULL_ZANC" "$ROOT_DIR/tests/verify_sdk_ownership.zan" --auto-stdlib --pkg-dir "$FULL_PKGS" -o "$OWN_BIN"
        OWN_RC=0
        "$OWN_BIN" || OWN_RC=$?
        rm -f "$OWN_BIN"
        if [ "$OWN_RC" -ne 0 ]; then
            echo "FAIL: tests/verify_sdk_ownership.zan failed (exit=$OWN_RC)" >&2
            exit 1
        fi
    else
        echo "SKIP: zanc not found for --full native integration suite"
    fi
fi

echo "==> ALL LOCAL VERIFICATION GATES PASSED!"
