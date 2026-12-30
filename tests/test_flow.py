"""Runs the whole flow against a fake gateway, a fake `gh` and a real local git remote."""
import json
import os
import re
import stat
import subprocess
import sys
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).parents[1]))
from baton.cli import main
from baton.core import load_config
from baton.stages import AREAS, plan_errors, waves
from baton.repo import Toolbox, clean_env, diff_lines, run_command

ROOT = Path(__file__).parents[1]
IDEA = "Thêm hàm trừ hai số vào calc"


def ask(text="Số âm?", blocking=False):
    return {"question": text, "why": "w", "options": ["Cho phép", "Cấm"], "recommended": "Cho phép", "blocking": blocking}


def ba(covers=("FR-01",), blocking=False, quote="hàm trừ hai số"):
    return json.dumps({"title": "Phép trừ", "summary": "Thêm sub", "actors": ["Dev"], "in_scope": ["sub"], "out_of_scope": [],
        "rules": [{"id": "R-01", "text": "trừ", "quote": quote}],
        "requirements": [{"id": "FR-01", "kind": "functional", "text": "sub(a,b) trả a-b", "rules": ["R-01"]}],
        "stories": [{"id": "US-01", "as_a": "dev", "i_want": "trừ", "so_that": "tính", "acceptance": ["Given 3,2 When sub Then 1"], "covers": list(covers)}],
        "questions": [ask(blocking=blocking)]})


SA = json.dumps({"overview": "o", "decisions": [], "components": [{"name": "calc", "change": "sub", "covers": ["FR-01"]}], "data_changes": [], "api": [],
    "flow": "f", "risks": [], "questions": []})


def task(n, file="calc.py", after=()):
    return {"id": f"T-0{n}", "title": f"Task {n}", "description": "d", "files": [file], "covers": ["FR-01"], "depends_on": list(after), "done_when": ["x"]}


def plan(*tasks):
    return json.dumps({"summary": "p", "tasks": list(tasks or [task(1)])})


def finding(title, owner="author", **more):
    return {"kind": "blind_spot", "refs": ["FR-01"], "title": title, "detail": "d", "blocking": False, "owner": owner, **(ask(title) if owner == "user" else {}), **more}


def clean(stage, *findings):
    return json.dumps({"summary": "ok", "checked": [{"area": a, "note": "đã xem"} for a in AREAS[stage]], "findings": list(findings)}, ensure_ascii=False)


def review(sev, status="met", line=4):
    return "```json\n" + json.dumps({"summary": "s", "coverage": [{"id": "FR-01", "status": status, "evidence": "calc.py"}],
        "findings": [{"severity": sev, "file": "calc.py", "line": line, "title": "t", "detail": "d", "suggestion": "g"}]}) + "\n```"


def tool(name, **args):
    return {"content": None, "tool_calls": [{"id": name, "type": "function", "function": {"name": name, "arguments": json.dumps(args)}}]}


ADD = "def add(a, b):\n    return a + b\n"
BAD, GOOD = ADD + "def sub(a, b):\n    return a + b\n", ADD + "def sub(a, b):\n    return a - b\n"
CHECK = f'"{sys.executable}" -B check.py'

GH = r'''import json, os, sys
a = sys.argv[1:]; d = os.environ["FAKE_GH"]; f = os.path.join(d, "pr.json")
if a[:2] == ["pr", "list"]: print(open(f).read() if os.path.exists(f) else "[]")
elif a[:2] == ["pr", "create"]:
    json.dump({"args": a, "body": sys.stdin.read()}, open(os.path.join(d, "create.json"), "w"))
    open(f, "w").write('[{"number": 7, "url": "https://x/pull/7"}]')
elif a[0] == "api": open(os.path.join(d, "review.json"), "w").write(sys.stdin.read())
else: sys.exit("unexpected " + " ".join(a))
'''


