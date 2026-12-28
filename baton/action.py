"""Entry point for GitHub Actions. All input comes from environment variables, never from shell text."""
import os
import re
import sys
import tomllib
from pathlib import Path

from .cli import main
from .sync import restore


def project_file(name):
    if not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,49}", name or ""):
        raise SystemExit("Tên dự án không hợp lệ")
    path = Path("projects") / f"{name}.toml"
    if not path.exists():
        raise SystemExit(f"Không có {path}")
    return path


def slug():
    value = os.environ["BATON_SLUG"]
    if not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,49}", value):
        raise SystemExit("slug không hợp lệ")
    return value


if __name__ == "__main__":
    config = project_file(os.environ.get("BATON_PROJECT"))
    if sys.argv[1:] == ["target"]:  # which repo the workflow has to clone
        repo = tomllib.loads(config.read_text(encoding="utf-8"))["project"].get("repo", "")
        if not re.fullmatch(r"[\w.-]+/[\w.-]+", repo):
            raise SystemExit(f"{config}: project.repo phải có dạng owner/ten-repo")
        print(repo)
        raise SystemExit(0)
    runs = Path(os.environ["BATON_RUNS"])
    restore(slug(), runs)
    base = ["--config", str(config), "--runs", str(runs)]
    if os.environ["BATON_ACTION"] == "new":
        idea = runs / "idea.md"
        idea.parent.mkdir(parents=True, exist_ok=True)
        idea.write_text(os.environ["BATON_TEXT"], encoding="utf-8")
        args = ["new", "--idea-file", str(idea), "--repo", os.environ["BATON_REPO"], "--slug", slug()]
        args += ["--pause"] if os.environ.get("BATON_PAUSE") == "true" else []
    else:
        args = ["continue", slug(), "--repo", os.environ["BATON_REPO"]]
        args += [f"--note={os.environ['BATON_TEXT']}"] if os.environ.get("BATON_TEXT", "").strip() else []
    raise SystemExit(main(base + args))
