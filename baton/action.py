"""Entry point for GitHub Actions. All input comes from environment variables, never from shell text."""
import os
import re
from pathlib import Path

from .cli import main
from .sync import restore


def run():
    slug, repo, runs = os.environ["BATON_SLUG"], Path(os.environ["BATON_REPO"]), Path(os.environ["BATON_RUNS"])
    if not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,49}", slug):
        raise SystemExit("slug không hợp lệ")
    restore(slug, runs)
    base = ["--config", str(repo / ".baton" / "config.toml"), "--runs", str(runs)]
    text = os.environ.get("BATON_TEXT", "")
    if os.environ["BATON_ACTION"] == "new":
        runs.mkdir(parents=True, exist_ok=True)
        (runs / "idea.md").write_text(text, encoding="utf-8")
        args = ["new", "--idea-file", str(runs / "idea.md"), "--repo", str(repo), "--slug", slug]
        args += ["--pause"] if os.environ.get("BATON_PAUSE") == "true" else []
    else:
        args = ["continue", slug, "--repo", str(repo)] + ([f"--note={text}"] if text.strip() else [])
    return main(base + args)


if __name__ == "__main__":
    raise SystemExit(run())
