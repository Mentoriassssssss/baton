"""The same flow, with Claude Code and Codex instead of an API key. The CLIs are fake; the tool server and the commands are real."""
import json
import os
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).parent))
import test_flow as base
from baton import codex_login
from baton.agents import ToolServer
from baton.core import FlowError, load_config

# Plays the CLI: asks the fake gateway of test_flow what to do, and uses Baton's tools over MCP.
CLI = r'''import json, os, sys, time, urllib.request
a, here = sys.argv[1:], os.path.dirname(os.path.abspath(__file__))
claude, gateway = sys.argv[0].endswith("claude.py"), open(os.path.join(here, "gateway")).read()
opt = lambda n: a[a.index(n) + 1]
conf = dict(x.split("=", 1) for i, x in enumerate(a) if a[i - 1] == "-c")
if claude:
    s = json.load(open(opt("--mcp-config")))["mcpServers"]["baton"]
    url, auth, model, system = s["url"], s["headers"]["Authorization"], opt("--model"), opt("--system-prompt-file")
else:
    url, auth, model = json.loads(conf["mcp_servers.baton.url"]), "Bearer " + os.environ["BATON_TOOLS"], opt("-m")
    system = json.loads(conf["model_instructions_file"])
def post(url, body, head):
    r = urllib.request.Request(url, json.dumps(body).encode(), {"Content-Type": "application/json", **head})
    return json.loads(urllib.request.build_opener(urllib.request.ProxyHandler({})).open(r).read())
mcp = lambda method, **p: post(url, {"jsonrpc": "2.0", "id": 1, "method": method, "params": p}, {"Authorization": auth})["result"]
prompt = sys.stdin.read()
with open(os.path.join(here, "calls.jsonl"), "a") as f:
    f.write(json.dumps({"model": model, "args": a, "env": dict(os.environ), "tools": [t["name"] for t in mcp("tools/list")["tools"]], "prompt": prompt, "cwd": os.listdir(".")}) + "\n")
if model == "limit":
    print(json.dumps({"is_error": True, "result": "You've hit your limit"}) if claude else json.dumps({"type": "turn.failed", "error": {"message": "usage limit"}}))
    sys.exit(1)
messages = [{"role": "system", "content": open(system).read()}, {"role": "user", "content": prompt}]
while True:
    m = post(gateway, {"model": model, "messages": messages}, {})["choices"][0]["message"]
    messages.append(m)
    if not m.get("tool_calls"): break
    for c in m["tool_calls"]:
        r = mcp("tools/call", name=c["function"]["name"], arguments=json.loads(c["function"]["arguments"]))
        messages.append({"role": "tool", "content": r["content"][0]["text"]})
        if c["function"]["name"] == "report_problem": time.sleep(60)
if claude: print(json.dumps({"is_error": False, "result": m["content"], "session_id": "s-1", "usage": {"input_tokens": 90, "output_tokens": 10}}))
else:
    n = 200 if "resume" in a else 100
    open(opt("-o"), "w").write(m["content"])
    print(json.dumps({"type": "thread.started", "thread_id": "t-1"}))
    print(json.dumps({"type": "turn.completed", "usage": {"input_tokens": n - 10, "output_tokens": 10}}))
'''


