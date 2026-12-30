"""Git, GitHub, project checks and the file tools that agents get."""
import fnmatch
import json
import os
import re
import subprocess
from pathlib import Path

from .core import FlowError

SECRET_FILES = (".env", ".env.*", "*.pem", "*.key", "*.pfx", "id_rsa*", "id_ed25519*")
SECRET_OK = (".env.example", ".env.sample", ".env.template")


def sh(args, cwd, stdin=None, ok=(0,)):
    try:
        p = subprocess.run(args, cwd=cwd, input=stdin, capture_output=True, text=True, encoding="utf-8", errors="replace")
    except FileNotFoundError:
        raise FlowError(f"Máy chưa cài '{args[0]}'") from None
    if p.returncode not in ok:
        raise FlowError(f"Lệnh lỗi: {' '.join(map(str, args[:5]))}\n{(p.stderr or p.stdout).strip()[:1500]}")
    return p.stdout


def git(cwd, *args, **kw):
    return sh(["git", "-c", "core.quotepath=off", *args], cwd, **kw)


def commit(tree, message, paths):
    paths = [p for p in sorted(set(paths)) if (tree / p).exists() or git(tree, "ls-files", "--", p).strip()]
    if not paths:
        return False
    git(tree, "add", "-A", "--", *paths)
    if not git(tree, "diff", "--cached", "--name-only").strip():
        return False
    git(tree, "commit", "-m", message)
    return True


def clean_env(cfg):
    """AI-written code runs in the checks, so it must not see keys."""
    keep = set(cfg["project"]["pass_env"])
    return {k: v for k, v in os.environ.items()
            if k in keep or not re.search(r"KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL", k, re.I)}


def run_command(cfg, tree, command):
    image = cfg["project"]["container"]
    if image:
        # Only the worktree is visible inside. `.git` is read-only so that tests cannot redirect git on the host.
        user = ["-u", f"{os.getuid()}:{os.getgid()}"] if hasattr(os, "getuid") else []
        passed = [x for name in cfg["project"]["pass_env"] for x in ("-e", name)]
        command = ["docker", "run", "--rm", "--init", *user, "-e", "HOME=/tmp", "-e", "CI=1", *passed,
                   "-v", f"{tree}:/work", "-v", f"{Path(tree) / '.git'}:/work/.git:ro", "-w", "/work",
                   image, "sh", "-c", command]
    try:
        p = subprocess.run(command, cwd=tree, shell=not image, env=clean_env(cfg), stdin=subprocess.DEVNULL,
                           stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding="utf-8",
                           errors="replace", timeout=cfg["limits"]["check_timeout"])
        return p.returncode == 0, p.stdout[-8000:]
    except subprocess.TimeoutExpired:
        return False, f"Quá {cfg['limits']['check_timeout']} giây"


def run_checks(cfg, tree):
    results = []
    for command in cfg["project"]["checks"]:
        passed, output = run_command(cfg, tree, command)
        results.append({"command": command, "passed": passed, "output": output})
    return results


def failures(results):
    return "\n\n".join(f"$ {r['command']}\n{r['output']}" for r in results if not r["passed"])


def is_secret(path):
    name = Path(path).name.lower()
    return name not in SECRET_OK and any(fnmatch.fnmatch(name, pat) for pat in SECRET_FILES)


