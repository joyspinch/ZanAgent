"""End-to-end verification for newly added ZanAgent capabilities:
1. LLM tool schemas for Git write/blame, ProjectMemory, and TerminalSession
2. GitBridge.Write (branches, stage, unstage, commit, blame, checkout, stash + security guards)
3. ProjectMemory (.zan/project-memory.json save, list, search, update, delete)
4. TerminalSessionService (term_exec stdout, exitCode, cwd tracking)
"""
import json
import os
import subprocess
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BIN = ROOT / "bin" / ("ZanAgent.exe" if os.name == "nt" else "ZanAgent")


def run_tool(tool_name: str, payload: dict, repo_dir: Path, expect_ok: bool = True):
    proc = subprocess.run(
        [str(BIN), "orch", "tools", "call", tool_name, json.dumps(payload, ensure_ascii=False), "--repo", str(repo_dir)],
        cwd=ROOT,
        text=True,
        capture_output=True,
        timeout=25,
    )
    out = proc.stdout.strip()
    if not out:
        raise AssertionError(f"Empty output for {tool_name}: rc={proc.returncode}, stderr={proc.stderr}")
    data = json.loads(out)
    if expect_ok and not data.get("ok", False):
        raise AssertionError(f"Tool {tool_name} failed unexpectedly: {data}")
    if not expect_ok and data.get("ok", False):
        raise AssertionError(f"Tool {tool_name} succeeded unexpectedly: {data}")
    return data


def init_git_repo(repo_dir: Path):
    repo_dir.mkdir(parents=True, exist_ok=True)
    subprocess.run(["git", "init", "-b", "main"], cwd=repo_dir, check=True, capture_output=True)
    subprocess.run(["git", "config", "user.email", "dev@zan.local"], cwd=repo_dir, check=True, capture_output=True)
    subprocess.run(["git", "config", "user.name", "ZanDev"], cwd=repo_dir, check=True, capture_output=True)
    (repo_dir / ".gitignore").write_text(".zan/\n", encoding="utf-8")
    (repo_dir / "README.md").write_text("# Demo\nline two\n", encoding="utf-8")
    subprocess.run(["git", "add", "."], cwd=repo_dir, check=True, capture_output=True)
    subprocess.run(["git", "commit", "-m", "initial commit"], cwd=repo_dir, check=True, capture_output=True)


