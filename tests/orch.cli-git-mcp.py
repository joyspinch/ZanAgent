"""End-to-end verification for T-28 Cross-Repository Orchestrator (CLI / Git / MCP / Multi-Repo DAG)."""
import json
import os
import stat
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BIN = ROOT / "bin" / ("ZanAgent.exe" if os.name == "nt" else "ZanAgent")


def run_orch(*args, expect_ok=True):
    proc = subprocess.run(
        [str(BIN), "orch", *args],
        cwd=ROOT,
        text=True,
        capture_output=True,
        timeout=20,
    )
    if expect_ok and proc.returncode != 0:
        raise AssertionError(
            f"orch {' '.join(args)} failed (rc={proc.returncode})\nstdout={proc.stdout}\nstderr={proc.stderr}"
        )
    if not expect_ok and proc.returncode == 0:
        raise AssertionError(f"orch {' '.join(args)} unexpectedly succeeded:\n{proc.stdout}")
    return json.loads(proc.stdout.strip())


def init_git_repo(repo_dir: Path, filename: str, content: str):
    repo_dir.mkdir(parents=True, exist_ok=True)
    subprocess.run(["git", "init", "-b", "main"], cwd=repo_dir, check=True, capture_output=True)
    subprocess.run(["git", "config", "user.email", "test@zan.local"], cwd=repo_dir, check=True, capture_output=True)
    subprocess.run(["git", "config", "user.name", "ZanTest"], cwd=repo_dir, check=True, capture_output=True)
    (repo_dir / ".gitignore").write_text(".zan/\n.mcp.json\n", encoding="utf-8")
    (repo_dir / filename).write_text(content, encoding="utf-8")
    subprocess.run(["git", "add", "."], cwd=repo_dir, check=True, capture_output=True)
    subprocess.run(["git", "commit", "-m", "init"], cwd=repo_dir, check=True, capture_output=True)


def write_mock_mcp_server(script_path: Path):
    script = '''#!/usr/bin/env python3
import json, sys

for raw in sys.stdin:
    line = raw.strip()
    if not line:
        continue
    req = json.loads(line)
    method = req.get("method", "")
    req_id = req.get("id")
    if method == "initialize":
        resp = {
            "jsonrpc": "2.0",
            "id": req_id,
            "result": {
                "protocolVersion": "2024-11-05",
                "capabilities": {"tools": {}},
                "serverInfo": {"name": "mock-mcp", "version": "1.0.0"},
            },
        }
        sys.stdout.write(json.dumps(resp) + "\\n")
        sys.stdout.flush()
    elif method == "notifications/initialized":
        continue
    elif method == "tools/list":
        resp = {
            "jsonrpc": "2.0",
            "id": req_id,
            "result": {
                "tools": [
                    {"name": "echo", "description": "Echo message back"}
                ]
            },
        }
        sys.stdout.write(json.dumps(resp) + "\\n")
        sys.stdout.flush()
    elif method == "tools/call":
        params = req.get("params", {})
        args = params.get("arguments", {})
        resp = {
            "jsonrpc": "2.0",
            "id": req_id,
            "result": {
                "content": [{"type": "text", "text": "ECHO:" + str(args.get("msg", ""))}]
            },
        }
        sys.stdout.write(json.dumps(resp) + "\\n")
        sys.stdout.flush()
'''
    script_path.write_text(script, encoding="utf-8")
    script_path.chmod(script_path.stat().st_mode | stat.S_IXUSR)


