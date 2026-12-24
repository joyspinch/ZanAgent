#!/usr/bin/env python3
"""
End-to-end integration test for ZanAgent Headless HTTP RPC (`orch serve` + `/api/rpc`).
Verifies:
  1. Headless server startup (`orch serve --repo repoA --repo repoB`) & `/__health__`
  2. `POST /api/rpc` -> `dispatchAction` -> `orch_status`, `orch_git`, `orch_mcp_list`
  3. Multi-repo parallel wave execution (`orch_plan_add` x3, `orch_tick`, `orch_run` with `all:true`)
     proving Wave 1 (repoA + repoB) executes concurrently (`parallelWaves: true`, `maxWaveConcurrency: 2`)
     before Wave 2 downstream dependency executes.
  4. `orch_plan_clear` clean teardown.
"""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BIN = os.path.join(ROOT, "bin", "ZanAgent")


def init_git_repo(path: str, filename: str, content: str):
    os.makedirs(path, exist_ok=True)
    subprocess.run(["git", "init", "-q"], cwd=path, check=True)
    subprocess.run(["git", "config", "user.email", "test@zan.local"], cwd=path, check=True)
    subprocess.run(["git", "config", "user.name", "ZanTest"], cwd=path, check=True)
    with open(os.path.join(path, ".gitignore"), "w", encoding="utf-8") as f:
        f.write(".zan/\n.mcp.json\n")
    with open(os.path.join(path, filename), "w", encoding="utf-8") as f:
        f.write(content)
    subprocess.run(["git", "add", "."], cwd=path, check=True)
    subprocess.run(["git", "commit", "-q", "-m", f"init {filename}"], cwd=path, check=True)


def http_get(url: str) -> str:
    with urllib.request.urlopen(url, timeout=5) as resp:
        assert resp.status == 200, f"GET {url} returned {resp.status}"
        return resp.read().decode("utf-8")


def rpc_call(rpc_url: str, action: str, payload=None):
    if payload is None:
        param = action
    elif isinstance(payload, str):
        param = f"{action}:{payload}"
    else:
        param = f"{action}:{json.dumps(payload, ensure_ascii=False)}"
    body = json.dumps({"method": "dispatchAction", "params": param}).encode("utf-8")
    req = urllib.request.Request(
        rpc_url,
        data=body,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=15) as resp:
        assert resp.status == 200, f"RPC {action} HTTP {resp.status}"
        raw = resp.read().decode("utf-8")
        return json.loads(raw)


