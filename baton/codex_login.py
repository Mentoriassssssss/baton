"""Keep the ChatGPT sign-in of Codex between runs on GitHub Actions.

Codex replaces its tokens now and then, and the old ones stop working. The runner is thrown away after each run, so the
current sign-in is kept on the state branch, encrypted with a key made from the secret CODEX_AUTH_JSON. When the user
replaces that secret, the stored copy no longer opens and the new secret is used.
"""
import hashlib
import hmac
import json
import os
import subprocess
import sys
import tomllib
from pathlib import Path

from .core import FlowError
from .repo import git
from .sync import state_dir

FILE = "codex-login.enc"


def _key(seed, use):
    return hashlib.sha256(f"baton-{use}:{seed}".encode()).hexdigest()


def _openssl(seed, data, *args):
    p = subprocess.run(["openssl", "enc", "-aes-256-cbc", "-pbkdf2", "-iter", "200000", "-pass", "env:BATON_CIPHER", *args],
                       input=data, capture_output=True, env={"PATH": os.environ["PATH"], "BATON_CIPHER": _key(seed, "cipher")})
    if p.returncode:
        raise FlowError("Không mã hóa được đăng nhập Codex")
    return p.stdout


def seal(seed, data):
    body = _openssl(seed, data, "-salt")
    return hmac.new(_key(seed, "mac").encode(), body, "sha256").hexdigest().encode() + b"\n" + body


def unseal(seed, data):
    """The stored sign-in, or None when it was made with another secret."""
    mac, _, body = data.partition(b"\n")
    if not hmac.compare_digest(mac, hmac.new(_key(seed, "mac").encode(), body, "sha256").hexdigest().encode()):
        return None
    return _openssl(seed, body, "-d")


def restore(seed, home, private):
    if not private:
        raise FlowError("Gói ChatGPT chỉ dùng được với repo private: OpenAI không cho dùng đăng nhập này cho repo public. Hãy dùng API key hoặc gói Claude.")
    if not seed:
        raise FlowError("Chưa có đăng nhập Codex. Thêm secret CODEX_AUTH_JSON cho repo, xem README.")
    try:
        login = json.loads(seed)
        usable = login.get("auth_mode", "chatgpt") == "chatgpt" and login["tokens"]["refresh_token"]
    except (ValueError, KeyError, TypeError, AttributeError):
        usable = False
    if not usable:
        raise FlowError("CODEX_AUTH_JSON không phải file auth.json của 'codex login' bằng tài khoản ChatGPT.")
    stored = state_dir() / FILE
    data = (unseal(seed, stored.read_bytes()) if stored.exists() else None) or seed.encode()
    home.mkdir(parents=True, exist_ok=True)
    home.chmod(0o700)
    for name in ("auth.json", "restored.json"):
        (home / name).touch(0o600)
        (home / name).write_bytes(data)


def save(seed, home):
    """Runs after every run, also a failed one."""
    login, before = home / "auth.json", home / "restored.json"
    if not login.exists() or not before.exists() or login.read_bytes() == before.read_bytes():
        return
    repo = state_dir()
    git(repo, "fetch", "-q", "origin", "baton-state")
    for attempt in range(5):
        git(repo, "checkout", "-q", "--detach", "-f", "FETCH_HEAD")
        (repo / FILE).write_bytes(seal(seed, login.read_bytes()))
        git(repo, "add", FILE)
        git(repo, "commit", "-qm", "codex: cập nhật đăng nhập")
        try:
            git(repo, "push", "-q", "origin", "HEAD:baton-state")
            break
        except FlowError:
            if attempt == 4:
                raise
            git(repo, "fetch", "-q", "origin", "baton-state")
    before.write_bytes(login.read_bytes())


def main(action):
    try:
        config = Path(os.environ["BATON_REPO"]) / ".baton" / "config.toml"
        if tomllib.loads(config.read_text(encoding="utf-8")).get("gateway", {}).get("provider") != "codex":
            return 0
        seed, home = os.environ.get("CODEX_AUTH_JSON", "").strip(), Path(os.environ["CODEX_HOME"])
        restore(seed, home, os.environ.get("BATON_PRIVATE") == "true") if action == "restore" else save(seed, home)
        return 0
    except (OSError, tomllib.TOMLDecodeError) as e:  # the run itself explains what is wrong with the config
        print(f"  Bỏ qua đăng nhập Codex: {e}", file=sys.stderr)
        return 0
    except FlowError as e:
        print(f"✖ {e}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1]))
