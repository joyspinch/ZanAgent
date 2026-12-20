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


def write_mock_mcp_server(script_path: Path, framed: bool = False):
    if framed:
        emit_fn = (
            "def send(obj):\n"
            "    body = json.dumps(obj, ensure_ascii=False).encode('utf-8')\n"
            "    header = f'Content-Length: {len(body)}\\r\\n\\r\\n'.encode('ascii')\n"
            "    sys.stdout.buffer.write(header + body)\n"
            "    sys.stdout.buffer.flush()\n"
        )
    else:
        emit_fn = (
            "def send(obj):\n"
            "    sys.stdout.write(json.dumps(obj, ensure_ascii=False) + '\\n')\n"
            "    sys.stdout.flush()\n"
        )
    script = (
        "#!/usr/bin/env python3\n"
        "import json, os, sys\n\n"
        + emit_fn
        + "\nfor raw in sys.stdin:\n"
        "    line = raw.strip()\n"
        "    if not line:\n"
        "        continue\n"
        "    req = json.loads(line)\n"
        "    method = req.get('method', '')\n"
        "    req_id = req.get('id')\n"
        "    if method == 'initialize':\n"
        "        send({\n"
        "            'jsonrpc': '2.0',\n"
        "            'id': req_id,\n"
        "            'result': {\n"
        "                'protocolVersion': '2024-11-05',\n"
        "                'capabilities': {'tools': {}},\n"
        "                'serverInfo': {'name': 'mock-mcp', 'version': '1.0.0'},\n"
        "            },\n"
        "        })\n"
        "    elif method == 'notifications/initialized':\n"
        "        continue\n"
        "    elif method == 'tools/list':\n"
        "        send({\n"
        "            'jsonrpc': '2.0',\n"
        "            'id': req_id,\n"
        "            'result': {\n"
        "                'tools': [\n"
        "                    {'name': 'echo', 'description': 'Echo message back'},\n"
        "                    {'name': 'env_check', 'description': 'Read forwarded env var'},\n"
        "                ]\n"
        "            },\n"
        "        })\n"
        "    elif method == 'tools/call':\n"
        "        params = req.get('params', {})\n"
        "        tool_name = params.get('name', '')\n"
        "        args = params.get('arguments', {})\n"
        "        if tool_name == 'env_check':\n"
        "            key = str(args.get('key', ''))\n"
        "            val = os.environ.get(key, '')\n"
        "            text = f'ENV:{key}={val}'\n"
        "        else:\n"
        "            text = 'ECHO:' + str(args.get('msg', ''))\n"
        "        send({\n"
        "            'jsonrpc': '2.0',\n"
        "            'id': req_id,\n"
        "            'result': {\n"
        "                'content': [{'type': 'text', 'text': text}]\n"
        "            },\n"
        "        })\n"
        "    elif method == 'resources/list':\n"
        "        send({\n"
        "            'jsonrpc': '2.0',\n"
        "            'id': req_id,\n"
        "            'result': {\n"
        "                'resources': [\n"
        "                    {'uri': 'zan://readme', 'name': 'README', 'mimeType': 'text/plain'},\n"
        "                ]\n"
        "            },\n"
        "        })\n"
        "    elif method == 'resources/read':\n"
        "        uri = req.get('params', {}).get('uri', '')\n"
        "        send({\n"
        "            'jsonrpc': '2.0',\n"
        "            'id': req_id,\n"
        "            'result': {\n"
        "                'contents': [{'uri': uri, 'mimeType': 'text/plain', 'text': 'RESOURCE_BODY:' + uri}]\n"
        "            },\n"
        "        })\n"
        "    elif method == 'prompts/list':\n"
        "        send({\n"
        "            'jsonrpc': '2.0',\n"
        "            'id': req_id,\n"
        "            'result': {\n"
        "                'prompts': [\n"
        "                    {'name': 'code_review', 'description': 'Review local diff'},\n"
        "                ]\n"
        "            },\n"
        "        })\n"
        "    elif method == 'prompts/get':\n"
        "        params = req.get('params', {})\n"
        "        pname = params.get('name', '')\n"
        "        pargs = params.get('arguments', {})\n"
        "        send({\n"
        "            'jsonrpc': '2.0',\n"
        "            'id': req_id,\n"
        "            'result': {\n"
        "                'description': 'Review prompt',\n"
        "                'messages': [{'role': 'user', 'content': {'type': 'text', 'text': 'PROMPT:' + pname + ':' + str(pargs.get('target', ''))}}],\n"
        "            },\n"
        "        })\n"
    )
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

        git_rep = run_orch("git", "report", "--repo", str(repo_a), "--repo", str(repo_b))
        assert git_rep["ok"] is True and git_rep["dirtyRepos"] == 1 and git_rep["totalChangedFiles"] >= 1
        rep_by_name = {r["projectName"]: r for r in git_rep["repos"]}
        assert "README.md" in rep_by_name["repo_a"]["diffStat"] and rep_by_name["repo_b"]["dirty"] is False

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

        # 2b. Real multi-repo wave execution (orch run --all) + parallel wave + telemetry persistence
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

        # Verify persisted per-node telemetry survives reload from .zan/orchestration.json
        persisted = run_orch("plan", "list", "--repo", str(repo_a), "--repo", str(repo_b))
        persisted_nodes = {n["id"]: n for n in persisted["nodes"]}
        assert persisted_nodes["w2:merge"]["lastExitCode"] == 0
        assert persisted_nodes["w2:merge"]["lastRunAtMs"] > 0
        assert "MERGE_OK" in persisted_nodes["w2:merge"]["lastOutput"]

        # Failing probe must halt downstream wave, record telemetry, support retry & remove
        run_orch("plan", "clear", "--repo", str(repo_a))
        run_orch("plan", "add", "f1:a", "repo_a", "Failing probe", "--probe", "false", "--repo", str(repo_a), "--repo", str(repo_b))
        run_orch("plan", "add", "f2:b", "repo_b", "Downstream blocked", "--deps", "f1:a", "--probe", "echo UNBLOCKED_OK", "--repo", str(repo_a), "--repo", str(repo_b))
        fail_run = run_orch("run", "--all", "--repo", str(repo_a), "--repo", str(repo_b), expect_ok=False)
        assert fail_run["ok"] is False
        assert fail_run["failedCount"] == 1
        assert fail_run["wavesExecuted"] == 1
        assert fail_run["plan"]["completedNodes"] == 0
        assert fail_run["plan"]["failedNodes"] == 1

        # Retry resets FAILED -> PENDING
        retry_res = run_orch("plan", "retry", "--repo", str(repo_a), "--repo", str(repo_b))
        assert retry_res["ok"] is True and retry_res["resetCount"] == 1
        after_retry = run_orch("plan", "list", "--repo", str(repo_a), "--repo", str(repo_b))
        assert after_retry["failedNodes"] == 0 and after_retry["readyIds"] == ["f1:a"]

        # Remove f1:a strips dangling dependsOn from f2:b so f2:b becomes ready and runs
        rm_res = run_orch("plan", "remove", "f1:a", "--repo", str(repo_a), "--repo", str(repo_b))
        assert rm_res["ok"] is True and rm_res["removed"] == "f1:a" and rm_res["remaining"] == 1
        after_rm = run_orch("plan", "list", "--repo", str(repo_a), "--repo", str(repo_b))
        assert after_rm["readyIds"] == ["f2:b"]
        assert after_rm["nodes"][0]["dependsOn"] == []
        unblocked_run = run_orch("run", "--all", "--repo", str(repo_a), "--repo", str(repo_b))
        assert unblocked_run["ok"] is True and unblocked_run["succeededCount"] == 1
        run_orch("plan", "clear", "--repo", str(repo_a))

        # 2c. Per-node retry recovery (--retries) & custom timeout enforcement (--timeout-ms)
        flaky_flag = tmp_path / "flaky_attempt.txt"
        flaky_cmd = (
            f"{sys.executable} -c \"from pathlib import Path; import sys; "
            f"p=Path('{flaky_flag}'); "
            f"n=int(p.read_text())+1 if p.exists() else 1; p.write_text(str(n)); "
            f"print('FLAKY_OK' if n>=2 else 'FLAKY_FAIL'); sys.exit(0 if n>=2 else 1)\""
        )
        add_retry = run_orch(
            "plan", "add", "r1:flaky", "repo_a", "Flaky retry node",
            "--probe", flaky_cmd, "--retries", "2", "--timeout-ms", "5000",
            "--repo", str(repo_a), "--repo", str(repo_b),
        )
        assert add_retry["ok"] is True
        retry_run = run_orch("run", "--all", "--repo", str(repo_a), "--repo", str(repo_b))
        assert retry_run["ok"] is True and retry_run["succeededCount"] == 1
        assert retry_run["results"][0]["attempts"] == 2
        assert "FLAKY_OK" in retry_run["results"][0]["output"]
        persisted_r = run_orch("plan", "list", "--repo", str(repo_a), "--repo", str(repo_b))
        r_node = persisted_r["nodes"][0]
        assert r_node["attemptCount"] == 2 and r_node["maxRetries"] == 2 and r_node["timeoutMs"] == 5000

        run_orch("plan", "clear", "--repo", str(repo_a))
        timeout_cmd = f"{sys.executable} -c \"import time; time.sleep(2)\""
        run_orch(
            "plan", "add", "t1:slow", "repo_a", "Timeout node",
            "--probe", timeout_cmd, "--timeout-ms", "350",
            "--repo", str(repo_a), "--repo", str(repo_b),
        )
        timeout_run = run_orch("run", "--all", "--repo", str(repo_a), "--repo", str(repo_b), expect_ok=False)
        assert timeout_run["ok"] is False and timeout_run["failedCount"] == 1
        t_res = timeout_run["results"][0]
        assert t_res["state"] == "FAILED" and t_res["attempts"] == 1
        assert t_res.get("error", "") != ""
        run_orch("plan", "clear", "--repo", str(repo_a))

        # 2d. requireCleanGit guard: dirty repo_a -> BLOCKED, clean repo_b -> COMPLETED
        add_cg_dirty = run_orch(
            "plan", "add", "cg:dirty", "repo_a", "Clean git guard dirty",
            "--probe", "echo SHOULD_NOT_RUN", "--require-clean-git",
            "--repo", str(repo_a), "--repo", str(repo_b),
        )
        assert add_cg_dirty["ok"] is True
        cg_dirty_run = run_orch("run", "--all", "--repo", str(repo_a), "--repo", str(repo_b), expect_ok=False)
        assert cg_dirty_run["ok"] is False and cg_dirty_run["results"][0]["state"] == "BLOCKED"
        assert "requireCleanGit" in cg_dirty_run["results"][0]["error"]
        run_orch("plan", "clear", "--repo", str(repo_a))

        add_cg_clean = run_orch(
            "plan", "add", "cg:clean", "repo_b", "Clean git guard clean",
            "--probe", "echo CLEAN_OK", "--require-clean-git",
            "--repo", str(repo_a), "--repo", str(repo_b),
        )
        assert add_cg_clean["ok"] is True
        cg_clean_run = run_orch("run", "--all", "--repo", str(repo_a), "--repo", str(repo_b))
        assert cg_clean_run["ok"] is True and cg_clean_run["results"][0]["state"] == "COMPLETED"
        assert "CLEAN_OK" in cg_clean_run["results"][0]["output"]
        run_orch("plan", "clear", "--repo", str(repo_a))

        # 2e. workingSubdir (--cwd) execution, traversal rejection, missing subdir, and continueOnError soft-fail
        subpkg = repo_b / "packages" / "api"
        subpkg.mkdir(parents=True, exist_ok=True)
        bad_cwd = run_orch(
            "plan", "add", "bad:cwd", "repo_b", "Traversal reject",
            "--probe", "pwd", "--cwd", "../escape",
            "--repo", str(repo_a), "--repo", str(repo_b), expect_ok=False,
        )
        assert bad_cwd["ok"] is False

        add_cwd = run_orch(
            "plan", "add", "cwd:ok", "repo_b", "Subdir probe",
            "--probe", "pwd", "--cwd", "packages/api",
            "--repo", str(repo_a), "--repo", str(repo_b),
        )
        assert add_cwd["ok"] is True
        cwd_run = run_orch("run", "--all", "--repo", str(repo_a), "--repo", str(repo_b))
        assert cwd_run["ok"] is True and cwd_run["results"][0]["output"].strip().endswith("/packages/api")
        run_orch("plan", "clear", "--repo", str(repo_a))

        run_orch(
            "plan", "add", "soft:fail", "repo_a", "Advisory lint",
            "--probe", "false", "--continue-on-error",
            "--repo", str(repo_a), "--repo", str(repo_b),
        )
        run_orch(
            "plan", "add", "hard:ok", "repo_b", "Core build",
            "--probe", "echo CORE_OK",
            "--repo", str(repo_a), "--repo", str(repo_b),
        )
        run_orch(
            "plan", "add", "wave2:after", "repo_b", "Wave 2 after core",
            "--deps", "hard:ok", "--probe", "echo WAVE2_OK",
            "--repo", str(repo_a), "--repo", str(repo_b),
        )
        soft_run = run_orch("run", "--all", "--repo", str(repo_a), "--repo", str(repo_b))
        assert soft_run["ok"] is True and soft_run["wavesExecuted"] == 2
        assert soft_run["softFailedCount"] == 1 and soft_run["failedCount"] == 1 and soft_run["succeededCount"] == 2

        # 2f. plan inspect + plan export/import (file round-trip, merge skip, replace, cycle reject)
        insp = run_orch("plan", "inspect", "hard:ok", "--repo", str(repo_a), "--repo", str(repo_b))
        assert insp["ok"] is True and insp["repoMounted"] is True
        assert insp["node"]["id"] == "hard:ok" and "CORE_OK" in insp["node"]["lastOutput"]
        assert len(insp["downstream"]) == 1 and insp["downstream"][0]["id"] == "wave2:after"

        tpl_file = tmp_path / "plan_template.json"
        exp = run_orch("plan", "export", str(tpl_file), "--repo", str(repo_a), "--repo", str(repo_b))
        assert exp["ok"] is True and exp["totalNodes"] == 3 and tpl_file.is_file()
        assert all(n["state"] == "PENDING" for n in exp["nodes"])

        run_orch("plan", "clear", "--repo", str(repo_a))
        imp1 = run_orch("plan", "import", str(tpl_file), "--repo", str(repo_a), "--repo", str(repo_b))
        assert imp1["ok"] is True and imp1["importedCount"] == 3 and imp1["skippedCount"] == 0
        imp_dup = run_orch("plan", "import", str(tpl_file), "--repo", str(repo_a), "--repo", str(repo_b))
        assert imp_dup["ok"] is True and imp_dup["importedCount"] == 0 and imp_dup["skippedCount"] == 3
        imp_rep = run_orch("plan", "import", str(tpl_file), "--replace", "--repo", str(repo_a), "--repo", str(repo_b))
        assert imp_rep["ok"] is True and imp_rep["mode"] == "replace" and imp_rep["importedCount"] == 3
        cycle_json = json.dumps({"nodes": [{"id": "cyc1", "repoId": "repo_a", "dependsOn": ["cyc2"]}, {"id": "cyc2", "repoId": "repo_b", "dependsOn": ["cyc1"]}]})
        imp_cyc = run_orch("plan", "import", cycle_json, "--replace", "--repo", str(repo_a), "--repo", str(repo_b), expect_ok=False)
        assert imp_cyc["ok"] is False
        # 2g. Single-node rerun (orch plan rerun) without wiping sibling/downstream nodes
        run_orch("plan", "state", "wave2:after", "COMPLETED", "--repo", str(repo_a), "--repo", str(repo_b))
        rerun_res = run_orch("plan", "rerun", "hard:ok", "--repo", str(repo_a), "--repo", str(repo_b))
        assert rerun_res["ok"] is True and rerun_res["rerunNodeId"] == "hard:ok" and rerun_res["executedCount"] == 1
        assert "CORE_OK" in rerun_res["result"]["output"] and rerun_res.get("runId", "") != ""
        rerun_nodes = {n["id"]: n for n in rerun_res["plan"]["nodes"]}
        assert rerun_nodes["wave2:after"]["state"] == "COMPLETED"

        # 2g-2. Breakpoint resume from failed node through downstream wave (orch plan resume)
        run_orch("plan", "clear", "--repo", str(repo_a))
        res_flag = tmp_path / "resume_gate.flag"
        res_cmd = (
            f"{sys.executable} -c \"from pathlib import Path; import sys; "
            f"p=Path('{res_flag}'); ok=p.exists(); p.write_text('1'); "
            f"print('RESUMED_OK' if ok else 'FAIL_FIRST'); sys.exit(0 if ok else 1)\""
        )
        run_orch("plan", "add", "res:1", "repo_a", "Fail first then resume", "--probe", res_cmd, "--repo", str(repo_a), "--repo", str(repo_b))
        run_orch("plan", "add", "res:2", "repo_b", "Downstream after resume", "--deps", "res:1", "--probe", "echo AFTER_RESUME", "--repo", str(repo_a), "--repo", str(repo_b))
        first_fail = run_orch("run", "--all", "--repo", str(repo_a), "--repo", str(repo_b), expect_ok=False)
        assert first_fail["ok"] is False and first_fail["failedCount"] == 1
        resumed = run_orch("plan", "resume", "--repo", str(repo_a), "--repo", str(repo_b))
        assert resumed["ok"] is True and resumed["resumedCount"] == 1 and resumed["resumedNodeIds"] == ["res:1"]
        assert resumed["succeededCount"] == 2 and resumed["wavesExecuted"] == 2
        res_map = {r["id"]: r for r in resumed["results"]}
        assert "RESUMED_OK" in res_map["res:1"]["output"] and "AFTER_RESUME" in res_map["res:2"]["output"]

        # 2g-3. Target subgraph execution (orch plan run-target) skips unrelated sibling branches
        run_orch("plan", "clear", "--repo", str(repo_a))
        run_orch("plan", "add", "tg:dep", "repo_a", "Target dep", "--probe", "echo TG_DEP", "--repo", str(repo_a), "--repo", str(repo_b))
        run_orch("plan", "add", "tg:goal", "repo_b", "Target goal", "--deps", "tg:dep", "--probe", "echo TG_GOAL", "--repo", str(repo_a), "--repo", str(repo_b))
        run_orch("plan", "add", "tg:other", "repo_a", "Unrelated sibling", "--probe", "echo TG_OTHER", "--repo", str(repo_a), "--repo", str(repo_b))
        tgt_res = run_orch("plan", "run-target", "tg:goal", "--repo", str(repo_a), "--repo", str(repo_b))
        assert tgt_res["ok"] is True and tgt_res["targetNodeId"] == "tg:goal"
        assert set(tgt_res["closureNodeIds"]) == {"tg:dep", "tg:goal"}
        assert tgt_res["succeededCount"] == 2 and tgt_res["wavesExecuted"] == 2
        tgt_nodes = {n["id"]: n for n in tgt_res["plan"]["nodes"]}
        assert tgt_nodes["tg:other"]["state"] == "PENDING"

        # 2g-4. Read-only static plan validation (orch plan validate)
        val_ok = run_orch("plan", "validate", "--repo", str(repo_a), "--repo", str(repo_b))
        assert val_ok["ok"] is True and val_ok["valid"] is True and val_ok["errorCount"] == 0
        run_orch("plan", "add", "bad:dep", "repo_ghost", "Dangling & unmounted", "--deps", "ghost:node", "--repo", str(repo_a), "--repo", str(repo_b))
        val_bad = run_orch("plan", "validate", "--repo", str(repo_a), "--repo", str(repo_b), expect_ok=False)
        assert val_bad["ok"] is True and val_bad["valid"] is False and val_bad["errorCount"] >= 2
        codes = {it["code"] for it in val_bad["issues"]}
        assert "MISSING_DEP" in codes and "REPO_UNMOUNTED" in codes
        run_orch("plan", "clear", "--repo", str(repo_a))

        # 2g-5. In-place node update (orch plan update) preserves telemetry/downstream and rejects cycles
        run_orch("plan", "add", "upd:1", "repo_a", "Root", "--probe", "echo U1", "--repo", str(repo_a), "--repo", str(repo_b))
        run_orch("plan", "add", "upd:2", "repo_b", "Child", "--deps", "upd:1", "--probe", "echo U2", "--repo", str(repo_a), "--repo", str(repo_b))
        run_orch("run", "--all", "--repo", str(repo_a), "--repo", str(repo_b))
        upd_ok = run_orch("plan", "update", "upd:1", "--probe", "echo U1_NEW", "--timeout-ms", "4500", "--retries", "2", "--repo", str(repo_a), "--repo", str(repo_b))
        assert upd_ok["ok"] is True and upd_ok["node"]["probeCommand"] == "echo U1_NEW" and upd_ok["node"]["timeoutMs"] == 4500
        assert upd_ok["node"]["state"] == "COMPLETED" and upd_ok["node"]["lastRunAtMs"] > 0
        upd_cyc = run_orch("plan", "update", "upd:1", "--deps", "upd:2", "--repo", str(repo_a), "--repo", str(repo_b), expect_ok=False)
        assert upd_cyc["ok"] is False

        # 2g-7. Dependency edge editing (orch plan edges + cycle rollback)
        edge_add = run_orch("plan", "edges", "upd:2", "--add", "upd:1", "--repo", str(repo_a), "--repo", str(repo_b))
        assert edge_add["ok"] is True and "upd:1" in edge_add["dependsOn"]
        edge_cyc = run_orch("plan", "edges", "upd:1", "--add", "upd:2", "--repo", str(repo_a), "--repo", str(repo_b), expect_ok=False)
        assert edge_cyc["ok"] is False
        edge_rm = run_orch("plan", "edges", "upd:2", "--remove", "upd:1", "--repo", str(repo_a), "--repo", str(repo_b))
        assert edge_rm["ok"] is True and "upd:1" not in edge_rm["dependsOn"]
        run_orch("plan", "edges", "upd:2", "--add", "upd:1", "--repo", str(repo_a), "--repo", str(repo_b))

        # 2g-8. Batch state update (orch plan batch-state)
        bs_res = run_orch("plan", "batch-state", "--ids", "upd:1,upd:2,missing:x", "--state", "READY", "--repo", str(repo_a), "--repo", str(repo_b))
        assert bs_res["ok"] is True and bs_res["updatedCount"] == 2 and bs_res["missingIds"] == ["missing:x"]
        bs_bad = run_orch("plan", "batch-state", "--ids", "upd:1", "--state", "INVALID_STATE", "--repo", str(repo_a), "--repo", str(repo_b), expect_ok=False)
        assert bs_bad["ok"] is False
        bs_restore = run_orch("plan", "batch-state", "--ids", "upd:1,upd:2", "--state", "COMPLETED", "--repo", str(repo_a), "--repo", str(repo_b))
        assert bs_restore["ok"] is True and bs_restore["updatedCount"] == 2

        # 2g-9. Batch remove nodes (orch plan batch-remove)
        run_orch("plan", "add", "br:1", "a", "BR1", "--repo", str(repo_a), "--repo", str(repo_b))
        run_orch("plan", "add", "br:2", "b", "BR2", "--deps", "br:1", "--repo", str(repo_a), "--repo", str(repo_b))
        br_res = run_orch("plan", "batch-remove", "--ids", "br:1,br:2,missing:y", "--repo", str(repo_a), "--repo", str(repo_b))
        assert br_res["ok"] is True and br_res["removedCount"] == 2 and br_res["missingIds"] == ["missing:y"]

        # 2g-6. Compact execution summary report (orch plan summary)
        sum_res = run_orch("plan", "summary", "--repo", str(repo_a), "--repo", str(repo_b))
        assert sum_res["ok"] is True and sum_res["totalNodes"] == 2 and sum_res["completedNodes"] == 2
        assert len(sum_res["byRepo"]) == 2 and "跨仓 DAG 执行摘要" in sum_res["markdown"]
        run_orch("plan", "clear", "--repo", str(repo_a))

        # 2h. Run history snapshots, diff compare, and history-clear
        hist = run_orch("plan", "history", "--limit", "10", "--repo", str(repo_a))
        assert hist["ok"] is True and hist["returnedCount"] >= 2 and hist["totalCount"] >= 2
        cmp_res = run_orch("plan", "compare", "--repo", str(repo_a))
        assert cmp_res["ok"] is True and cmp_res["runIdA"] != cmp_res["runIdB"] and "diffs" in cmp_res
        hist_clr = run_orch("plan", "history-clear", "--repo", str(repo_a))
        assert hist_clr["ok"] is True and hist_clr["cleared"] is True
        hist_empty = run_orch("plan", "history", "--limit", "10", "--repo", str(repo_a))
        assert hist_empty["ok"] is True and hist_empty["returnedCount"] == 0

        # 3. Live stdio MCP NDJSON + Content-Length framed handshake + env forwarding (no secret leak)
        mock_srv = tmp_path / "mock_mcp.py"
        mock_framed = tmp_path / "mock_mcp_framed.py"
        write_mock_mcp_server(mock_srv, framed=False)
        write_mock_mcp_server(mock_framed, framed=True)
        mcp_cfg = {
            "mcpServers": {
                "mock-mcp": {
                    "command": sys.executable,
                    "args": [str(mock_srv)],
                    "env": {"ZAN_MCP_SECRET": "tok_98765_secret"},
                },
                "mock-mcp-framed": {
                    "command": sys.executable,
                    "args": [str(mock_framed)],
                },
            }
        }
        (repo_a / ".mcp.json").write_text(json.dumps(mcp_cfg), encoding="utf-8")

        mcp_list = run_orch("mcp", "list", "--repo", str(repo_a))
        assert mcp_list["ok"] is True
        assert "tok_98765_secret" not in json.dumps(mcp_list), "MCP secret value leaked in mcp list!"
        srv_by_name = {s["name"]: s for s in mcp_list["servers"]}
        assert "mock-mcp" in srv_by_name and "mock-mcp-framed" in srv_by_name
        assert srv_by_name["mock-mcp"]["envKeys"] == ["ZAN_MCP_SECRET"]

        mcp_tools = run_orch("mcp", "tools", "mock-mcp", "--repo", str(repo_a))
        assert mcp_tools["ok"] is True
        tools = mcp_tools["result"]["tools"]
        assert len(tools) == 2 and tools[0]["name"] == "echo"

        mcp_call = run_orch("mcp", "call", "mock-mcp", "echo", '{"msg":"hello-orch"}', "--repo", str(repo_a))
        assert mcp_call["ok"] is True
        assert mcp_call["result"]["content"][0]["text"] == "ECHO:hello-orch"

        # Verify env map forwarding reaches spawned MCP child process
        mcp_env = run_orch("mcp", "call", "mock-mcp", "env_check", '{"key":"ZAN_MCP_SECRET"}', "--repo", str(repo_a))
        assert mcp_env["ok"] is True
        assert mcp_env["result"]["content"][0]["text"] == "ENV:ZAN_MCP_SECRET=tok_98765_secret"

        # Verify Content-Length framed JSON-RPC 2.0 responses (including UTF-8 byte lengths)
        framed_tools = run_orch("mcp", "tools", "mock-mcp-framed", "--repo", str(repo_a))
        assert framed_tools["ok"] is True and len(framed_tools["result"]["tools"]) == 2
        framed_call = run_orch("mcp", "call", "mock-mcp-framed", "echo", '{"msg":"framed-你好"}', "--repo", str(repo_a))
        assert framed_call["ok"] is True
        assert framed_call["result"]["content"][0]["text"] == "ECHO:framed-你好"

        # Verify MCP resources/list, resources/read, prompts/list, prompts/get via CLI (NDJSON & framed)
        mcp_res_list = run_orch("mcp", "resources", "mock-mcp", "--repo", str(repo_a))
        assert mcp_res_list["ok"] is True and mcp_res_list["result"]["resources"][0]["uri"] == "zan://readme"
        mcp_res_read = run_orch("mcp", "read", "mock-mcp", "zan://readme", "--repo", str(repo_a))
        assert mcp_res_read["ok"] is True and mcp_res_read["result"]["contents"][0]["text"] == "RESOURCE_BODY:zan://readme"
        mcp_prompts = run_orch("mcp", "prompts", "mock-mcp-framed", "--repo", str(repo_a))
        assert mcp_prompts["ok"] is True and mcp_prompts["result"]["prompts"][0]["name"] == "code_review"
        mcp_prompt_get = run_orch("mcp", "prompt", "mock-mcp", "code_review", '{"target":"src/"}', "--repo", str(repo_a))
        assert mcp_prompt_get["ok"] is True and mcp_prompt_get["result"]["messages"][0]["content"]["text"] == "PROMPT:code_review:src/"

        # 4. Verify LLM OpenAI Tool Schemas + LlmDriver.DispatchTool end-to-end
        schemas = run_orch("tools", "schema", "general", "--repo", str(repo_a), "--repo", str(repo_b))
        assert isinstance(schemas, list) and len(schemas) >= 48
        schema_names = {item["function"]["name"] for item in schemas}
        expected_tools = {
            "git_status", "git_diff", "git_log", "git_summary",
            "mcp_list_servers", "mcp_list_tools", "mcp_call_tool",
            "mcp_list_resources", "mcp_read_resource", "mcp_list_prompts", "mcp_get_prompt",
            "orch_status", "orch_tick", "orch_plan_inspect", "orch_plan_export", "orch_plan_import",
            "orch_plan_history", "orch_plan_compare", "orch_plan_validate", "orch_plan_edges", "orch_plan_batch_state", "orch_plan_batch_remove", "orch_plan_summary",
            "orch_plan_add", "orch_plan_update", "orch_plan_state", "orch_plan_remove", "orch_plan_retry", "orch_plan_rerun", "orch_plan_resume", "orch_plan_run_target", "orch_plan_clear", "orch_run", "orch_diff_report",
        }
        missing = expected_tools - schema_names
        assert not missing, f"Missing LLM tool schemas: {missing}"

        llm_git_sum = run_orch("tools", "call", "git_summary", "{}", "--repo", str(repo_a), "--repo", str(repo_b))
        assert llm_git_sum["ok"] is True and llm_git_sum["gitRepos"] == 2 and llm_git_sum["dirtyRepos"] == 1
        llm_diff_rep = run_orch("tools", "call", "orch_diff_report", "{}", "--repo", str(repo_a), "--repo", str(repo_b))
        assert llm_diff_rep["ok"] is True and llm_diff_rep["dirtyRepos"] == 1 and llm_diff_rep["totalChangedFiles"] >= 1

        llm_mcp = run_orch("tools", "call", "mcp_call_tool", '{"server":"mock-mcp","tool":"echo","arguments":{"msg":"from-llm"}}', "--repo", str(repo_a))
        assert llm_mcp["ok"] is True and llm_mcp["result"]["content"][0]["text"] == "ECHO:from-llm"
        llm_res = run_orch("tools", "call", "mcp_list_resources", '{"server":"mock-mcp"}', "--repo", str(repo_a))
        assert llm_res["ok"] is True and llm_res["result"]["resources"][0]["uri"] == "zan://readme"
        llm_read = run_orch("tools", "call", "mcp_read_resource", '{"server":"mock-mcp","uri":"zan://readme"}', "--repo", str(repo_a))
        assert llm_read["ok"] is True and llm_read["result"]["contents"][0]["text"] == "RESOURCE_BODY:zan://readme"
        llm_prm = run_orch("tools", "call", "mcp_list_prompts", '{"server":"mock-mcp"}', "--repo", str(repo_a))
        assert llm_prm["ok"] is True and llm_prm["result"]["prompts"][0]["name"] == "code_review"
        llm_pget = run_orch("tools", "call", "mcp_get_prompt", '{"server":"mock-mcp","name":"code_review","arguments":{"target":"harness/"}}', "--repo", str(repo_a))
        assert llm_pget["ok"] is True and llm_pget["result"]["messages"][0]["content"]["text"] == "PROMPT:code_review:harness/"

        run_orch("tools", "call", "orch_plan_clear", "{}", "--repo", str(repo_a), "--repo", str(repo_b))
        add_n1 = run_orch("tools", "call", "orch_plan_add", '{"id":"llm:a","repoId":"repo_a","title":"LLM Node A","probeCommand":"echo LLM_A"}', "--repo", str(repo_a), "--repo", str(repo_b))
        add_n2 = run_orch("tools", "call", "orch_plan_add", '{"id":"llm:b","repoId":"repo_b","title":"LLM Node B","probeCommand":"echo LLM_B"}', "--repo", str(repo_a), "--repo", str(repo_b))
        assert add_n1["ok"] is True and add_n2["ok"] is True
        llm_tick = run_orch("tools", "call", "orch_tick", "{}", "--repo", str(repo_a), "--repo", str(repo_b))
        assert llm_tick["ok"] is True and llm_tick["readyPlanNodeCount"] == 2
        llm_run = run_orch("tools", "call", "orch_run", '{"all":true}', "--repo", str(repo_a), "--repo", str(repo_b))
        assert llm_run["ok"] is True and llm_run["parallelWaves"] is True and llm_run["maxWaveConcurrency"] == 2
        llm_insp = run_orch("tools", "call", "orch_plan_inspect", '{"id":"llm:a"}', "--repo", str(repo_a), "--repo", str(repo_b))
        assert llm_insp["ok"] is True and "LLM_A" in llm_insp["node"]["lastOutput"]
        llm_exp = run_orch("tools", "call", "orch_plan_export", "{}", "--repo", str(repo_a), "--repo", str(repo_b))
        assert llm_exp["ok"] is True and llm_exp["totalNodes"] == 2
        llm_rm = run_orch("tools", "call", "orch_plan_remove", '{"id":"llm:a"}', "--repo", str(repo_a), "--repo", str(repo_b))
        assert llm_rm["ok"] is True and llm_rm["removed"] == "llm:a"
        llm_imp = run_orch("tools", "call", "orch_plan_import", json.dumps({"plan": llm_exp, "replace": False, "resetState": True}), "--repo", str(repo_a), "--repo", str(repo_b))
        assert llm_imp["ok"] is True and llm_imp["importedCount"] == 1 and llm_imp["skippedCount"] == 1
        llm_run2 = run_orch("tools", "call", "orch_run", '{"all":true}', "--repo", str(repo_a), "--repo", str(repo_b))
        assert llm_run2["ok"] is True
        llm_hist = run_orch("tools", "call", "orch_plan_history", '{"limit":5}', "--repo", str(repo_a), "--repo", str(repo_b))
        assert llm_hist["ok"] is True and llm_hist["returnedCount"] >= 2
        llm_cmp = run_orch("tools", "call", "orch_plan_compare", "{}", "--repo", str(repo_a), "--repo", str(repo_b))
        assert llm_cmp["ok"] is True and "diffs" in llm_cmp
        llm_rerun = run_orch("tools", "call", "orch_plan_rerun", '{"id":"llm:a"}', "--repo", str(repo_a), "--repo", str(repo_b))
        assert llm_rerun["ok"] is True and llm_rerun["rerunNodeId"] == "llm:a" and "LLM_A" in llm_rerun["result"]["output"]
        run_orch("tools", "call", "orch_plan_state", '{"id":"llm:b","state":"FAILED"}', "--repo", str(repo_a), "--repo", str(repo_b))
        llm_resume = run_orch("tools", "call", "orch_plan_resume", '{"all":true}', "--repo", str(repo_a), "--repo", str(repo_b))
        assert llm_resume["ok"] is True and llm_resume["resumedCount"] == 1 and llm_resume["resumedNodeIds"] == ["llm:b"]
        run_orch("tools", "call", "orch_plan_state", '{"id":"llm:a","state":"PENDING"}', "--repo", str(repo_a), "--repo", str(repo_b))
        llm_tgt = run_orch("tools", "call", "orch_plan_run_target", '{"id":"llm:a"}', "--repo", str(repo_a), "--repo", str(repo_b))
        assert llm_tgt["ok"] is True and llm_tgt["targetNodeId"] == "llm:a" and llm_tgt["succeededCount"] == 1
        llm_val = run_orch("tools", "call", "orch_plan_validate", "{}", "--repo", str(repo_a), "--repo", str(repo_b))
        assert llm_val["ok"] is True and llm_val["valid"] is True and llm_val["errorCount"] == 0
        llm_upd = run_orch("tools", "call", "orch_plan_update", '{"id":"llm:a","title":"LLM Node A v2"}', "--repo", str(repo_a), "--repo", str(repo_b))
        assert llm_upd["ok"] is True and llm_upd["node"]["title"] == "LLM Node A v2"
        llm_edge = run_orch("tools", "call", "orch_plan_edges", '{"id":"llm:b","add":["llm:a"]}', "--repo", str(repo_a), "--repo", str(repo_b))
        assert llm_edge["ok"] is True and "llm:a" in llm_edge["dependsOn"]
        llm_edge_rm = run_orch("tools", "call", "orch_plan_edges", '{"id":"llm:b","remove":["llm:a"]}', "--repo", str(repo_a), "--repo", str(repo_b))
        assert llm_edge_rm["ok"] is True and "llm:a" not in llm_edge_rm["dependsOn"]
        llm_bs = run_orch("tools", "call", "orch_plan_batch_state", '{"ids":["llm:a","llm:b"],"state":"READY"}', "--repo", str(repo_a), "--repo", str(repo_b))
        assert llm_bs["ok"] is True and llm_bs["updatedCount"] == 2 and llm_bs["state"] == "READY"
        run_orch("tools", "call", "orch_plan_add", '{"id":"llm:tmp","repoId":"a","title":"Temp"}', "--repo", str(repo_a), "--repo", str(repo_b))
        llm_br = run_orch("tools", "call", "orch_plan_batch_remove", '{"ids":["llm:tmp","llm:nope"]}', "--repo", str(repo_a), "--repo", str(repo_b))
        assert llm_br["ok"] is True and llm_br["removedCount"] == 1 and llm_br["missingIds"] == ["llm:nope"]
        llm_sum = run_orch("tools", "call", "orch_plan_summary", "{}", "--repo", str(repo_a), "--repo", str(repo_b))
        assert llm_sum["ok"] is True and llm_sum["totalNodes"] == 2 and "跨仓 DAG 执行摘要" in llm_sum["markdown"]
        llm_retry = run_orch("tools", "call", "orch_plan_retry", "{}", "--repo", str(repo_a), "--repo", str(repo_b))
        assert llm_retry["ok"] is True and llm_retry["resetCount"] == 0
        run_orch("tools", "call", "orch_plan_clear", "{}", "--repo", str(repo_a), "--repo", str(repo_b))

    print("ORCH CLI/GIT/MCP/DAG/LLM-TOOLS END-TO-END VERIFICATION PASSED!")


if __name__ == "__main__":
    main()