class Flow(unittest.TestCase):
    def setUp(self):
        t = tempfile.TemporaryDirectory()
        self.addCleanup(t.cleanup)
        self.dir = Path(t.name)
        self.repo = self.dir / "repo"
        sh = lambda *a, cwd=self.repo: subprocess.run(a, cwd=cwd, check=True, capture_output=True, text=True).stdout
        self.sh = sh
        sh("git", "init", "-q", "--bare", "-b", "main", str(self.dir / "remote.git"), cwd=self.dir)
        sh("git", "clone", "-q", str(self.dir / "remote.git"), str(self.repo), cwd=self.dir)
        sh("git", "config", "user.email", "t@t")
        sh("git", "config", "user.name", "t")
        (self.repo / "calc.py").write_text(ADD)
        (self.repo / "check.py").write_text("import calc\nassert not hasattr(calc, 'sub') or calc.sub(3, 2) == 1, 'sub sai'\n")
        sh("git", "add", ".")
        sh("git", "commit", "-qm", "init")
        sh("git", "push", "-q", "origin", "HEAD:main")
        self.main_sha = sh("git", "rev-parse", "HEAD")
        (self.dir / "bin").mkdir()
        (self.dir / "bin" / "gh.py").write_text(GH)
        gh = self.dir / "bin" / "gh"
        gh.write_text(f'#!/bin/sh\nexec "{sys.executable}" "{self.dir}/bin/gh.py" "$@"\n')
        gh.chmod(gh.stat().st_mode | stat.S_IEXEC)
        self.script, self.seen = {}, []
        test = self

        class H(BaseHTTPRequestHandler):
            def do_POST(self):
                body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                test.seen.append(body)
                script = test.script.get(body["model"])
                if script is None:  # the steps a test does not care about: a clean audit and a plan of one task
                    script = [plan() if body["model"] == "pm" else clean("ba" if AREAS["ba"][0] in body["messages"][1]["content"] else "sa")]
                item = script(body) if callable(script) else script.pop(0)
                if isinstance(item, int):
                    self.send_response(item); self.end_headers(); return
                msg = item if isinstance(item, dict) else {"content": item}
                out = json.dumps({"choices": [{"message": {"role": "assistant", **msg}, "finish_reason": "stop"}], "usage": {"total_tokens": 10}}).encode()
                self.send_response(200); self.end_headers(); self.wfile.write(out)

            def log_message(self, *a): pass

        srv = ThreadingHTTPServer(("127.0.0.1", 0), H)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        self.addCleanup(srv.server_close)
        self.addCleanup(srv.shutdown)
        self.cfg = self.dir / "flow.toml"
        self.cfg.write_text(f'''skills_dir = {json.dumps(str(ROOT / "skills"))}
[gateway]
base_url = "http://127.0.0.1:{srv.server_port}/v1"
retry_seconds = 0
[models]
ba = "ba"
sa = "sa"
dev = "dev"
reviewer = "rev"
auditor = "audit"
pm = "pm"
[project]
checks = [{json.dumps(CHECK)}]
''')
        env = mock.patch.dict(os.environ, {"AI_GATEWAY_KEY": "k", "FAKE_GH": str(self.dir), "PATH": f"{self.dir}/bin{os.pathsep}{os.environ['PATH']}"})
        env.start()
        self.addCleanup(env.stop)

    def cli(self, *args):
        return main(["--config", str(self.cfg), "--runs", str(self.dir / "runs"), *args])

    def new(self, *extra):
        return self.cli("new", IDEA, "--repo", str(self.repo), "--slug", "sub", *extra)

    def state(self):
        return json.loads((self.dir / "runs/sub/state.json").read_text(encoding="utf-8"))

    def test_full_flow_with_repairs(self):
        self.script = {
            "ba": [503, ba(covers=["FR-09"]), ba(quote="câu bịa"), ba()],
            "sa": [tool("read_file", path="calc.py"), SA], "pm": [plan(task(1, after=["T-01"])), plan()],
            "dev": [tool("write_file", path="calc.py", content=BAD), "xong",
                    tool("write_file", path="calc.py", content=GOOD), "đã sửa",
                    tool("replace_in_file", path="calc.py", old="a - b", new="a - b  # trừ"), "đã sửa theo review"],
            "rev": [review("blocking"), review("nit", line=4)],
        }
        self.assertEqual(self.new(), 0)
        self.assertFalse(any(self.script.values()), "every scripted answer was used")
        created = json.loads((self.dir / "create.json").read_text())
        self.assertNotIn("--draft", created["args"])
        self.assertIn("| FR-01 |", created["body"])
        posted = json.loads((self.dir / "review.json").read_text())
        self.assertEqual(posted["event"], "COMMENT")
        self.assertEqual([(c["path"], c["line"]) for c in posted["comments"]], [("calc.py", 4)])
        self.assertEqual(self.sh("git", "ls-remote", "origin", "main").split()[0], self.main_sha.strip())
        self.assertEqual(self.sh("git", "ls-remote", "origin", "feature/sub").split()[0], posted["commit_id"])
        self.assertEqual(self.sh("git", "status", "--porcelain"), "")
        self.assertIn("sub sai", json.dumps(self.seen, ensure_ascii=False))
        log = self.sh("git", "log", "--format=%s", "main..feature/sub")
        self.assertEqual(len([x for x in log.splitlines() if not x.startswith("docs")]), 2)

    def test_blocking_question_then_note(self):
        self.script = {"ba": [ba(blocking=True), ba(quote="chỉ cho số âm nhỏ")], "sa": [SA],
                       "dev": [tool("write_file", path="calc.py", content=GOOD), "xong"], "rev": [review("nit", line=99)]}
        self.assertEqual(self.new(), 0)
        self.assertEqual(self.state()["waiting"], "ba")
        self.assertEqual(self.cli("continue", "sub", "--note", "Q-01: Chỉ cho số âm nhỏ"), 0)
        self.assertEqual(self.state()["stage"], "done")
        posted = json.loads((self.dir / "review.json").read_text())
        self.assertEqual(posted["comments"], [])
        self.assertIn("calc.py", posted["body"])
        self.assertEqual([(q["status"], q["answer"]) for q in self.state()["questions"]], [("answered", "Chỉ cho số âm nhỏ")])
        self.assertNotIn("Số âm?", json.loads((self.dir / "create.json").read_text())["body"], "answered questions need no confirmation")

    def test_audit_sends_work_back_and_asks_the_person(self):
        asked = finding("Ai được dùng?", "user", blocking=True)
        self.script = {"ba": [ba(), ba(), ba(quote="chỉ admin")], "sa": [SA], "dev": [tool("write_file", path="calc.py", content=GOOD), "x"], "rev": [review("nit")],
                       "audit": ['{"summary": "ok", "checked": [], "findings": []}', clean("ba", finding("Thiếu đường lỗi")), clean("ba", asked), clean("ba"), clean("sa")]}
        self.assertEqual(self.new(), 0)
        state = self.state()
        self.assertEqual((state["waiting"], state["audit"]["ba"]["fixed"], state["audit"]["ba"]["open"]), ("ba", ["Thiếu đường lỗi"], []))
        self.assertEqual([(q["id"], q["status"]) for q in state["questions"]], [("Q-01", "open"), ("Q-02", "open")])
        self.assertIn("checked thiếu", json.dumps(self.seen, ensure_ascii=False))
        self.assertEqual(self.cli("continue", "sub", "--note", "Q-02: Chỉ admin\nviết ngắn hơn"), 0)
        state = self.state()
        self.assertEqual(state["notes_ba"], ["viết ngắn hơn"])
        self.assertEqual([q["status"] for q in state["questions"]], ["assumed", "answered"])
        srs = self.sh("git", "show", "feature/sub:docs/features/sub/01-srs.md")
        self.assertIn("chưa ai xác nhận", srs)
        self.assertNotIn("chờ bạn trả lời", srs)
        self.assertIn("Số âm?", json.loads((self.dir / "create.json").read_text())["body"])

    def test_author_finding_that_stays_blocking_stops_the_flow(self):
        bad = clean("ba", finding("Mâu thuẫn", blocking=True))
        self.script = {"ba": [ba(), ba()], "audit": [bad, bad]}
        self.assertEqual(self.new(), 0)
        self.assertEqual(self.state()["waiting"], "ba")

    def test_independent_tasks_run_at_the_same_time(self):
        together, order, lock = threading.Barrier(2, timeout=10), [], threading.Lock()

        def dev(body):
            n = re.search(r'"id": "T-0(\d)"', body["messages"][1]["content"])[1]
            if len(body["messages"]) > 2:
                return "xong"
            with lock:
                order.append(n)
            if n in "23":
                together.wait()  # breaks unless both are in flight
            return tool("write_file", path="calc.py" if n in "14" else f"m{n}.py", content=GOOD + ("# 4\n" if n == "4" else ""))

        self.script = {"ba": [ba()], "sa": [SA], "dev": dev, "rev": [review("nit")],
                       "pm": [plan(task(1), task(2, "m2.py", ["T-01"]), task(3, "m3.py", ["T-01"]), task(4, "calc.py", ["T-02", "T-03"]))]}
        self.assertEqual(self.new(), 0)
        self.assertEqual((order[0], sorted(order[1:3]), order[3]), ("1", ["2", "3"], "4"))
        self.assertEqual({s["status"] for s in self.state()["task_state"].values()}, {"done"})
        self.assertLessEqual({"m2.py", "m3.py"}, set(self.sh("git", "ls-tree", "-r", "--name-only", "feature/sub").split()))
        self.assertEqual(len(self.sh("git", "worktree", "list").splitlines()), 2, "worktrees of single tasks are removed")

    def test_clash_between_parallel_tasks_is_redone(self):
        together, runs = threading.Barrier(2, timeout=10), []

        def dev(body):
            n = re.search(r'"id": "T-0(\d)"', body["messages"][1]["content"])[1]
            if len(body["messages"]) > 2:
                return "xong"
            runs.append(n)
            if len(runs) <= 2:
                together.wait()
            return tool("write_file", path="shared.py", content=f"x = {n}\n")  # neither plan entry mentions this file

        self.script = {"ba": [ba()], "sa": [SA], "dev": dev, "rev": [review("nit")], "pm": [plan(task(1, "a.py"), task(2, "b.py"))]}
        self.assertEqual(self.new(), 0)
        self.assertEqual(len(runs), 3)
        self.assertEqual({s["status"] for s in self.state()["task_state"].values()}, {"done"})

    def test_failed_parallel_task_keeps_the_finished_one(self):
        def dev(body):
            n = re.search(r'"id": "T-0(\d)"', body["messages"][1]["content"])[1]
            if n == "2" and fail:
                return 400
            return "xong" if len(body["messages"]) > 2 else tool("write_file", path=f"m{n}.py", content="x = 1\n")

        fail = [1]
        self.script = {"ba": [ba()], "sa": [SA], "dev": dev, "rev": [review("nit")], "pm": [plan(task(1, "m1.py"), task(2, "m2.py"))]}
        self.assertEqual(self.new(), 1)
        self.assertEqual({k: v["status"] for k, v in self.state()["task_state"].items()}, {"T-01": "done", "T-02": "failed"})
        fail.clear()
        self.assertEqual(self.cli("continue", "sub"), 0)
        self.assertEqual(self.state()["stage"], "done")

    def test_plan_rules(self):
        self.assertIn("vòng lặp", plan_errors([task(1, "a", ["T-02"]), task(2, "b", ["T-01"])], {"FR-01"}, 9)[0])
        self.assertIn("cùng sửa", plan_errors([task(1, "A.py"), task(2, "./a.py")], {"FR-01"}, 9)[0])
        self.assertIn("không tồn tại", plan_errors([task(1, "a", ["T-07"])], {"FR-01"}, 9)[0])
        ok = [task(3, "a", ["T-02"]), task(1, "a"), task(2, "b", ["T-01"]), task(4, "c", ["T-01"])]
        self.assertEqual(plan_errors(ok, {"FR-01"}, 9), [])
        self.assertEqual([[t["id"] for t in w] for w in waves(ok)], [["T-01"], ["T-02", "T-04"], ["T-03"]])

    def test_pause_after_each_document(self):
        self.script = {"ba": [ba()], "sa": [SA], "dev": [tool("write_file", path="calc.py", content=GOOD), "x"], "rev": [review("nit")]}
        self.new("--pause")
        self.assertEqual(self.state()["waiting"], "ba")
        self.cli("continue", "sub")
        self.assertEqual(self.state()["waiting"], "sa")
        self.cli("continue", "sub")
        self.assertEqual(self.state()["waiting"], "plan")
        self.cli("continue", "sub")
        self.assertEqual(self.state()["stage"], "done")

    def test_unresolved_review_gives_draft(self):
        edit = lambda i: [tool("write_file", path="calc.py", content=GOOD + f"# {i}\n"), "x"]
        self.script = {"ba": [ba()], "sa": [SA], "dev": edit(0) + edit(1) + edit(2), "rev": [review("nit", "missing")] * 3}
        self.assertEqual(self.new(), 0)
        self.assertIn("--draft", json.loads((self.dir / "create.json").read_text())["args"])

    def test_failure_in_dev_resumes(self):
        self.script = {"ba": [ba()], "sa": [SA], "dev": [tool("write_file", path="junk.py", content="x"), 400], "rev": [review("nit")]}
        self.assertEqual(self.new(), 1)
        self.script["dev"] = [tool("write_file", path="calc.py", content=GOOD), "x"]
        self.assertEqual(self.cli("continue", "sub"), 0)
        self.assertNotIn("junk.py", self.sh("git", "ls-tree", "-r", "--name-only", "feature/sub"))

    def test_continue_on_another_machine(self):
        """What GitHub Actions does: every run starts with a fresh clone and only the state branch."""
        self.script = {"ba": [ba()], "sa": [SA], "dev": [tool("write_file", path="calc.py", content=GOOD), "x"], "rev": [review("nit")]}
        self.sh("git", "init", "-q", "--bare", str(self.dir / "tool.git"), cwd=self.dir)
        (self.repo / ".baton").mkdir()
        (self.repo / ".baton/config.toml").write_text(self.cfg.read_text().split("\n", 1)[1])
        self.sh("git", "add", ".")
        self.sh("git", "commit", "-qm", "baton")
        self.sh("git", "push", "-q", "origin", "HEAD:main")
        for i, action in enumerate(("new", "continue", "continue", "continue")):
            state, clone = self.dir / f"state{i}", self.dir / f"clone{i}"
            if i == 0:
                self.sh("git", "init", "-q", "-b", "baton-state", str(state), cwd=self.dir)
                self.sh("git", "remote", "add", "origin", str(self.dir / "tool.git"), cwd=state)
            else:
                self.sh("git", "clone", "-q", "-b", "baton-state", str(self.dir / "tool.git"), str(state), cwd=self.dir)
            self.sh("git", "clone", "-q", str(self.dir / "remote.git"), str(clone), cwd=self.dir)
            env = {**os.environ, "PYTHONPATH": str(ROOT), "BATON_STATE_DIR": str(state), "BATON_RUNS": str(self.dir / f"runs{i}"),
                   "BATON_REPO": str(clone), "BATON_ACTION": action, "BATON_SLUG": "sub", "BATON_PAUSE": "true",
                   "BATON_TEXT": IDEA if i == 0 else "", "GIT_AUTHOR_NAME": "t", "GIT_AUTHOR_EMAIL": "t@t", "GIT_COMMITTER_NAME": "t", "GIT_COMMITTER_EMAIL": "t@t"}
            p = subprocess.run([sys.executable, "-m", "baton.action"], cwd=self.dir, env=env, capture_output=True, text=True)
            self.assertEqual(p.returncode, 0, p.stdout + p.stderr)
            self.assertNotIn("Không lưu được", p.stderr)
        summary = json.loads(self.sh("git", "show", "baton-state:runs/sub/summary.json", cwd=self.dir / "tool.git"))
        self.assertEqual((summary["stage"], summary["pr"]["number"]), ("done", 7))
        self.assertTrue((self.dir / "create.json").exists())

    def test_checks_run_in_container(self):
        cfg = load_config(self.cfg)
        cfg["project"]["container"] = "node:22"
        with mock.patch("baton.repo.subprocess.run") as run:
            run.return_value = mock.Mock(returncode=0, stdout="ok")
            run_command(cfg, self.repo, "npm test; echo $X")
        args, kw = run.call_args
        self.assertFalse(kw["shell"])
        self.assertEqual(args[0][-4:], ["node:22", "sh", "-c", "npm test; echo $X"])
        self.assertIn(f"{self.repo / '.git'}:/work/.git:ro", args[0])
        with mock.patch.dict(os.environ, {"BATON_REQUIRE_CONTAINER": "1"}):
            self.assertEqual(self.new(), 1)

    def test_tool_limits(self):
        cfg = load_config(self.cfg)
        (self.repo / ".env").write_text("SECRET=needle")
        os.symlink("/etc", self.repo / "out")
        box = Toolbox(cfg, self.repo, write=True)
        for path in ("../x", "/etc/passwd", ".git/config", ".env", "out/passwd", ".github/workflows/a.yml", ".baton/config.toml"):
            self.assertTrue(box.run("write_file", json.dumps({"path": path, "content": "x"})).startswith("Lỗi"), path)
        for path in ("../remote.git/HEAD", ".env", "out/passwd"):
            self.assertTrue(box.run("read_file", json.dumps({"path": path})).startswith("Lỗi"), path)
        self.assertNotIn("SECRET", box.run("search", '{"text": "needle"}'))
        self.assertIn("không có công cụ", Toolbox(cfg, self.repo).run("write_file", "{}"))
        self.assertNotIn("AI_GATEWAY_KEY", clean_env(cfg))
        with open(self.repo / "w.txt", "w", newline="") as f:
            f.write("a\r\nb\r\n")
        box.run("replace_in_file", json.dumps({"path": "w.txt", "old": "a\nb", "new": "c\nd"}))
        self.assertEqual((self.repo / "w.txt").read_bytes(), b"c\r\nd\r\n")

    def test_diff_lines(self):
        d = "--- a/x\n+++ b/x\n@@ -1,2 +1,3 @@\n a\n-b\n+++ c\n+d\n"
        self.assertEqual(diff_lines(d), {"x": {1, 2, 3}})


if __name__ == "__main__":
    unittest.main()