def main():
    assert BIN.is_file(), f"ZanAgent binary not found: {BIN}"
    with tempfile.TemporaryDirectory(prefix="zan_dev_caps_") as tmp:
        repo = Path(tmp) / "demo_repo"
        init_git_repo(repo)
        (repo / "sub").mkdir()

        # 1. Verify all 12 new tools are exposed in LLM tool schemas
        schema_proc = subprocess.run(
            [str(BIN), "orch", "tools", "schema", "general", "--repo", str(repo)],
            cwd=ROOT,
            text=True,
            capture_output=True,
            timeout=20,
            check=True,
        )
        schemas = json.loads(schema_proc.stdout.strip())
        schema_names = {item["function"]["name"] for item in schemas}
        expected_new = {
            "git_branches", "git_blame", "git_stage", "git_unstage",
            "git_commit", "git_checkout", "git_stash",
            "memory_list", "memory_search", "memory_save", "memory_delete",
            "term_exec",
        }
        missing = expected_new - schema_names
        assert not missing, f"Missing newly added tool schemas: {missing}"

        # 2. Git write & blame E2E
        br = run_tool("git_branches", {}, repo)
        branch_names = [b["name"] for b in br["branches"]]
        assert br["current"] == "main" and "main" in branch_names

        (repo / "notes.txt").write_text("alpha\nbeta\ngamma\n", encoding="utf-8")
        st = run_tool("git_stage", {"paths": ["notes.txt"]}, repo)
        assert st["ok"] is True

        unst = run_tool("git_unstage", {"paths": ["notes.txt"]}, repo)
        assert unst["ok"] is True

        run_tool("git_stage", {"paths": ["notes.txt"]}, repo)
        cm = run_tool("git_commit", {"message": "feat: add notes"}, repo)
        assert cm["ok"] is True and "feat: add notes" in cm.get("output", "")

        bl = run_tool("git_blame", {"path": "notes.txt", "startLine": 1, "endLine": 3}, repo)
        assert bl["ok"] is True and bl["count"] == 3
        assert bl["lines"][0]["author"] == "ZanDev" and bl["lines"][0]["code"] == "alpha"

        co = run_tool("git_checkout", {"branch": "feat/dev-caps", "create": True}, repo)
        assert co["ok"] is True and co["branch"] == "feat/dev-caps"
        br2 = run_tool("git_branches", {}, repo)
        assert br2["current"] == "feat/dev-caps"

        (repo / "notes.txt").write_text("alpha\nbeta\ngamma\ndelta\n", encoding="utf-8")
        sp = run_tool("git_stash", {"action": "push", "message": "wip-delta"}, repo)
        assert sp["ok"] is True
        sl = run_tool("git_stash", {"action": "list"}, repo)
        assert sl["ok"] is True and "wip-delta" in sl.get("output", "")
        spop = run_tool("git_stash", {"action": "pop"}, repo)
        assert spop["ok"] is True
        assert "delta" in (repo / "notes.txt").read_text(encoding="utf-8")

        # Security guards
        run_tool("git_stage", {"paths": ["../escape.txt"]}, repo, expect_ok=False)
        run_tool("git_blame", {"path": "../escape.txt"}, repo, expect_ok=False)
        run_tool("git_checkout", {"branch": "--force"}, repo, expect_ok=False)

        # 3. Cross-session ProjectMemory E2E
        m1 = run_tool("memory_save", {
            "category": "architecture",
            "title": "JSON Storage Convention",
            "content": "Store project-scoped metadata inside .zan/ using atomic temp+rename.",
            "tags": ["storage", "zan"],
        }, repo)
        assert m1["ok"] is True and m1["item"]["id"]
        m1_id = m1["item"]["id"]

        m2 = run_tool("memory_save", {
            "category": "pitfall",
            "title": "Nullable Guard S0203",
            "content": "Always check null before dereferencing JsonValue from Get().",
            "tags": ["compiler", "null-safety"],
        }, repo)
        assert m2["ok"] is True

        mem_file = repo / ".zan" / "project-memory.json"
        assert mem_file.is_file(), "Expected .zan/project-memory.json to be persisted"

        ml_all = run_tool("memory_list", {}, repo)
        assert ml_all["count"] == 2

        ml_cat = run_tool("memory_list", {"category": "pitfall"}, repo)
        assert ml_cat["count"] == 1 and ml_cat["items"][0]["title"] == "Nullable Guard S0203"

        ms = run_tool("memory_search", {"query": "atomic"}, repo)
        assert ms["count"] == 1 and ms["items"][0]["id"] == m1_id

        # Update existing entry by id
        m1_upd = run_tool("memory_save", {
            "id": m1_id,
            "category": "architecture",
            "title": "JSON Storage Convention",
            "content": "Atomic temp+rename inside .zan/ (v2).",
            "tags": ["storage"],
        }, repo)
        assert m1_upd["ok"] is True and m1_upd["updated"] is True
        assert run_tool("memory_list", {}, repo)["count"] == 2

        md = run_tool("memory_delete", {"id": m1_id}, repo)
        assert md["ok"] is True and md["deleted"] == m1_id
        assert run_tool("memory_list", {}, repo)["count"] == 1

        # 4. TerminalSessionService E2E
        t1 = run_tool("term_exec", {"command": "echo HELLO_TERM"}, repo)
        assert t1["ok"] is True and t1["exitCode"] == 0 and "HELLO_TERM" in t1["stdout"]

        t2 = run_tool("term_exec", {"command": "cd sub && pwd"}, repo)
        assert t2["ok"] is True and t2["exitCode"] == 0
        assert t2["cwd"].rstrip("/").endswith("/sub")
        assert t2["stdout"].strip().endswith("/sub")

        t2b = run_tool("term_exec", {"command": "cd sub"}, repo)
        assert t2b["ok"] is True and t2b["exitCode"] == 0
        assert t2b["cwd"].rstrip("/").endswith("/sub")

        t3 = run_tool("term_exec", {"command": "exit 7"}, repo, expect_ok=False)
        assert t3["ok"] is False and t3["exitCode"] == 7

    print("DEV CAPABILITIES (GIT-WRITE / MEMORY / TERMINAL / SCHEMAS) E2E PASSED!")


if __name__ == "__main__":
    main()
