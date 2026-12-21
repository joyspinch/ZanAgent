#!/bin/bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

SKIP_BUILD=0
if [ "${1:-}" = "--skip-build" ]; then
    SKIP_BUILD=1
fi

if [ "$SKIP_BUILD" -eq 0 ]; then
    echo "==> [1/5] Build ZanAgent & check version"
    BUILD_LOG="$(mktemp)"
    trap 'rm -f "$BUILD_LOG"' EXIT
    bash scripts/build.sh 2>&1 | tee "$BUILD_LOG"
    ./bin/ZanAgent --version

    echo "==> [2/5] Check compiler warning gate (zero S0203/W2210/W2216, 0 repo warnings)"
    if grep -q "ZanAgent/src/.*warning: \[S0203\]" "$BUILD_LOG"; then
        echo "FAIL: S0203 null-safety warning detected in ZanAgent!" >&2
        grep "ZanAgent/src/.*warning: \[S0203\]" "$BUILD_LOG" >&2
        exit 1
    fi
    if grep -q "ZanAgent/src/.*warning: \[W2210\]" "$BUILD_LOG"; then
        echo "FAIL: W2210 Sendable thread-capture warning detected in ZanAgent!" >&2
        grep "ZanAgent/src/.*warning: \[W2210\]" "$BUILD_LOG" >&2
        exit 1
    fi
    if grep -q "ZanAgent/src/.*warning: \[W2216\]" "$BUILD_LOG"; then
        echo "FAIL: W2216 unguarded exception warning detected!" >&2
        grep "ZanAgent/src/.*warning: \[W2216\]" "$BUILD_LOG" >&2
        exit 1
    fi
    REPO_WARN_COUNT="$(grep -c "ZanAgent/src/.*warning: \[" "$BUILD_LOG" || true)"
    if [ "${REPO_WARN_COUNT:-0}" -gt 0 ]; then
        echo "FAIL: ZanAgent compiler warning count regressed ($REPO_WARN_COUNT > 0)" >&2
        grep "ZanAgent/src/.*warning: \[" "$BUILD_LOG" >&2
        exit 1
    fi
    echo "PASS: ZanAgent repo warnings = 0 (0 S0203, 0 W2210, 0 W2216)"
else
    echo "==> [1-2/5] Skipping build (--skip-build); verifying existing binary"
    ./bin/ZanAgent --version
fi

echo "==> [3/5] Run Cross-Repo Orchestrator (CLI/Git/MCP/DAG/Wave) E2E test"
python3 tests/orch.cli-git-mcp.py

echo "==> [4/5] Run Headless HTTP RPC & Parallel Wave E2E test"
python3 tests/orch.http-rpc.py

echo "==> [5/5] Run Frontend JSC Runtime Smoke Check (if jsc available)"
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

echo "==> ALL LOCAL VERIFICATION GATES PASSED!"
