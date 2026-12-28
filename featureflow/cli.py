import argparse
import re
import sys
from pathlib import Path

from .core import FlowError, Gateway, Run, load_config, slugify
from .repo import git
from .stages import stage_ba, stage_dev, stage_pr, stage_review, stage_sa

HOME = Path.home() / ".featureflow"
NAMES = {"ba": "BA phân tích", "sa": "SA thiết kế", "dev": "Dev viết code", "review": "Reviewer", "pr": "Tạo PR"}


def say(text):
    print(text, flush=True)


def start(cfg, args):
    repo = Path(git(Path(args.repo).resolve(), "rev-parse", "--show-toplevel").strip())
    idea = Path(args.idea_file).read_text(encoding="utf-8") if args.idea_file else args.idea
    if not idea or not idea.strip():
        raise FlowError("Cần mô tả ý tưởng, hoặc --idea-file")
    slug = args.slug or slugify(idea)
    if not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,49}", slug):
        raise FlowError("slug chỉ gồm chữ thường, số và dấu gạch ngang")
    run = Run(args.runs / slug)
    if run.data:
        raise FlowError(f"Đã có feature '{slug}'. Dùng: continue {slug}, hoặc đặt --slug khác.")
    base, remote, branch = cfg["project"]["base"], cfg["project"]["remote"], f"feature/{slug}"
    git(repo, "fetch", remote, base)
    sha = git(repo, "rev-parse", "FETCH_HEAD").strip()
    run.folder.mkdir(parents=True, exist_ok=True)
    git(repo, "worktree", "add", "-b", branch, str(run.worktree), sha)
    run.save(slug=slug, idea=idea.strip(), repo=str(repo), branch=branch, base_sha=sha,
             stage="ba", waiting="", pause=args.pause, config=str(Path(args.config).resolve()))
    return run


def ensure_worktree(cfg, run, repo):
    """Rebuild the worktree when continuing on another machine."""
    if run.worktree.exists():
        return
    repo = Path(git(Path(repo or run["repo"]).resolve(), "rev-parse", "--show-toplevel").strip())
    remote, branch = cfg["project"]["remote"], run["branch"]
    git(repo, "worktree", "prune")
    if git(repo, "ls-remote", "--heads", remote, f"refs/heads/{branch}").strip():
        git(repo, "fetch", remote, branch)
        start_at = git(repo, "rev-parse", "FETCH_HEAD").strip()
    else:
        start_at = run["base_sha"]
    git(repo, "worktree", "add", "-B", branch, str(run.worktree), start_at)
    run.save(repo=str(repo), setup_done=False)


def advance(cfg, run):
    run.save(error="")
    try:
        advance_stages(cfg, run)
    except FlowError as e:
        run.save(error=str(e)[:3000])
        raise
    finally:
        run.checkpoint()


def advance_stages(cfg, run):
    gw = Gateway(cfg, run)
    while run["stage"] != "done":
        stage = run["stage"]
        say(f"▶ {NAMES[stage]}")
        run.checkpoint()
        if stage == "ba":
            stage_ba(cfg, gw, run)
            blocking = [q for q in run["ba"]["questions"] if q["blocking"]]
            if blocking or run["pause"]:
                run.save(waiting="ba")
                return show_wait(run, blocking)
            run.save(stage="sa")
        elif stage == "sa":
            stage_sa(cfg, gw, run)
            if run["pause"]:
                run.save(waiting="sa")
                return show_wait(run, [])
            run.save(stage="dev")
        elif stage == "dev":
            stage_dev(cfg, gw, run, say)
            run.save(stage="review")
        elif stage == "review":
            stage_review(cfg, gw, run, say)
            run.save(stage="pr")
        elif stage == "pr":
            stage_pr(cfg, run)
            run.save(stage="done")
    say(f"✔ {'PR sẵn sàng để bạn review' if run['ready'] else 'PR NHÁP, còn vấn đề chặn'}: {run['pr']['url']}")
    say(f"  Đã dùng {run['tokens']:,} token")


def show_wait(run, blocking):
    say(f"⏸ Chờ bạn. Tài liệu: {run.worktree / 'docs' / 'features' / run['slug']}")
    for q in blocking:
        say(f"  {q['id']}: {q['question']}\n      đề xuất: {q['recommended']}")
    say(f"  Đồng ý (dùng phương án đề xuất):  python -m featureflow continue {run['slug']}")
    say(f"  Trả lời hoặc yêu cầu sửa:         python -m featureflow continue {run['slug']} --note \"...\"")


def resume(cfg, run, note):
    waiting = run["waiting"]
    if note and not waiting:
        raise FlowError("Chỉ dùng --note khi flow đang chờ bạn sau bước BA hoặc SA.")
    if waiting and note:
        run.save(**{f"notes_{waiting}": run.get(f"notes_{waiting}", []) + [note]})
    elif waiting:
        run.save(stage={"ba": "sa", "sa": "dev"}[waiting])
    run.save(waiting="")


def main(argv=None):
    for stream in (sys.stdout, sys.stderr):  # Windows consoles are often not UTF-8
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8", errors="replace")
    p = argparse.ArgumentParser(prog="featureflow", description="Ý tưởng → BA → SA → code → review → PR")
    p.add_argument("--config", default="flow.toml")
    p.add_argument("--runs", type=Path, default=HOME, help="nơi lưu trạng thái và worktree")
    sub = p.add_subparsers(dest="cmd", required=True)
    n = sub.add_parser("new", help="bắt đầu một feature")
    n.add_argument("idea", nargs="?")
    n.add_argument("--idea-file")
    n.add_argument("--repo", default=".")
    n.add_argument("--slug")
    n.add_argument("--pause", action="store_true", help="dừng để bạn duyệt sau BA và sau SA")
    c = sub.add_parser("continue", help="chạy tiếp sau khi dừng hoặc lỗi")
    c.add_argument("slug")
    c.add_argument("--note")
    c.add_argument("--repo", help="chỉ cần khi chạy tiếp trên máy khác")
    sub.add_parser("status", help="liệt kê các feature")
    args = p.parse_args(argv)
    try:
        if args.cmd == "status":
            for f in sorted(args.runs.glob("*/state.json")):
                r = Run(f.parent)
                say(f"{r['slug']:<40} {r['stage']:<7} {'chờ bạn' if r['waiting'] else '':<8} {r.get('pr', {}).get('url', '')}")
            return 0
        cfg = load_config(args.config)
        if args.cmd == "new":
            run = start(cfg, args)
        else:
            run = Run(args.runs / args.slug)
            if not run.data:
                raise FlowError(f"Không có feature '{args.slug}'. Xem: status")
            ensure_worktree(cfg, run, args.repo)
            resume(cfg, run, args.note)
        advance(cfg, run)
        return 0
    except FlowError as e:
        print(f"✖ {e}", file=sys.stderr)
        return 1
    except KeyboardInterrupt:
        print("\nĐã dừng. Chạy continue để làm tiếp.", file=sys.stderr)
        return 130