def main():
    assert os.path.exists(BIN), f"Binary not found: {BIN}"
    tmp = tempfile.mkdtemp(prefix="zan_orch_http_")
    proc = None
    try:
        repo_a = os.path.join(tmp, "repoA")
        repo_b = os.path.join(tmp, "repoB")
        init_git_repo(repo_a, "a.txt", "hello A\n")
        init_git_repo(repo_b, "b.txt", "hello B\n")

        mock_mcp = os.path.join(tmp, "mock_http_mcp.py")
        with open(mock_mcp, "w", encoding="utf-8") as f:
            f.write(
                "import json, sys\n"
                "for raw in sys.stdin:\n"
                "    line = raw.strip()\n"
                "    if not line: continue\n"
                "    req = json.loads(line)\n"
                "    m, rid = req.get('method', ''), req.get('id')\n"
                "    if m == 'initialize':\n"
                "        res = {'protocolVersion': '2024-11-05', 'capabilities': {}}\n"
                "    elif m == 'notifications/initialized':\n"
                "        continue\n"
                "    elif m == 'resources/list':\n"
                "        res = {'resources': [{'uri': 'zan://spec', 'name': 'Spec'}]}\n"
                "    elif m == 'resources/read':\n"
                "        u = req.get('params', {}).get('uri', '')\n"
                "        res = {'contents': [{'uri': u, 'text': 'HTTP_RES:' + u}]}\n"
                "    elif m == 'prompts/list':\n"
                "        res = {'prompts': [{'name': 'triage', 'description': 'Triage issue'}]}\n"
                "    elif m == 'prompts/get':\n"
                "        p = req.get('params', {})\n"
                "        res = {'messages': [{'role': 'user', 'content': {'type': 'text', 'text': 'HTTP_PROMPT:' + p.get('name', '') + ':' + str(p.get('arguments', {}).get('id', ''))}}]}\n"
                "    else:\n"
                "        res = {}\n"
                "    sys.stdout.write(json.dumps({'jsonrpc': '2.0', 'id': rid, 'result': res}) + '\\n')\n"
                "    sys.stdout.flush()\n"
            )
        with open(os.path.join(repo_a, ".mcp.json"), "w", encoding="utf-8") as f:
            json.dump({"mcpServers": {"http-mock": {"command": sys.executable, "args": [mock_mcp]}}}, f)

        proc = subprocess.Popen(
            [BIN, "orch", "serve", "--repo", repo_a, "--repo", repo_b, "--timeout", "25"],
            cwd=ROOT,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
        )

        # Read startup JSON line (skipping optional [zan-webapp] dev log lines)
        startup = None
        last_json = None
        deadline = time.time() + 10.0
        while time.time() < deadline:
            line = proc.stdout.readline()
            if not line:
                break
            line = line.strip()
            if line.startswith("{"):
                try:
                    parsed = json.loads(line)
                    last_json = parsed
                    if '"rpcUrl"' in line or parsed.get("ok") is False:
                        startup = parsed
                        break
                except json.JSONDecodeError:
                    pass

        if startup and startup.get("ok") is False:
            err_msg = str(startup.get("error", ""))
            if "Failed to bind random loopback port" in err_msg and os.environ.get("ZAN_ALLOW_SANDBOX_SKIP") == "1":
                print("SKIP: loopback bind restricted by sandbox (" + err_msg + ")")
                return

        err_out = proc.stderr.read() if proc.poll() is not None else ""
        assert startup and startup.get("ok"), f"Failed to start headless RPC server: {startup or last_json} stderr={err_out}"
        rpc_url = startup["rpcUrl"]
        health_url = startup["healthUrl"]

        # 1. Health check
        health = http_get(health_url)
        assert health.strip() == "ready", f"Unexpected health response: {health}"

        # 2. orch_status
        st = rpc_call(rpc_url, "orch_status")
        assert st.get("ok") is True, f"orch_status failed: {st}"
        assert st.get("repoCount") == 2, f"Expected 2 repos, got: {st}"
        repo_ids = {r["name"]: r["id"] for r in st["repos"]}
        assert "repoA" in repo_ids and "repoB" in repo_ids, f"Missing repos: {repo_ids}"

        # 3. orch_git log via HTTP RPC
        glog = rpc_call(rpc_url, "orch_git", {"mode": "log", "repoId": "repoA", "limit": 3})
        assert glog.get("ok") is True and len(glog.get("commits", [])) >= 1, f"orch_git log failed: {glog}"

        # 4. orch_mcp_list + resources/read/prompts/get via HTTP RPC
        mcp = rpc_call(rpc_url, "orch_mcp_list")
        assert mcp.get("ok") is True, f"orch_mcp_list failed: {mcp}"
        m_res = rpc_call(rpc_url, "orch_mcp_resources", {"server": "http-mock"})
        assert m_res.get("ok") is True and m_res["result"]["resources"][0]["uri"] == "zan://spec", m_res
        m_read = rpc_call(rpc_url, "orch_mcp_read", {"server": "http-mock", "uri": "zan://spec"})
        assert m_read.get("ok") is True and m_read["result"]["contents"][0]["text"] == "HTTP_RES:zan://spec", m_read
        m_prm = rpc_call(rpc_url, "orch_mcp_prompts", {"server": "http-mock"})
        assert m_prm.get("ok") is True and m_prm["result"]["prompts"][0]["name"] == "triage", m_prm
        m_pget = rpc_call(rpc_url, "orch_mcp_prompt", {"server": "http-mock", "name": "triage", "arguments": {"id": "42"}})
        assert m_pget.get("ok") is True and m_pget["result"]["messages"][0]["content"]["text"] == "HTTP_PROMPT:triage:42", m_pget

        # 4b. orch_diff_report + requireCleanGit guard via HTTP RPC
        with open(os.path.join(repo_a, "a.txt"), "w", encoding="utf-8") as f:
            f.write("hello A\ndirty line\n")
        drep = rpc_call(rpc_url, "orch_diff_report", {"staged": False})
        assert drep.get("ok") is True and drep.get("dirtyRepos") == 1 and drep.get("totalChangedFiles") >= 1, drep
        drep_map = {r["projectName"]: r for r in drep.get("repos", [])}
        assert "a.txt" in drep_map["repoA"].get("diffStat", ""), drep_map["repoA"]

        rpc_call(rpc_url, "orch_plan_clear")
        add_cg = rpc_call(
            rpc_url,
            "orch_plan_add",
            {"id": "nCleanGuard", "repoId": "repoA", "title": "Guard", "probeCommand": "echo NO", "requireCleanGit": True},
        )
        assert add_cg.get("ok") is True, add_cg
        run_cg = rpc_call(rpc_url, "orch_run", {"all": True})
        assert run_cg.get("ok") is False and run_cg["results"][0]["state"] == "BLOCKED" and "requireCleanGit" in run_cg["results"][0]["error"], run_cg
        with open(os.path.join(repo_a, "a.txt"), "w", encoding="utf-8") as f:
            f.write("hello A\n")

        # 5. Build 2-wave cross-repo DAG (Wave 1: nA & nB in parallel; Wave 2: nMerge depends on both)
        rpc_call(rpc_url, "orch_plan_clear")
        add_a = rpc_call(
            rpc_url,
            "orch_plan_add",
            {
                "id": "nA",
                "repoId": "repoA",
                "title": "Parallel A",
                "probeCommand": "python3 -c \"import time; time.sleep(0.25); print('A_DONE')\"",
            },
        )
        add_b = rpc_call(
            rpc_url,
            "orch_plan_add",
            {
                "id": "nB",
                "repoId": "repoB",
                "title": "Parallel B",
                "probeCommand": "python3 -c \"import time; time.sleep(0.25); print('B_DONE')\"",
            },
        )
        add_m = rpc_call(
            rpc_url,
            "orch_plan_add",
            {
                "id": "nMerge",
                "repoId": "repoA",
                "title": "Downstream Verify",
                "dependsOn": ["nA", "nB"],
                "probeCommand": "echo MERGE_OK",
            },
        )
        assert add_a.get("ok") and add_b.get("ok") and add_m.get("ok"), (add_a, add_b, add_m)

        tick = rpc_call(rpc_url, "orch_tick")
        assert tick.get("ok") and tick.get("readyPlanNodeCount") == 2, f"Expected 2 ready nodes: {tick}"

        # 6. Execute all waves via HTTP RPC and verify parallel Wave 1 + sequential Wave 2
        run_res = rpc_call(rpc_url, "orch_run", {"all": True})
        assert run_res.get("ok") is True, f"orch_run failed: {run_res}"
        assert run_res.get("wavesExecuted") == 2, f"Expected 2 waves: {run_res}"
        assert run_res.get("succeededCount") == 3 and run_res.get("failedCount") == 0, f"Unexpected counts: {run_res}"
        assert run_res.get("parallelWaves") is True, f"Expected parallelWaves=true: {run_res}"
        assert run_res.get("maxWaveConcurrency") == 2, f"Expected maxWaveConcurrency=2: {run_res}"

        by_id = {r["id"]: r for r in run_res.get("results", [])}
        assert by_id["nA"]["wave"] == 1 and by_id["nB"]["wave"] == 1 and by_id["nMerge"]["wave"] == 2, by_id
        assert "A_DONE" in by_id["nA"]["output"] and "B_DONE" in by_id["nB"]["output"] and "MERGE_OK" in by_id["nMerge"]["output"], by_id

        # 6b. Verify persisted telemetry + orch_plan_remove + orch_plan_retry via HTTP RPC
        pst = rpc_call(rpc_url, "orch_plan_status")
        assert pst.get("ok") is True and pst.get("completedNodes") == 3, pst
        pnodes = {n["id"]: n for n in pst.get("nodes", [])}
        assert pnodes["nMerge"]["lastExitCode"] == 0 and pnodes["nMerge"]["lastRunAtMs"] > 0, pnodes["nMerge"]
        assert "MERGE_OK" in pnodes["nMerge"]["lastOutput"], pnodes["nMerge"]

        rm_rpc = rpc_call(rpc_url, "orch_plan_remove", {"id": "nA"})
        assert rm_rpc.get("ok") is True and rm_rpc.get("removed") == "nA" and rm_rpc.get("remaining") == 2, rm_rpc
        st_fail = rpc_call(rpc_url, "orch_plan_state", {"id": "nB", "state": "FAILED"})
        assert st_fail.get("ok") is True, st_fail
        rt_rpc = rpc_call(rpc_url, "orch_plan_retry")
        assert rt_rpc.get("ok") is True and rt_rpc.get("resetCount") == 1, rt_rpc

        # 6c. Per-node retry recovery & timeout enforcement via HTTP RPC
        rpc_call(rpc_url, "orch_plan_clear")
        flaky_flag = os.path.join(tmp, "http_flaky.txt")
        flaky_cmd = (
            f"{sys.executable} -c \"from pathlib import Path; import sys; "
            f"p=Path('{flaky_flag}'); "
            f"n=int(p.read_text())+1 if p.exists() else 1; p.write_text(str(n)); "
            f"print('HTTP_FLAKY_OK' if n>=2 else 'FAIL_1'); sys.exit(0 if n>=2 else 1)\""
        )
        add_flaky = rpc_call(
            rpc_url,
            "orch_plan_add",
            {"id": "nFlaky", "repoId": "repoA", "title": "Retry Node", "probeCommand": flaky_cmd, "maxRetries": 2, "timeoutMs": 5000},
        )
        assert add_flaky.get("ok") is True, add_flaky
        run_flaky = rpc_call(rpc_url, "orch_run", {"all": True})
        assert run_flaky.get("ok") is True and run_flaky["results"][0]["attempts"] == 2, run_flaky

        rpc_call(rpc_url, "orch_plan_clear")
        add_slow = rpc_call(
            rpc_url,
            "orch_plan_add",
            {"id": "nSlow", "repoId": "repoA", "title": "Timeout Node", "probeCommand": f"{sys.executable} -c \"import time; time.sleep(2)\"", "timeoutMs": 350},
        )
        assert add_slow.get("ok") is True, add_slow
        run_slow = rpc_call(rpc_url, "orch_run", {"all": True})
        assert run_slow.get("ok") is False and run_slow["failedCount"] == 1 and run_slow["results"][0]["state"] == "FAILED", run_slow

        # 6d. workingSubdir + continueOnError via HTTP RPC
        sub_dir = os.path.join(repo_b, "svc")
        os.makedirs(sub_dir, exist_ok=True)
        rpc_call(rpc_url, "orch_plan_clear")
        bad_sub = rpc_call(
            rpc_url, "orch_plan_add",
            {"id": "nBadSub", "repoId": "repoB", "title": "Bad Sub", "probeCommand": "pwd", "workingSubdir": "../outside"},
        )
        assert bad_sub.get("ok") is False, bad_sub
        add_sub = rpc_call(
            rpc_url, "orch_plan_add",
            {"id": "nSub", "repoId": "repoB", "title": "Subdir OK", "probeCommand": "pwd", "workingSubdir": "svc"},
        )
        add_soft = rpc_call(
            rpc_url, "orch_plan_add",
            {"id": "nSoft", "repoId": "repoA", "title": "Soft Fail", "probeCommand": "false", "continueOnError": True},
        )
        add_w2 = rpc_call(
            rpc_url, "orch_plan_add",
            {"id": "nW2", "repoId": "repoB", "title": "Wave2", "dependsOn": ["nSub"], "probeCommand": "echo HTTP_W2"},
        )
        assert add_sub.get("ok") and add_soft.get("ok") and add_w2.get("ok"), (add_sub, add_soft, add_w2)
        run_soft = rpc_call(rpc_url, "orch_run", {"all": True})
        assert run_soft.get("ok") is True and run_soft.get("wavesExecuted") == 2 and run_soft.get("softFailedCount") == 1, run_soft
        soft_map = {r["id"]: r for r in run_soft.get("results", [])}
        assert soft_map["nSub"]["output"].strip().endswith("/svc") and "HTTP_W2" in soft_map["nW2"]["output"], soft_map

        # 6e. orch_plan_inspect + orch_plan_export + orch_plan_import via HTTP RPC
        insp_rpc = rpc_call(rpc_url, "orch_plan_inspect", {"id": "nSub"})
        assert insp_rpc.get("ok") is True and insp_rpc.get("repoMounted") is True, insp_rpc
        assert len(insp_rpc.get("downstream", [])) == 1 and insp_rpc["downstream"][0]["id"] == "nW2", insp_rpc
        exp_rpc = rpc_call(rpc_url, "orch_plan_export", {"includeState": False})
        assert exp_rpc.get("ok") is True and exp_rpc.get("totalNodes") == 3, exp_rpc
        assert all(n.get("state") == "PENDING" for n in exp_rpc.get("nodes", [])), exp_rpc

        rpc_call(rpc_url, "orch_plan_clear")
        imp_rpc = rpc_call(rpc_url, "orch_plan_import", {"plan": exp_rpc, "replace": True, "resetState": True})
        assert imp_rpc.get("ok") is True and imp_rpc.get("importedCount") == 3 and imp_rpc.get("totalNodes") == 3, imp_rpc
        imp_cyc = rpc_call(
            rpc_url,
            "orch_plan_import",
            {"nodes": [{"id": "c1", "repoId": "repoA", "dependsOn": ["c2"]}, {"id": "c2", "repoId": "repoB", "dependsOn": ["c1"]}], "replace": True},
        )
        assert imp_cyc.get("ok") is False, imp_cyc

        # 6f. orch_plan_rerun + orch_plan_history + orch_plan_compare + orch_plan_history_clear via HTTP RPC
        rerun_rpc = rpc_call(rpc_url, "orch_plan_rerun", {"id": "nSub"})
        assert rerun_rpc.get("ok") is True and rerun_rpc.get("rerunNodeId") == "nSub" and rerun_rpc.get("executedCount") == 1, rerun_rpc
        assert rerun_rpc.get("runId", "") != "" and "/svc" in rerun_rpc.get("result", {}).get("output", ""), rerun_rpc

        # 6f-2. orch_plan_resume resets FAILED node and executes downstream wave in one call
        rpc_call(rpc_url, "orch_plan_clear")
        rpc_call(rpc_url, "orch_plan_add", {"id": "rA", "repoId": "repoA", "title": "Failed root", "probeCommand": "echo RES_ROOT"})
        rpc_call(rpc_url, "orch_plan_add", {"id": "rB", "repoId": "repoB", "title": "Downstream", "dependsOn": ["rA"], "probeCommand": "echo RES_DOWN"})
        rpc_call(rpc_url, "orch_plan_state", {"id": "rA", "state": "FAILED"})
        res_rpc = rpc_call(rpc_url, "orch_plan_resume", {"all": True})
        assert res_rpc.get("ok") is True and res_rpc.get("resumedCount") == 1 and res_rpc.get("resumedNodeIds") == ["rA"], res_rpc
        assert res_rpc.get("succeededCount") == 2 and res_rpc.get("wavesExecuted") == 2, res_rpc

        # 6f-3. orch_plan_run_target executes only target closure, leaving unrelated node PENDING
        rpc_call(rpc_url, "orch_plan_clear")
        rpc_call(rpc_url, "orch_plan_add", {"id": "tDep", "repoId": "repoA", "title": "Dep", "probeCommand": "echo TDEP"})
        rpc_call(rpc_url, "orch_plan_add", {"id": "tGoal", "repoId": "repoB", "title": "Goal", "dependsOn": ["tDep"], "probeCommand": "echo TGOAL"})
        rpc_call(rpc_url, "orch_plan_add", {"id": "tOther", "repoId": "repoA", "title": "Other", "probeCommand": "echo TOTHER"})
        tgt_rpc = rpc_call(rpc_url, "orch_plan_run_target", {"id": "tGoal"})
        assert tgt_rpc.get("ok") is True and tgt_rpc.get("targetNodeId") == "tGoal", tgt_rpc
        assert set(tgt_rpc.get("closureNodeIds", [])) == {"tDep", "tGoal"} and tgt_rpc.get("succeededCount") == 2, tgt_rpc
        t_states = {n["id"]: n["state"] for n in tgt_rpc.get("plan", {}).get("nodes", [])}
        assert t_states.get("tOther") == "PENDING", t_states

        # 6f-4. orch_plan_validate static pre-flight audit via HTTP RPC
        val_rpc_ok = rpc_call(rpc_url, "orch_plan_validate")
        assert val_rpc_ok.get("ok") is True and val_rpc_ok.get("valid") is True and val_rpc_ok.get("errorCount") == 0, val_rpc_ok
        rpc_call(rpc_url, "orch_plan_add", {"id": "vBad", "repoId": "missing_repo", "title": "Bad", "dependsOn": ["missing_node"]})
        val_rpc_bad = rpc_call(rpc_url, "orch_plan_validate")
        assert val_rpc_bad.get("ok") is True and val_rpc_bad.get("valid") is False and val_rpc_bad.get("errorCount", 0) >= 2, val_rpc_bad
        rpc_call(rpc_url, "orch_plan_remove", {"id": "vBad"})

        # 6f-5. orch_plan_update in-place patch & cycle rejection via HTTP RPC
        upd_rpc = rpc_call(rpc_url, "orch_plan_update", {"id": "tDep", "title": "Dep Updated", "maxRetries": 2, "timeoutMs": 6000})
        assert upd_rpc.get("ok") is True and upd_rpc["node"]["title"] == "Dep Updated" and upd_rpc["node"]["maxRetries"] == 2, upd_rpc
        assert upd_rpc["node"]["state"] == "COMPLETED", upd_rpc
        upd_cyc_rpc = rpc_call(rpc_url, "orch_plan_update", {"id": "tDep", "dependsOn": ["tGoal"]})
        assert upd_cyc_rpc.get("ok") is False, upd_cyc_rpc

        # 6f-7. orch_plan_edges add/cycle-rollback/remove via HTTP RPC
        e_add = rpc_call(rpc_url, "orch_plan_edges", {"id": "tOther", "add": ["tDep"]})
        assert e_add.get("ok") is True and "tDep" in e_add.get("dependsOn", []), e_add
        e_cyc = rpc_call(rpc_url, "orch_plan_edges", {"id": "tDep", "add": ["tOther"]})
        assert e_cyc.get("ok") is False, e_cyc
        e_rm = rpc_call(rpc_url, "orch_plan_edges", {"id": "tOther", "remove": ["tDep"]})
        assert e_rm.get("ok") is True and "tDep" not in e_rm.get("dependsOn", []), e_rm

        # 6f-8. orch_plan_batch_state via HTTP RPC
        bs_rpc = rpc_call(rpc_url, "orch_plan_batch_state", {"ids": ["tDep", "tGoal", "tNoSuch"], "state": "READY"})
        assert bs_rpc.get("ok") is True and bs_rpc.get("updatedCount") == 2 and bs_rpc.get("missingIds") == ["tNoSuch"], bs_rpc
        bs_bad_rpc = rpc_call(rpc_url, "orch_plan_batch_state", {"ids": ["tDep"], "state": "NOPE"})
        assert bs_bad_rpc.get("ok") is False, bs_bad_rpc
        bs_back = rpc_call(rpc_url, "orch_plan_batch_state", {"ids": ["tDep", "tGoal"], "state": "COMPLETED"})
        assert bs_back.get("ok") is True and bs_back.get("updatedCount") == 2, bs_back

        # 6f-9. orch_plan_batch_remove via HTTP RPC
        rpc_call(rpc_url, "orch_plan_add", {"id": "tTmp", "repoId": "repoA", "title": "Temp Node"})
        br_rpc = rpc_call(rpc_url, "orch_plan_batch_remove", {"ids": ["tTmp", "tMissing"]})
        assert br_rpc.get("ok") is True and br_rpc.get("removedCount") == 1 and br_rpc.get("missingIds") == ["tMissing"], br_rpc

        # 6f-6. orch_plan_summary aggregated report via HTTP RPC
        sum_rpc = rpc_call(rpc_url, "orch_plan_summary")
        assert sum_rpc.get("ok") is True and sum_rpc.get("totalNodes") == 3 and sum_rpc.get("completedNodes") == 2, sum_rpc
        assert len(sum_rpc.get("byRepo", [])) == 2 and "跨仓 DAG 执行摘要" in sum_rpc.get("markdown", ""), sum_rpc

        hist_rpc = rpc_call(rpc_url, "orch_plan_history", {"limit": 10})
        assert hist_rpc.get("ok") is True and hist_rpc.get("returnedCount", 0) >= 2, hist_rpc
        cmp_rpc = rpc_call(rpc_url, "orch_plan_compare", {})
        assert cmp_rpc.get("ok") is True and "diffs" in cmp_rpc and cmp_rpc.get("runIdA") != cmp_rpc.get("runIdB"), cmp_rpc
        clr_hist_rpc = rpc_call(rpc_url, "orch_plan_history_clear")
        assert clr_hist_rpc.get("ok") is True and clr_hist_rpc.get("cleared") is True, clr_hist_rpc
        hist_after = rpc_call(rpc_url, "orch_plan_history", {"limit": 10})
        assert hist_after.get("ok") is True and hist_after.get("returnedCount") == 0, hist_after

        # 7. DevStandards & ProjectSpec CRUD + clarify validation via HTTP RPC
        std_def = rpc_call(rpc_url, "get_dev_standards")
        assert std_def.get("ok") is True and std_def.get("customized") is False, std_def
        assert "Zan 总纲" in std_def.get("content", "") and "数据库" in std_def.get("content", ""), std_def

        std_save = rpc_call(rpc_url, "save_dev_standards", {"content": "# Custom Standards\n- Always use 4-byte IDs."})
        assert std_save.get("ok") is True and std_save.get("customized") is True, std_save
        std_custom = rpc_call(rpc_url, "get_dev_standards")
        assert std_custom.get("ok") is True and std_custom.get("customized") is True and "4-byte IDs" in std_custom.get("content", ""), std_custom

        std_reset = rpc_call(rpc_url, "reset_dev_standards")
        assert std_reset.get("ok") is True and std_reset.get("customized") is False and "Zan 总纲" in std_reset.get("content", ""), std_reset

        spec_empty = rpc_call(rpc_url, "get_project_spec")
        assert spec_empty.get("ok") is True and spec_empty.get("exists") is False, spec_empty
        spec_save = rpc_call(rpc_url, "save_project_spec", {"content": "# Spec\n## Acceptance\n- Must pass zan_test"})
        assert spec_save.get("ok") is True and spec_save.get("exists") is True, spec_save
        spec_read = rpc_call(rpc_url, "get_project_spec")
        assert spec_read.get("ok") is True and spec_read.get("exists") is True and "zan_test" in spec_read.get("content", ""), spec_read
        spec_clr = rpc_call(rpc_url, "clear_project_spec")
        assert spec_clr.get("ok") is True and spec_clr.get("exists") is False, spec_clr

        clar_bad = rpc_call(rpc_url, "clarify_project_requirement", {"requirement": ""})
        assert clar_bad.get("ok") is False, clar_bad

        # 8. Clear plan
        clr = rpc_call(rpc_url, "orch_plan_clear")
        assert clr.get("ok") is True and clr.get("cleared") is True, clr

        print("ORCH HTTP RPC & PARALLEL WAVE E2E VERIFICATION PASSED!")
    finally:
        if proc is not None and proc.poll() is None:
            proc.terminate()
            try:
                proc.wait(timeout=3)
            except subprocess.TimeoutExpired:
                proc.kill()
        shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    main()
