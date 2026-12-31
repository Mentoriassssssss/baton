"""Run the agents through Claude Code or Codex, signed in with the user's own subscription.

The CLI brings the model and the conversation. Its own tools stay off: it only gets Baton's Toolbox, over a local
MCP server, so the limits on files and commands are the same as with an API key.
"""
import hashlib
import json
import os
import re
import secrets
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import tomllib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from .core import FlowError, Gateway

PACKAGES = {"claude-code": "@anthropic-ai/claude-code@2.1.358", "codex": "@openai/codex@0.180.0"}  # tested versions


class ToolServer:
    """One Toolbox as an MCP server on 127.0.0.1, for as long as one CLI call takes."""

    def __init__(self, toolbox):
        self.toolbox, self.token, self.lock = toolbox, secrets.token_urlsafe(32), threading.Lock()
        outer = self

        class Handler(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def log_message(self, *_):
                pass

            def reply(self, status, value=None):
                data = b"" if value is None else json.dumps(value).encode()
                self.send_response(status)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            def do_GET(self):
                self.reply(405)

            do_DELETE = do_GET

            def do_POST(self):
                raw = self.rfile.read(int(self.headers.get("Content-Length") or 0))
                if not secrets.compare_digest(self.headers.get("Authorization", "").encode(), f"Bearer {outer.token}".encode()):
                    return self.reply(401)
                try:
                    msg = json.loads(raw)
                    if "id" not in msg:
                        return self.reply(202)
                    result = outer.answer(msg.get("method"), msg.get("params") or {})
                except (ValueError, TypeError, AttributeError):
                    return self.reply(400)
                body = {"result": result} if result is not None else {"error": {"code": -32601, "message": "Method not found"}}
                self.reply(200, {"jsonrpc": "2.0", "id": msg["id"], **body})

        self.http = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.http.daemon_threads = True
        self.url = f"http://127.0.0.1:{self.http.server_port}/mcp"

    def answer(self, method, params):
        if method == "initialize":
            return {"protocolVersion": params.get("protocolVersion", "2025-06-18"), "capabilities": {"tools": {}},
                    "serverInfo": {"name": "baton", "version": "1"}}
        if method == "ping":
            return {}
        if method == "tools/list":
            return {"tools": [{"name": f["name"], "description": f["description"], "inputSchema": f["parameters"]}
                              for f in (s["function"] for s in self.toolbox.schemas)]}
        if method == "tools/call":
            with self.lock:  # the model may ask for several tools at once
                text = self.toolbox.run(params.get("name"), json.dumps(params.get("arguments") or {}))
            return {"content": [{"type": "text", "text": text}], "isError": text.startswith("Lỗi:")}
        return None

    def __enter__(self):
        threading.Thread(target=self.http.serve_forever, daemon=True).start()
        return self

    def __exit__(self, *_):
        self.http.shutdown()
        self.http.server_close()


class Conversation(list):
    """Messages as Baton sees them, plus the id that lets the CLI continue the same session."""
    session = None
    counted = 0


class CliGateway(Gateway):
    """Same interface as Gateway. Subclasses know how to start one CLI and read its output."""
    name = binary = ""

    def __init__(self, cfg, run):
        self.cfg, self.run = cfg, run
        self.home = tempfile.TemporaryDirectory(prefix="baton-agent-")  # empty: no CLAUDE.md, AGENTS.md or hooks from the repo
        self.work = Path(self.home.name) / "work"
        self.work.mkdir()
        (Path(self.home.name) / "config").mkdir()
        self.program = shutil.which(self.binary)
        if not self.program:
            raise FlowError(f"Máy chưa cài {self.name}. Chạy: npm install -g {PACKAGES[cfg['gateway']['provider']]}")

    def env(self):
        """The CLI needs its own sign-in and nothing else: no GitHub token, no API key that would be billed instead."""
        return {k: v for k, v in os.environ.items()
                if not re.search(r"KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL", k, re.I) and not k.startswith(("ANTHROPIC_", "OPENAI_", "CLAUDE", "CODEX_"))}

    def system(self, role):
        return super().system(role) + "\n\nChỉ dùng các công cụ của Baton (máy chủ MCP `baton`). Mã nguồn chỉ thấy được qua chúng, thư mục hiện tại luôn trống."

    def agent(self, role, prompt, toolbox=None):
        messages = Conversation([{"role": "system", "content": self.system(role)}, {"role": "user", "content": prompt}])
        return self._loop(role, messages, toolbox), messages

    def _loop(self, role, messages, toolbox):
        used, cap = self.run.get("tokens", 0), self.cfg["limits"]["budget_tokens"]
        if used >= cap:
            raise FlowError(f"Đã dùng {used:,} token, chạm ngân sách {cap:,}. Tăng limits.budget_tokens rồi chạy continue.")
        fresh = []
        for m in reversed(messages):
            if m["role"] != "user":
                break
            fresh.insert(0, m["content"])
        with ToolServer(toolbox) as server, tempfile.TemporaryDirectory(dir=self.home.name) as folder:
            folder = Path(folder)
            (folder / "system.md").write_text(messages[0]["content"], encoding="utf-8")
            args, extra = self.command(role, messages.session, server, folder)
            code, out, err = self.execute(args, {**self.env(), **extra}, "\n\n".join(fresh), folder, toolbox)
            text, tokens, problem = self.read(out, messages, folder)
        if toolbox.problem:  # stopped on purpose, so there may be no usage report
            tokens, problem = tokens or sum(len(m["content"]) for m in messages) // 4, ""
        elif code and not problem:
            problem = err.strip()[-800:] or f"mã thoát {code}"
        self.run.spend(tokens)
        self.run.log(role=role, model=self.cfg["models"][role], tokens=tokens, via=self.cfg["gateway"]["provider"],
                     skill=hashlib.sha256(messages[0]["content"].encode()).hexdigest()[:12], finish="error" if problem else "stop")
        if problem:
            raise FlowError(f"{self.name} báo lỗi khi chạy '{role}': {problem[:800]}\n{self.hint}")
        messages.append({"role": "assistant", "content": text})
        return text

    def execute(self, args, env, prompt, folder, toolbox):
        limit = time.monotonic() + self.cfg["limits"]["agent_timeout"]
        (folder / "in").write_text(prompt, encoding="utf-8")
        with open(folder / "in", "rb") as stdin, open(folder / "out", "wb") as out, open(folder / "err", "wb") as err:
            p = subprocess.Popen(args, cwd=self.work, env=env, stdin=stdin, stdout=out, stderr=err)
            try:
                while p.poll() is None:
                    if toolbox.problem:
                        break
                    if time.monotonic() > limit:
                        raise FlowError(f"{self.name} chạy quá {self.cfg['limits']['agent_timeout']} giây. Hãy chia nhỏ feature hoặc tăng limits.agent_timeout.")
                    time.sleep(0.2)
            finally:
                if p.poll() is None:
                    p.terminate()
                    try:
                        p.wait(10)
                    except subprocess.TimeoutExpired:
                        p.kill()
                        p.wait()
        return p.returncode, *((folder / n).read_text(encoding="utf-8", errors="replace") for n in ("out", "err"))


class ClaudeCode(CliGateway):
    name, binary = "Claude Code", "claude"
    hint = ("Nếu gói Claude hết hạn mức: chờ tới giờ được ghi trong lỗi rồi chạy tiếp. "
            "Nếu lỗi đăng nhập: chạy 'claude setup-token' và cập nhật CLAUDE_CODE_OAUTH_TOKEN.")

    def __init__(self, cfg, run):
        super().__init__(cfg, run)
        self.token = os.environ.get("CLAUDE_CODE_OAUTH_TOKEN", "").strip()
        if not self.token and os.environ.get("BATON_STATE_DIR"):
            raise FlowError("Chưa có token của gói Claude. Chạy 'claude setup-token' trên máy bạn, rồi thêm secret CLAUDE_CODE_OAUTH_TOKEN cho repo.")

    def env(self):
        signed_in = {"CLAUDE_CODE_OAUTH_TOKEN": self.token, "CLAUDE_CONFIG_DIR": str(Path(self.home.name) / "config")} if self.token else (
            {"CLAUDE_CONFIG_DIR": os.environ["CLAUDE_CONFIG_DIR"]} if os.environ.get("CLAUDE_CONFIG_DIR") else {})
        wait = str(1000 * self.cfg["limits"]["check_timeout"] * max(1, len(self.cfg["project"]["checks"])) + 60_000)
        return {**super().env(), **signed_in, "MCP_TOOL_TIMEOUT": wait, "MCP_TIMEOUT": "60000", "DISABLE_AUTOUPDATER": "1",
                "CLAUDE_CODE_DISABLE_AUTO_MEMORY": "1", "ENABLE_TOOL_SEARCH": "false", "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC": "1"}

    def command(self, role, session, server, folder):
        # The token goes through a file, because other users of the machine can read command lines.
        mcp = {"mcpServers": {"baton": {"type": "http", "url": server.url, "headers": {"Authorization": f"Bearer {server.token}"}}}}
        file = folder / "mcp.json"
        file.touch(0o600)
        file.write_text(json.dumps(mcp), encoding="utf-8")
        args = [self.program, "-p", "--output-format", "json", "--model", self.cfg["models"][role],
                "--system-prompt-file", str(folder / "system.md"), "--tools", "", "--strict-mcp-config", "--mcp-config", str(file),
                "--allowedTools", ",".join(f"mcp__baton__{n}" for n in sorted(server.toolbox.names)), "--permission-mode", "dontAsk",
                "--setting-sources", "", "--disable-slash-commands", "--max-turns", str(self.cfg["limits"]["agent_steps"])]
        return args + (["--resume", session] if session else []), {}

    def read(self, out, messages, folder):
        try:
            result = json.loads(out)
        except ValueError:
            return "", 0, out.strip()[-800:]
        messages.session = result.get("session_id") or messages.session
        usage = result.get("usage") or {}
        tokens = sum(usage.get(k) or 0 for k in ("input_tokens", "cache_creation_input_tokens", "cache_read_input_tokens", "output_tokens"))
        if result.get("subtype") == "error_max_turns":
            return "", tokens, f"đã dùng hết {self.cfg['limits']['agent_steps']} bước mà chưa xong"
        text = result.get("result") or ""
        return text, tokens, (text or str(result.get("errors") or result.get("subtype"))) if result.get("is_error") else ""


class Codex(CliGateway):
    name, binary = "Codex", "codex"
    hint = ("Nếu gói ChatGPT hết hạn mức: chờ tới lúc được làm mới rồi chạy tiếp. "
            "Nếu lỗi đăng nhập: chạy lại 'codex login' và cập nhật CODEX_AUTH_JSON.")
    OFF = ("shell_tool", "unified_exec", "apps", "plugins", "hooks", "multi_agent", "image_generation", "view_image", "goals",
           "browser_use", "computer_use", "in_app_browser", "tool_suggest", "memories", "sleep_tool", "skill_mcp_dependency_install")

    def __init__(self, cfg, run):
        super().__init__(cfg, run)
        self.codex_home = Path(os.environ.get("CODEX_HOME") or Path.home() / ".codex")
        if not (self.codex_home / "auth.json").exists():
            raise FlowError("Chưa đăng nhập Codex bằng tài khoản ChatGPT. Trên GitHub: thêm secret CODEX_AUTH_JSON cho repo. "
                            "Trên máy: chạy 'codex login' (lưu dạng file, xem README).")

    def env(self):
        return {**super().env(), "CODEX_HOME": str(self.codex_home)}

    def command(self, role, session, server, folder):
        wait = self.cfg["limits"]["check_timeout"] * max(1, len(self.cfg["project"]["checks"])) + 60
        s = json.dumps  # JSON strings are valid TOML strings
        settings = {"model_instructions_file": s(str(folder / "system.md")), "approval_policy": s("never"),
                    "cli_auth_credentials_store": s("file"), "forced_login_method": s("chatgpt"), "project_doc_max_bytes": "0",
                    "mcp_servers.baton.url": s(server.url), "mcp_servers.baton.bearer_token_env_var": s("BATON_TOOLS"),
                    "mcp_servers.baton.tool_timeout_sec": str(wait), "mcp_servers.baton.required": "true",
                    "mcp_servers.baton.default_tools_approval_mode": s("approve"),
                    "mcp_servers.baton.omit_tools_from": '["deferred"]',  # list the tools at once instead of behind a search
                    "skills.bundled.enabled": "false", "analytics.enabled": "false"}
        args = [self.program, "exec", *(["resume"] if session else []), "--json", "--skip-git-repo-check", "--ignore-user-config",
                "--ignore-rules", "--web-search", "disabled", "-m", self.cfg["models"][role], "-o", str(folder / "last.txt")]
        for k, v in settings.items():
            args += ["-c", f"{k}={v}"]
        for feature in self.OFF:
            args += ["--disable", feature]
        return args + ([session] if session else ["-s", "read-only"]) + ["-"], {"BATON_TOOLS": server.token}

    def read(self, out, messages, folder):
        total, errors = 0, []
        for line in out.splitlines():
            try:
                event = json.loads(line)
            except ValueError:
                continue
            kind = event.get("type")
            if kind == "thread.started":
                messages.session = event.get("thread_id")
            elif kind == "turn.completed":
                usage = event.get("usage") or {}
                thread = (usage.get("input_tokens") or 0) + (usage.get("output_tokens") or 0)  # Codex counts from the start of the thread
                total, messages.counted = max(0, thread - messages.counted), thread
                errors = []
            elif kind == "turn.failed":
                errors = [str((event.get("error") or {}).get("message") or event)]
            elif kind == "error":
                errors.append(str(event.get("message") or event))
        last = folder / "last.txt"
        return last.read_text(encoding="utf-8") if last.exists() else "", total, errors[-1] if errors else ""


def make_gateway(cfg, run):
    return {"claude-code": ClaudeCode, "codex": Codex}.get(cfg["gateway"]["provider"], Gateway)(cfg, run)


def install(config):
    """GitHub Actions: put the CLI that this project uses on the runner."""
    try:
        provider = tomllib.loads(Path(config).read_text(encoding="utf-8")).get("gateway", {}).get("provider")
    except (OSError, tomllib.TOMLDecodeError):
        return 0  # the run itself explains what is wrong with the config
    if provider not in PACKAGES:
        return 0
    return subprocess.run(["npm", "install", "-g", "--no-fund", "--no-audit", PACKAGES[provider]]).returncode


if __name__ == "__main__":
    raise SystemExit(install(sys.argv[1]))