class Toolbox:
    """Tools limited to one folder. `write=False` leaves only the reading ones."""

    LIMIT = 30_000

    def __init__(self, cfg, tree, write=False):
        self.cfg, self.tree, self.write = cfg, Path(tree).resolve(), write
        self.changed, self.problem = set(), None
        s = {"type": "string"}
        spec = {
            "list_files": ("Liệt kê file trong repo. pattern là glob, ví dụ src/**/*.py", {"pattern": s}, []),
            "read_file": ("Đọc file, có số dòng. start là dòng bắt đầu.", {"path": s, "start": {"type": "integer"}}, ["path"]),
            "search": ("Tìm chuỗi chính xác trong repo.", {"text": s}, ["text"]),
        }
        if write:
            spec |= {
                "write_file": ("Tạo file mới hoặc ghi lại toàn bộ file.", {"path": s, "content": s}, ["path", "content"]),
                "replace_in_file": ("Thay đúng một đoạn. old phải xuất hiện đúng một lần, không kèm số dòng.",
                                    {"path": s, "old": s, "new": s}, ["path", "old", "new"]),
                "delete_file": ("Xóa một file.", {"path": s}, ["path"]),
                "report_problem": ("Dừng task và gửi phiếu cho người dùng khi thiết kế hoặc yêu cầu sai khiến task không làm đúng được. "
                                   "Không dùng cho lỗi mà bạn tự sửa được.",
                                   {"title": s, "reason": s, "evidence": {**s, "description": "file, dòng, lệnh đã chạy và kết quả, để người khác kiểm lại được"},
                                    "suspect": {**s, "enum": ["sa", "ba"], "description": "gốc lỗi: sa là thiết kế, ba là yêu cầu"},
                                    "refs": {"type": "array", "items": s, "description": "id yêu cầu liên quan"},
                                    "same_as": {**s, "description": "id phiếu đang chờ có cùng nguyên nhân, nếu có"}}, ["title", "reason", "evidence", "suspect"]),
                "run_checks": ("Chạy các lệnh kiểm tra đã cấu hình của dự án.", {}, []),
            }
        self.schemas = [{"type": "function", "function": {"name": n, "description": d, "parameters": {
            "type": "object", "properties": props, "required": req}}} for n, (d, props, req) in spec.items()]
        self.names = set(spec)

    def run(self, name, arguments):
        if name not in self.names:
            return f"Lỗi: không có công cụ {name}"
        try:
            args = json.loads(arguments or "{}")
            out = getattr(self, "_" + name)(**args)
        except (ValueError, TypeError, OSError, FlowError) as e:
            return f"Lỗi: {e}"
        return out if len(out) <= self.LIMIT else out[:self.LIMIT] + "\n[Đã cắt bớt. Đọc tiếp bằng start hoặc thu hẹp tìm kiếm.]"

    def _path(self, path, writing=False):
        full = (self.tree / path).resolve()
        if not full.is_relative_to(self.tree) or full == self.tree:
            raise FlowError("đường dẫn nằm ngoài repo")
        rel = full.relative_to(self.tree).as_posix()
        if rel.lower().split("/")[0] == ".git" or is_secret(rel):
            raise FlowError("không được động tới file này")
        if writing and any(rel.lower() == p.lower() or rel.lower().startswith(p.lower().rstrip("/") + "/")
                           for p in self.cfg["project"]["protected"]):
            raise FlowError("file được bảo vệ, chỉ con người sửa")
        return full, rel

    def _files(self):
        out = git(self.tree, "ls-files", "-z", "--cached", "--others", "--exclude-standard")
        return sorted({f for f in out.split("\0") if f and not is_secret(f)})

    def _list_files(self, pattern=""):
        files = self._files()
        if pattern:
            files = [f for f in files if fnmatch.fnmatch(f, pattern) or fnmatch.fnmatch(f, pattern.replace("**/", ""))]
        return "\n".join(files) or "(không có file)"

    def _read_file(self, path, start=1):
        full, _ = self._path(path)
        lines = full.read_text(encoding="utf-8", errors="replace").splitlines()
        return "\n".join(f"{i}: {t}" for i, t in enumerate(lines, 1) if i >= start) or "(rỗng)"

    def _search(self, text):
        out = git(self.tree, "grep", "-nIF", "--untracked", "-e", text, ok=(0, 1))
        return "\n".join(l[:400] for l in out.splitlines() if not is_secret(l.split(":", 1)[0])) or "(không thấy)"

    def _put(self, full, rel, content):
        full.parent.mkdir(parents=True, exist_ok=True)
        with open(full, "w", encoding="utf-8", newline="") as f:
            f.write(content)
        self.changed.add(rel)

    def _write_file(self, path, content):
        full, rel = self._path(path, True)
        self._put(full, rel, content)
        return f"Đã ghi {rel}"

    def _replace_in_file(self, path, old, new):
        full, rel = self._path(path, True)
        with open(full, encoding="utf-8", newline="") as f:
            text = f.read()
        if "\r\n" in text:  # keep Windows line endings
            old, new = (x.replace("\r\n", "\n").replace("\n", "\r\n") for x in (old, new))
        if not old or text.count(old) != 1:
            raise FlowError(f"đoạn cũ xuất hiện {text.count(old) if old else 0} lần, cần đúng 1")
        self._put(full, rel, text.replace(old, new))
        return f"Đã sửa {rel}"

    def _delete_file(self, path):
        full, rel = self._path(path, True)
        full.unlink()
        self.changed.add(rel)
        return f"Đã xóa {rel}"

    def _report_problem(self, title, reason, evidence, suspect, refs=(), same_as=""):
        if suspect not in ("sa", "ba") or not all(str(x).strip() for x in (title, reason, evidence)):
            raise FlowError("cần title, reason, evidence và suspect là sa hoặc ba")
        self.problem = {"title": title, "reason": reason, "evidence": evidence, "suspect": suspect, "refs": [str(x) for x in refs], "same_as": same_as}
        return "Đã ghi nhận. Dừng task tại đây."

    def _run_checks(self):
        results = run_checks(self.cfg, self.tree)
        return failures(results) or ("Tất cả đều đạt" if results else "Dự án chưa cấu hình lệnh kiểm tra")


def diff_lines(diff):
    """Lines GitHub accepts a comment on: {path: {line numbers on the new side}}."""
    lines, path, n = {}, None, 0
    left = right = 0
    for row in diff.splitlines():
        if left <= 0 and right <= 0:
            if row.startswith("+++ "):
                name = row[4:].rstrip("\t")
                path = name[2:] if name.startswith("b/") else None
            elif m := re.match(r"@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@", row):
                left, n, right = int(m[1] or 1), int(m[2]), int(m[3] or 1)
            continue
        if row.startswith("+"):
            lines.setdefault(path, set()).add(n)
            n, right = n + 1, right - 1
        elif row.startswith("-"):
            left -= 1
        elif not row.startswith("\\"):
            lines.setdefault(path, set()).add(n)
            n, left, right = n + 1, left - 1, right - 1
    return lines
