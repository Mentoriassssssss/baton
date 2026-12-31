import argparse
import re
import sys
from pathlib import Path

from . import gates
from .agents import make_gateway
from .core import FlowError, Run, load_config, slugify
from .repo import git
from .stages import can_build, finished, stage_ba, stage_dev, stage_plan, stage_pr, stage_review, stage_sa
from .sync import collect

HOME = Path.home() / ".baton"
NAMES = {"ba": "BA phân tích", "sa": "SA thiết kế", "plan": "PM chia task", "dev": "Dev viết code", "review": "Reviewer", "pr": "Tạo PR"}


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
             stage="ba", auto=args.auto, config=str(Path(args.config).resolve()))
    gates.open_ticket(run, "ba", "user", "idea", "Ý tưởng mới", idea.strip(), status="accepted")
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
    unfinished = ("failed", "running")  # left by a run that stopped halfway: do these tasks again
    run.save(error="", task_state={i: s for i, s in run.get("task_state", {}).items() if s["status"] not in unfinished})
    try:
        advance_stages(cfg, run)
    except FlowError as e:
        run.save(error=str(e)[:3000])
        raise
    finally:
        run.checkpoint()


def advance_stages(cfg, run):
    gw = make_gateway(cfg, run)

    def step(name):
        run.save(stage=name)
        say(f"▶ {NAMES[name]}")
        run.checkpoint()

    while True:
        collect(run)
        gate = next((g for g in gates.GATES if gates.tickets(run, "accepted", g)), None)  # upstream first
        if gate:
            step({"ba": "ba", "sa": "sa", "delivery": "plan"}[gate])
            {"ba": stage_ba, "sa": stage_sa, "delivery": stage_plan}[gate](cfg, gw, run)
        elif can_build(run):
            if not finished(run):
                step("dev")
                stage_dev(cfg, gw, run, say, collect)
            if finished(run) and can_build(run):
                step("review")
                if stage_review(cfg, gw, run, say) and not collect(run):
                    step("pr")
                    stage_pr(cfg, run)
        else:
            run.save(stage="done" if run.get("delivered") and not gates.tickets(run, "pending") else "wait")
            run.checkpoint()
            if not collect(run):  # a decision may have arrived while the last step was ending
                break
    show_result(run)


def show_result(run):
    if run["stage"] == "done":
        say(f"✔ {'PR sẵn sàng để bạn review' if run['ready'] else 'PR NHÁP, còn vấn đề chặn'}: {run['pr']['url']}")
    for t in gates.tickets(run, "pending"):
        say(f"⏸ Cổng {gates.GATES[t['gate']]}: {t['id']} từ {t['from']}: {t['title']}")
        for ask in gates.needs_decision(run, t["from"]) if t["kind"] == "handoff" else []:
            say(f"    {ask}")
        ways = ["accept", *(f"forward --to {g}" for g in gates.targets(t)), 'back --note "..."', *(['reject --note "..."'] if t["kind"] == "return" else [])]
        say(f"    python -m baton decide {run['slug']} {t['id']} {' | '.join(ways)}")
    say(f"  Đã dùng {run.get('tokens', 0):,} token")


def main(argv=None):
    for stream in (sys.stdout, sys.stderr):  # Windows consoles are often not UTF-8
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8", errors="replace")
    p = argparse.ArgumentParser(prog="baton", description="Ý tưởng → BA → SA → task → code → review → PR")
    p.add_argument("--config", default="flow.toml")
    p.add_argument("--runs", type=Path, default=HOME, help="nơi lưu trạng thái và worktree")
    sub = p.add_subparsers(dest="cmd", required=True)
    n = sub.add_parser("new", help="bắt đầu một feature")
    n.add_argument("idea", nargs="?")
    n.add_argument("--idea-file")
    n.add_argument("--repo", default=".")
    n.add_argument("--slug")
    n.add_argument("--auto", action="store_true", help="tự nhận phiếu bàn giao khi không còn gì chặn; phiếu trả ngược vẫn chờ bạn")
    c = sub.add_parser("continue", help="chạy tiếp sau khi dừng hoặc lỗi")
    c.add_argument("slug")
    c.add_argument("--repo", help="chỉ cần khi chạy tiếp trên máy khác")
    d = sub.add_parser("decide", help="quyết định một phiếu ở cổng, rồi chạy tiếp")
    d.add_argument("slug")
    d.add_argument("ticket")
    d.add_argument("decision", choices=["accept", "forward", "back", "reject"])
    d.add_argument("--to", choices=["ba", "sa"], default="", help="nơi nhận khi forward")
    d.add_argument("--note", default="", help='góp ý; dòng "Q-01: ..." là câu trả lời')
    q = sub.add_parser("request", help="gửi yêu cầu mới cho một bộ phận, rồi chạy tiếp")
    q.add_argument("slug")
    q.add_argument("to", choices=list(gates.GATES))
    q.add_argument("note")
    sub.add_parser("status", help="liệt kê các feature")
    args = p.parse_args(argv)
    try:
        if args.cmd == "status":
            for f in sorted(args.runs.glob("*/state.json")):
                r = Run(f.parent)
                say(f"{r['slug']:<40} {r['stage']:<7} {f"{len(gates.tickets(r, 'pending'))} phiếu" if gates.tickets(r, 'pending') else '':<8} {r.get('pr', {}).get('url', '')}")
            return 0
        cfg = load_config(args.config)
        if args.cmd == "new":
            run = start(cfg, args)
        else:
            run = Run(args.runs / args.slug)
            if not run.data:
                raise FlowError(f"Không có feature '{args.slug}'. Xem: status")
            if not run.get("tickets"):
                raise FlowError("Feature này tạo bằng bản Baton cũ, chưa có cổng duyệt. Hãy tạo lại từ ý tưởng.")
            ensure_worktree(cfg, run, getattr(args, "repo", None))
            if args.cmd in ("decide", "request"):
                gates.decide(run, {"decision": "request", "by": "cli", **vars(args)})
        advance(cfg, run)
        return 0
    except FlowError as e:
        print(f"✖ {e}", file=sys.stderr)
        return 1
    except KeyboardInterrupt:
        print("\nĐã dừng. Chạy continue để làm tiếp.", file=sys.stderr)
        return 130
