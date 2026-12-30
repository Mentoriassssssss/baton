"""Keep run state on a branch of the tool's own repo, so any machine and the web page can read it."""
import json
import os
import shutil
import sys
from pathlib import Path

from . import gates
from .core import FlowError
from .repo import git

FILES = ("state.json", "log.jsonl")


def state_dir():
    return Path(os.environ["BATON_STATE_DIR"])


def summary(run):
    tasks = (run.get("plan") or {}).get("tasks", [])
    return {"slug": run["slug"], "title": (run.get("ba") or {}).get("title") or run["idea"][:80],
            "stage": run["stage"], "pending": len(gates.tickets(run, "pending")),
            "error": run.get("error", "")[:300], "tasks_done": sum(s["status"] == "done" for s in run.get("task_state", {}).values()), "tasks": len(tasks),
            "ready": run.get("ready"), "pr": run.get("pr"), "tokens": run.get("tokens", 0)}


def publish(run):
    """Progress reporting must not stop the work, so a failed push is only reported."""
    repo, target = state_dir(), state_dir() / "runs" / run["slug"]
    target.mkdir(parents=True, exist_ok=True)
    for name in FILES:
        if (run.folder / name).exists():
            shutil.copyfile(run.folder / name, target / name)
    (target / "summary.json").write_text(json.dumps(summary(run), ensure_ascii=False), encoding="utf-8")
    try:
        git(repo, "add", "-A", "runs")
        if not git(repo, "diff", "--cached", "--name-only").strip():
            return
        git(repo, "commit", "-qm", f"state: {run['slug']} {run['stage']}")
        for attempt in range(5):
            try:
                return git(repo, "push", "-q", "origin", "HEAD:baton-state")
            except FlowError:
                if attempt == 4:
                    raise
                git(repo, "pull", "-q", "--rebase", "origin", "baton-state")
    except FlowError as e:
        print(f"  Không lưu được trạng thái: {e}", file=sys.stderr)


def restore(slug, runs):
    source, target = state_dir() / "runs" / slug, Path(runs) / slug
    if source.exists():
        target.mkdir(parents=True, exist_ok=True)
        for name in FILES:
            if (source / name).exists():
                shutil.copyfile(source / name, target / name)


def collect(run):
    """Applies the decisions that the web page left in the inbox. Returns how many. The next checkpoint removes the files."""
    if not os.environ.get("BATON_STATE_DIR"):
        return 0
    try:
        git(state_dir(), "pull", "-q", "--rebase", "origin", "baton-state")
    except FlowError as e:
        print(f"  Chưa đọc được quyết định mới: {e}", file=sys.stderr)
    applied = 0
    for file in sorted((state_dir() / "runs" / run["slug"] / "inbox").glob("*.json")):
        try:
            decision = json.loads(file.read_text(encoding="utf-8"))
            gates.decide(run, decision)
            applied += 1
            print(f"  ✉ {decision.get('ticket') or 'yêu cầu mới'}: {decision['decision']}", flush=True)
        except (FlowError, ValueError, AttributeError) as e:
            print(f"  Bỏ qua một quyết định: {e}", file=sys.stderr)
            run.save(notices=[*run.get("notices", []), str(e)[:300]][-5:])
        file.unlink()
    if applied:
        run.checkpoint()
    return applied