class Agents(base.Flow):
    # Only the helpers of Flow are wanted here, not its tests again.
    for _name in [n for n in vars(base.Flow) if n.startswith("test_")]:
        locals()[_name] = None
    del _name

    def use(self, provider):
        text = self.cfg.read_text()
        (self.dir / "bin/gateway").write_text(json.loads(text.split("base_url = ")[1].split("\n")[0]) + "/chat/completions")
        self.cfg.write_text(text.replace("[gateway]", f'[gateway]\nprovider = "{provider}"'))
        name = "claude" if provider == "claude-code" else "codex"
        (self.dir / f"bin/{name}.py").write_text(CLI)
        exe = self.dir / "bin" / name
        exe.write_text(f'#!/bin/sh\nexec "{sys.executable}" "{self.dir}/bin/{name}.py" "$@"\n')
        exe.chmod(0o755)
        (self.dir / "codex").mkdir()
        (self.dir / "codex/auth.json").write_text("{}")
        env = mock.patch.dict(os.environ, {"CLAUDE_CODE_OAUTH_TOKEN": "sub-token", "GH_TOKEN": "gh-secret", "ANTHROPIC_API_KEY": "paid", "CODEX_HOME": str(self.dir / "codex")})
        env.start()
        self.addCleanup(env.stop)

    def calls(self):
        return [json.loads(x) for x in (self.dir / "bin/calls.jsonl").read_text().splitlines()]

    def full(self):
        self.script = {"ba": ["không phải json", base.ba()], "sa": [base.SA], "dev": [base.tool("write_file", path="calc.py", content=base.GOOD), "x"], "rev": [base.review("nit")]}
        self.assertEqual(self.new(), 0)
        self.assertEqual(self.state()["pr"]["number"], 7)
        calls = self.calls()
        self.assertTrue(all(c["cwd"] == [] for c in calls))
        self.assertNotIn("write_file", next(c for c in calls if c["model"] == "sa")["tools"])
        self.assertIn("write_file", next(c for c in calls if c["model"] == "dev")["tools"])
        self.assertEqual(self.state()["tokens"], 100 * len(calls))
        return calls

    def test_flow_with_claude_code(self):
        self.use("claude-code")
        for c in self.full():
            self.assertEqual(c["args"][c["args"].index("--tools") + 1], "")
            self.assertEqual(c["env"]["CLAUDE_CODE_OAUTH_TOKEN"], "sub-token")
            self.assertFalse({"GH_TOKEN", "AI_GATEWAY_KEY", "ANTHROPIC_API_KEY"} & set(c["env"]))
        second = self.calls()[1]
        self.assertEqual(second["args"][-2:], ["--resume", "s-1"])
        self.assertTrue(second["prompt"].startswith("Kết quả chưa đạt"))

    def test_flow_with_codex(self):
        self.use("codex")
        self.assertEqual(load_config(self.cfg)["limits"]["parallel"], 1)
        for c in self.full():
            self.assertIn("shell_tool", c["args"])
            self.assertFalse({"GH_TOKEN", "AI_GATEWAY_KEY", "CLAUDE_CODE_OAUTH_TOKEN"} & set(c["env"]))
        self.assertEqual(self.calls()[1]["args"][:2] + self.calls()[1]["args"][-2:], ["exec", "resume", "t-1", "-"])

    def test_reported_problem_stops_the_cli(self):
        self.use("claude-code")
        self.script = {"ba": [base.ba()], "sa": [base.SA], "dev": [base.tool("report_problem", title="Thiếu API", reason="r", evidence="calc.py", suspect="sa", refs=["FR-01"])]}
        began = time.monotonic()
        self.assertEqual(self.new(), 0)
        self.assertLess(time.monotonic() - began, 40)
        self.assertEqual([p[1:] for p in self.pending()], [("sa", "dev", "return")])

    def test_used_up_plan_is_explained(self):
        for provider in ("claude-code", "codex"):
            with self.subTest(provider):
                self.setUp()
                self.use(provider)
                self.cfg.write_text(self.cfg.read_text().replace('ba = "ba"', 'ba = "limit"'))
                self.assertEqual(self.new(), 1)
                self.assertRegex(self.state()["error"], "limit[\\s\\S]*hết hạn mức")

    def test_tool_server_needs_its_token(self):
        import urllib.error
        import urllib.request
        with ToolServer(mock.Mock(schemas=[])) as server:
            with self.assertRaises(urllib.error.HTTPError) as e:
                urllib.request.build_opener(urllib.request.ProxyHandler({})).open(urllib.request.Request(server.url, b'{"id":1,"method":"ping"}'))
            self.assertEqual(e.exception.code, 401)
            e.exception.close()


class CodexLogin(unittest.TestCase):
    def test_sign_in_survives_between_runs(self):
        login = lambda n: json.dumps({"auth_mode": "chatgpt", "tokens": {"refresh_token": n}})
        with tempfile.TemporaryDirectory() as t:
            t = Path(t)
            env = {f"GIT_{who}_{what}": "t@t" for who in ("AUTHOR", "COMMITTER") for what in ("NAME", "EMAIL")}
            with mock.patch.dict(os.environ, {**env, "BATON_STATE_DIR": str(t / "state")}):
                codex_login.git(t, "init", "-q", "--bare", "remote.git")
                codex_login.git(t, "clone", "-q", "remote.git", "state")
                codex_login.git(t / "state", "commit", "-q", "--allow-empty", "-m", "x")
                codex_login.git(t / "state", "push", "-q", "origin", "HEAD:baton-state")
                codex_login.restore(login("one"), t / "a", True)
                codex_login.save(login("one"), t / "a")  # nothing changed, nothing stored
                self.assertFalse((t / "state/codex-login.enc").exists())
                (t / "a/auth.json").write_text(login("two"))  # Codex replaced its tokens
                codex_login.save(login("one"), t / "a")
                self.assertNotIn(b"two", (t / "state/codex-login.enc").read_bytes())
                codex_login.git(t, "clone", "-q", "-b", "baton-state", "remote.git", "next")
                os.environ["BATON_STATE_DIR"] = str(t / "next")
                codex_login.restore(login("one"), t / "b", True)
                self.assertIn("two", (t / "b/auth.json").read_text())
                codex_login.restore(login("new secret"), t / "c", True)
                self.assertIn("new secret", (t / "c/auth.json").read_text())
                for seed, private in ((login("one"), False), ("", True), ("{}", True), ("sk-x", True)):
                    with self.assertRaises(FlowError):
                        codex_login.restore(seed, t / "d", private)


if __name__ == "__main__":
    unittest.main()