def main():
    assert BIN.is_file(), f"ZanAgent binary not found: {BIN}"
    with tempfile.TemporaryDirectory(prefix="zan_orch_test_") as tmp:
        tmp_path = Path(tmp)
        repo_a = tmp_path / "repo_a"
        repo_b = tmp_path / "repo_b"
        init_git_repo(repo_a, "README.md", "repo A\n")
        init_git_repo(repo_b, "README.md", "repo B\n")

        # Modify repo_a to verify dirty status + diff detection
        (repo_a / "README.md").write_text("repo A\nupdated line\n", encoding="utf-8")

        # 1. Multi-repo status & Git summary
        status = run_orch("status", "--repo", str(repo_a), "--repo", str(repo_b))
        assert status["ok"] is True
        assert status["repoCount"] == 2
        assert status["dirtyGitRepos"] == 1
        assert status["repos"][0]["git"]["branch"] == "main"
        assert status["repos"][0]["git"]["dirty"] is True
        assert status["repos"][1]["git"]["dirty"] is False

        git_diff = run_orch("git", "diff", "--repo", str(repo_a))
        assert git_diff["ok"] is True
        assert "+updated line" in git_diff["diff"]

        git_log = run_orch("git", "log", "--repo", str(repo_a), "--limit", "5")
        assert git_log["ok"] is True and git_log["count"] == 1
        assert git_log["commits"][0]["subject"] == "init"

        git_sum = run_orch("git", "summary", "--repo", str(repo_a), "--repo", str(repo_b))
        assert git_sum["ok"] is True and git_sum["gitRepos"] == 2 and git_sum["dirtyRepos"] == 1

        # 2. Cross-repo DAG plan: add, waves, cycle rejection, state unlock, clear
        add1 = run_orch("plan", "add", "a:1", "repo_a", "Build shared schema", "--repo", str(repo_a), "--repo", str(repo_b))
        assert add1["ok"] is True
        add2 = run_orch("plan", "add", "b:1", "repo_b", "Consume schema", "--deps", "a:1", "--repo", str(repo_a), "--repo", str(repo_b))
        assert add2["ok"] is True

        # Self-dependency must be rejected
        self_dep = run_orch("plan", "add", "c:1", "repo_a", "Self cycle", "--deps", "c:1", "--repo", str(repo_a), expect_ok=False)
        assert self_dep["ok"] is False

        ready1 = run_orch("plan", "ready", "--repo", str(repo_a), "--repo", str(repo_b))
        assert ready1["ok"] is True
        assert ready1["readyIds"] == ["a:1"]
        assert ready1["waves"] == [["a:1"], ["b:1"]]

        st_upd = run_orch("plan", "state", "a:1", "COMPLETED", "--repo", str(repo_a), "--repo", str(repo_b))
        assert st_upd["ok"] is True

        ready2 = run_orch("plan", "ready", "--repo", str(repo_a), "--repo", str(repo_b))
        assert ready2["readyIds"] == ["b:1"]
        assert ready2["completedNodes"] == 1

        tick = run_orch("tick", "--repo", str(repo_a), "--repo", str(repo_b))
        assert tick["ok"] is True and tick["readyPlanNodeCount"] == 1
        assert tick["readyPlanNodes"][0]["id"] == "b:1"

        cleared = run_orch("plan", "clear", "--repo", str(repo_a))
        assert cleared["ok"] is True and cleared["cleared"] is True

        # 2b. Real multi-repo wave execution (orch run --all) + parallel wave + failure isolation
        run_orch("plan", "add", "w1:a", "repo_a", "Verify repo_a git", "--probe", "git rev-parse --short HEAD", "--repo", str(repo_a), "--repo", str(repo_b))
        run_orch("plan", "add", "w1:b", "repo_b", "Verify repo_b git", "--probe", "git rev-parse --short HEAD", "--repo", str(repo_a), "--repo", str(repo_b))
        run_orch("plan", "add", "w2:merge", "repo_a", "Downstream merge check", "--deps", "w1:a,w1:b", "--probe", "echo MERGE_OK", "--repo", str(repo_a), "--repo", str(repo_b))
        wave_run = run_orch("run", "--all", "--repo", str(repo_a), "--repo", str(repo_b))
        assert wave_run["ok"] is True
        assert wave_run["wavesExecuted"] == 2
        assert wave_run["succeededCount"] == 3
        assert wave_run["failedCount"] == 0
        assert wave_run["parallelWaves"] is True
        assert wave_run["maxWaveConcurrency"] == 2
        assert wave_run["plan"]["completedNodes"] == 3
        by_id = {r["id"]: r for r in wave_run["results"]}
        assert by_id["w1:a"]["wave"] == 1 and by_id["w1:b"]["wave"] == 1 and by_id["w2:merge"]["wave"] == 2
        assert "MERGE_OK" in by_id["w2:merge"]["output"]

        # Failing probe must halt downstream wave
        run_orch("plan", "clear", "--repo", str(repo_a))
        run_orch("plan", "add", "f1:a", "repo_a", "Failing probe", "--probe", "false", "--repo", str(repo_a), "--repo", str(repo_b))
        run_orch("plan", "add", "f2:b", "repo_b", "Downstream blocked", "--deps", "f1:a", "--probe", "true", "--repo", str(repo_a), "--repo", str(repo_b))
        fail_run = run_orch("run", "--all", "--repo", str(repo_a), "--repo", str(repo_b), expect_ok=False)
        assert fail_run["ok"] is False
        assert fail_run["failedCount"] == 1
        assert fail_run["wavesExecuted"] == 1
        assert fail_run["plan"]["completedNodes"] == 0
        run_orch("plan", "clear", "--repo", str(repo_a))

        # 3. Live stdio MCP NDJSON handshake + tools/list + tools/call
        mock_srv = tmp_path / "mock_mcp.py"
        write_mock_mcp_server(mock_srv)
        mcp_cfg = {
            "mcpServers": {
                "mock-mcp": {
                    "command": sys.executable,
                    "args": [str(mock_srv)],
                }
            }
        }
        (repo_a / ".mcp.json").write_text(json.dumps(mcp_cfg), encoding="utf-8")

        mcp_list = run_orch("mcp", "list", "--repo", str(repo_a))
        assert mcp_list["ok"] is True
        names = [s["name"] for s in mcp_list["servers"]]
        assert "mock-mcp" in names

        mcp_tools = run_orch("mcp", "tools", "mock-mcp", "--repo", str(repo_a))
        assert mcp_tools["ok"] is True
        tools = mcp_tools["result"]["tools"]
        assert len(tools) == 1 and tools[0]["name"] == "echo"

        mcp_call = run_orch("mcp", "call", "mock-mcp", "echo", '{"msg":"hello-orch"}', "--repo", str(repo_a))
        assert mcp_call["ok"] is True
        assert mcp_call["result"]["content"][0]["text"] == "ECHO:hello-orch"

        # 4. Verify LLM OpenAI Tool Schemas + LlmDriver.DispatchTool end-to-end
        schemas = run_orch("tools", "schema", "general", "--repo", str(repo_a), "--repo", str(repo_b))
        assert isinstance(schemas, list) and len(schemas) >= 30
        schema_names = {item["function"]["name"] for item in schemas}
        expected_tools = {
            "git_status", "git_diff", "git_log", "git_summary",
            "mcp_list_servers", "mcp_list_tools", "mcp_call_tool",
            "orch_status", "orch_tick", "orch_plan_add", "orch_plan_state", "orch_plan_clear", "orch_run",
        }
        missing = expected_tools - schema_names
        assert not missing, f"Missing LLM tool schemas: {missing}"

        llm_git_sum = run_orch("tools", "call", "git_summary", "{}", "--repo", str(repo_a), "--repo", str(repo_b))
        assert llm_git_sum["ok"] is True and llm_git_sum["gitRepos"] == 2 and llm_git_sum["dirtyRepos"] == 1

        llm_mcp = run_orch("tools", "call", "mcp_call_tool", '{"server":"mock-mcp","tool":"echo","arguments":{"msg":"from-llm"}}', "--repo", str(repo_a))
        assert llm_mcp["ok"] is True and llm_mcp["result"]["content"][0]["text"] == "ECHO:from-llm"

        run_orch("tools", "call", "orch_plan_clear", "{}", "--repo", str(repo_a), "--repo", str(repo_b))
        add_n1 = run_orch("tools", "call", "orch_plan_add", '{"id":"llm:a","repoId":"repo_a","title":"LLM Node A","probeCommand":"echo LLM_A"}', "--repo", str(repo_a), "--repo", str(repo_b))
        add_n2 = run_orch("tools", "call", "orch_plan_add", '{"id":"llm:b","repoId":"repo_b","title":"LLM Node B","probeCommand":"echo LLM_B"}', "--repo", str(repo_a), "--repo", str(repo_b))
        assert add_n1["ok"] is True and add_n2["ok"] is True
        llm_tick = run_orch("tools", "call", "orch_tick", "{}", "--repo", str(repo_a), "--repo", str(repo_b))
        assert llm_tick["ok"] is True and llm_tick["readyPlanNodeCount"] == 2
        llm_run = run_orch("tools", "call", "orch_run", '{"all":true}', "--repo", str(repo_a), "--repo", str(repo_b))
        assert llm_run["ok"] is True and llm_run["parallelWaves"] is True and llm_run["maxWaveConcurrency"] == 2
        run_orch("tools", "call", "orch_plan_clear", "{}", "--repo", str(repo_a), "--repo", str(repo_b))

    print("ORCH CLI/GIT/MCP/DAG/LLM-TOOLS END-TO-END VERIFICATION PASSED!")


if __name__ == "__main__":
    main()
