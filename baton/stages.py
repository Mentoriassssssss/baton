"""BA -> SA -> Dev -> Reviewer -> PR. Code, not the model, decides when a step is good enough."""
import json

from .core import FlowError
from .repo import Toolbox, commit, diff_lines, failures, git, run_checks, run_command, sh

BA_CONTRACT = """{"title": "...", "summary": "...",
 "actors": ["..."], "in_scope": ["..."], "out_of_scope": ["..."],
 "requirements": [{"id": "FR-01", "kind": "functional | nonfunctional", "text": "một điều kiểm chứng được",
   "quote": "trích nguyên văn từ ý tưởng; để rỗng nếu là giả định"}],
 "stories": [{"id": "US-01", "as_a": "...", "i_want": "...", "so_that": "...",
   "acceptance": ["Given ... When ... Then ..."], "covers": ["FR-01"]}],
 "questions": [{"id": "Q-01", "question": "...", "recommended": "phương án đề xuất", "blocking": false}]}
ID yêu cầu là FR-nn (chức năng) hoặc NFR-nn (phi chức năng)."""

SA_CONTRACT = """{"overview": "...", "decisions": [{"title": "...", "reason": "...", "alternatives": "..."}],
 "components": [{"name": "...", "change": "..."}], "data_changes": ["..."],
 "api": [{"operation": "...", "request": "...", "response": "...", "errors": "..."}],
 "flow": "các bước xử lý chính", "risks": ["..."],
 "tasks": [{"id": "T-01", "title": "...", "description": "đủ để dev làm mà không phải đoán",
   "files": ["đường/dẫn"], "covers": ["FR-01"]}]}
Task xếp theo thứ tự làm. Mỗi task là một commit chạy được và gồm cả test của nó."""

REVIEW_CONTRACT = """{"summary": "...",
 "coverage": [{"id": "FR-01", "status": "met | partial | missing", "evidence": "file và test chứng minh"}],
 "findings": [{"severity": "blocking | important | nit", "file": "đường/dẫn", "line": 12,
   "title": "...", "detail": "tình huống cụ thể gây lỗi", "suggestion": "..."}]}
line là số dòng trong bản MỚI của file."""


def as_json(value):
    return json.dumps(value, ensure_ascii=False, indent=1)


def unique(items, label):
    ids = [i["id"] for i in items]
    return [f"{label}: id {x} bị trùng" for x in sorted({x for x in ids if ids.count(x) > 1})]


def uncovered(wanted, items, label):
    seen = {c for i in items for c in i["covers"]}
    return ([f"{x} chưa có {label} nào phủ" for x in sorted(wanted - seen)]
            + [f"{label} nhắc tới id không tồn tại: {x}" for x in sorted(seen - wanted)])


def req_ids(run):
    return {r["id"] for r in run["ba"]["requirements"]}


# ---------- BA ----------

def stage_ba(cfg, gw, run):
    source = " ".join((run["idea"] + " " + " ".join(run.get("notes_ba", []))).split()).lower()
    limit = cfg["limits"]["max_questions"]

    def check(v):
        errors = unique(v["requirements"], "requirements") + unique(v["stories"], "stories")
        if not v["requirements"] or not v["title"]:
            errors.append("Thiếu title hoặc requirements")
        for r in v["requirements"]:
            if not r["id"].startswith(("FR-", "NFR-")):
                errors.append(f"id {r['id']} phải là FR-nn hoặc NFR-nn")
            if r["quote"] and " ".join(r["quote"].split()).lower() not in source:
                errors.append(f"{r['id']}: quote không có nguyên văn trong ý tưởng; sửa lại hoặc để rỗng")
        errors += [f"{s['id']} chưa có acceptance" for s in v["stories"] if not s["acceptance"]]
        errors += uncovered({r["id"] for r in v["requirements"]}, v["stories"], "user story")
        if len(v["questions"]) > limit:
            errors.append(f"Tối đa {limit} câu hỏi; giữ câu quan trọng nhất, còn lại chọn mặc định hợp lý")
        srs_md(v), stories_md(v)  # fails here, not later, when a field is missing
        return errors

    prompt = f"# Ý TƯỞNG FEATURE\n{run['idea']}"
    if run.get("notes_ba"):
        prompt += "\n\n# TRẢ LỜI VÀ GÓP Ý CỦA NGƯỜI DÙNG (ưu tiên hơn ý tưởng ban đầu)\n- " + "\n- ".join(run["notes_ba"])
        if run.get("ba"):
            prompt += "\n\n# BẢN TRƯỚC, cần cập nhật\n" + as_json(run["ba"])
    prompt += "\n\nPhân tích thành yêu cầu, user story. Đọc repo để hiểu sản phẩm hiện có."
    ba = gw.structured("ba", prompt, BA_CONTRACT, check, Toolbox(cfg, run.worktree))
    run.save(ba=ba)
    write_docs(run, {"01-srs.md": srs_md(ba), "02-user-stories.md": stories_md(ba)}, f"docs: SRS và user stories cho {ba['title']}")
    push(cfg, run)


def srs_md(ba):
    out = [f"# SRS: {ba['title']}", "", ba["summary"], ""]
    for title, key in (("Người dùng", "actors"), ("Trong phạm vi", "in_scope"), ("Ngoài phạm vi", "out_of_scope")):
        out += [f"## {title}", "", *[f"- {x}" for x in ba[key]], ""]
    out += ["## Yêu cầu", ""]
    for r in ba["requirements"]:
        out.append(f"- **{r['id']}** {r['text']}  \n  " + (f"Nguồn: \"{r['quote']}\"" if r["quote"] else "_Giả định của AI_"))
    out += ["", "## Câu hỏi mở", ""]
    out += [f"- **{q['id']}**{' (chặn)' if q['blocking'] else ''} {q['question']}  \n  Đang dùng: {q['recommended']}"
            for q in ba["questions"]] or ["Không có."]
    return "\n".join(out) + "\n"


def stories_md(ba):
    out = [f"# User stories: {ba['title']}", ""]
    for s in ba["stories"]:
        out += [f"## {s['id']}", "", f"Là {s['as_a']}, tôi muốn {s['i_want']}, để {s['so_that']}.", "",
                f"Phủ: {', '.join(s['covers'])}", "", *[f"- [ ] {a}" for a in s["acceptance"]], ""]
    return "\n".join(out)


# ---------- SA ----------

def stage_sa(cfg, gw, run):
    limit = cfg["limits"]["max_tasks"]

    def check(v):
        errors = unique(v["tasks"], "tasks") + uncovered(req_ids(run), v["tasks"], "task")
        errors += [f"{t['id']} thiếu mô tả" for t in v["tasks"] if not t["description"] or not t["title"]]
        if len(v["tasks"]) > limit:
            errors.append(f"Tối đa {limit} task; feature quá lớn thì gộp lại")
        design_md(run["ba"], v)  # fails here, not later, when a field is missing
        return errors

    prompt = f"# TÀI LIỆU BA\n{as_json(run['ba'])}\n\n# FILE TRONG REPO\n{Toolbox(cfg, run.worktree).run('list_files', '{}')}"
    if run.get("notes_sa"):
        prompt += "\n\n# GÓP Ý CỦA NGƯỜI DÙNG\n- " + "\n- ".join(run["notes_sa"])
        if run.get("sa"):
            prompt += "\n\n# BẢN TRƯỚC, cần cập nhật\n" + as_json(run["sa"])
    prompt += "\n\nĐọc mã liên quan trước, rồi thiết kế giải pháp vừa với kiến trúc hiện có."
    sa = gw.structured("sa", prompt, SA_CONTRACT, check, Toolbox(cfg, run.worktree))
    run.save(sa=sa)
    write_docs(run, {"03-design.md": design_md(run["ba"], sa)}, f"docs: thiết kế cho {run['ba']['title']}")
    push(cfg, run)


def design_md(ba, sa):
    out = [f"# Thiết kế: {ba['title']}", "", sa["overview"], "", "## Quyết định", ""]
    out += [f"- **{d['title']}**: {d['reason']} Phương án khác: {d['alternatives']}" for d in sa["decisions"]]
    out += ["", "## Thành phần thay đổi", "", *[f"- **{c['name']}**: {c['change']}" for c in sa["components"]]]
    out += ["", "## Dữ liệu", "", *([f"- {d}" for d in sa["data_changes"]] or ["Không đổi."])]
    out += ["", "## API", ""]
    out += [f"- `{a['operation']}`  \n  Request: {a['request']}  \n  Response: {a['response']}  \n  Lỗi: {a['errors']}"
            for a in sa["api"]] or ["Không đổi."]
    out += ["", "## Luồng xử lý", "", str(sa["flow"]), "", "## Rủi ro", "", *[f"- {r}" for r in sa["risks"]], "", "## Task", ""]
    for t in sa["tasks"]:
        out += [f"### {t['id']} {t['title']}", "", t["description"], "",
                f"File: {', '.join(t['files'])}  ", f"Phủ: {', '.join(t['covers'])}", ""]
    return "\n".join(out)


def write_docs(run, files, message):
    folder = f"docs/features/{run['slug']}"
    (run.worktree / folder).mkdir(parents=True, exist_ok=True)
    for name, text in files.items():
        (run.worktree / folder / name).write_text(text, encoding="utf-8", newline="\n")
    commit(run.worktree, message, [f"{folder}/{n}" for n in files])


# ---------- Dev ----------

def stage_dev(cfg, gw, run, say):
    tree = run.worktree
    if cfg["project"]["setup"] and not run.get("setup_done"):
        say("  cài đặt dự án")
        passed, output = run_command(cfg, tree, cfg["project"]["setup"])
        if not passed:
            raise FlowError("Lệnh setup lỗi:\n" + output[-1500:])
        run.save(setup_done=True)
    if run.get("baseline") is None:
        run.save(baseline=[r["command"] for r in run_checks(cfg, tree) if not r["passed"]])
        if run["baseline"]:
            say("  Lưu ý: trước khi AI sửa, các lệnh này đã lỗi sẵn: " + ", ".join(run["baseline"]))
    done = run.get("tasks_done", [])
    for task in run["sa"]["tasks"]:
        if task["id"] in done:
            continue
        say(f"  {task['id']} {task['title']}")
        prompt = (f"# TASK CẦN LÀM\n{as_json(task)}\n\n# YÊU CẦU VÀ USER STORY\n{as_json(run['ba'])}\n\n"
                  f"# THIẾT KẾ\n{as_json({k: v for k, v in run['sa'].items() if k != 'tasks'})}\n\n"
                  f"Các task đã xong: {', '.join(done) or 'chưa có'}. Chỉ làm task này, kèm test.")
        implement(cfg, gw, run, prompt, f"feat({run['slug']}): {task['id']} {task['title']}", say)
        push(cfg, run)  # after each task, so another machine can continue from here
        done = done + [task["id"]]
        run.save(tasks_done=done)
        run.checkpoint()


def implement(cfg, gw, run, prompt, message, say):
    tree = run.worktree
    git(tree, "reset", "--hard", "-q")  # own worktree: drop what an interrupted task left behind
    git(tree, "clean", "-fdq")
    box = Toolbox(cfg, tree, write=True)
    text, messages = gw.agent("dev", prompt, box)
    for attempt in range(cfg["limits"]["fix_attempts"] + 1):
        results = run_checks(cfg, tree)
        bad = failures(results)
        if not bad:
            break
        if attempt == cfg["limits"]["fix_attempts"]:
            say("    kiểm tra vẫn lỗi, ghi lại để reviewer và PR nêu rõ")
            break
        say(f"    kiểm tra lỗi, sửa lần {attempt + 1}")
        messages.append({"role": "user", "content": "Lệnh kiểm tra bị lỗi. Sửa nguyên nhân, không xóa hay nới lỏng test:\n" + bad})
        text = gw._loop("dev", messages, box)
    if not commit(tree, message, box.changed):
        say("    không có thay đổi nào để commit")
    run.log(event="implement", message=message, changed=sorted(box.changed), answer=text[:2000])


def push(cfg, run):
    git(run.worktree, "push", "-u", cfg["project"]["remote"], run["branch"])


# ---------- Reviewer ----------

def feature_diff(run):
    return git(run.worktree, "diff", "--no-color", "--no-ext-diff", "--src-prefix=a/", "--dst-prefix=b/",
               run["base_sha"], "HEAD", "--", ".", ":(exclude)docs/features")


def is_blocking(review):
    return any(f["severity"] == "blocking" for f in review["findings"]) or any(c["status"] != "met" for c in review["coverage"])


def stage_review(cfg, gw, run, say):
    rounds = cfg["limits"]["review_rounds"]
    while True:
        n = run.get("review_round", 0)
        checks = run_checks(cfg, run.worktree)
        review = review_once(cfg, gw, run, checks)
        ok = not is_blocking(review) and all(c["passed"] for c in checks)
        run.save(review=review, checks=[{k: c[k] for k in ("command", "passed")} for c in checks], ready=ok)
        run.checkpoint()
        say(f"  vòng {n + 1}: {'đạt' if ok else 'còn vấn đề chặn'}, {len(review['findings'])} nhận xét")
        if ok or n >= rounds:
            return
        prompt = (f"# REVIEWER YÊU CẦU SỬA\n{as_json(review)}\n\n# KẾT QUẢ KIỂM TRA\n{failures(checks) or 'Đạt'}\n\n"
                  f"# YÊU CẦU\n{as_json(run['ba'])}\n\n# THIẾT KẾ\n{as_json(run['sa'])}\n\n"
                  "Sửa các mục blocking, important và yêu cầu chưa met. Nhận xét nào sai thì giải thích, đừng sửa bừa.")
        implement(cfg, gw, run, prompt, f"fix({run['slug']}): sửa theo review vòng {n + 1}", say)
        push(cfg, run)
        run.save(review_round=n + 1)


def review_once(cfg, gw, run, checks):
    diff, cap = feature_diff(run), cfg["limits"]["diff_chars"]
    if not diff.strip():
        raise FlowError("Dev không tạo ra thay đổi code nào, nên không có gì để review.")
    note = ""
    if len(diff) > cap:
        names = git(run.worktree, "diff", "--name-only", run["base_sha"], "HEAD")
        note = f"\n[Diff bị cắt ở {cap} ký tự. Phải dùng read_file để đọc hết các file sau:]\n{names}"
    run.save(diff_truncated=bool(note))

    def check(v):
        errors = []
        if {c["id"] for c in v["coverage"]} != req_ids(run) or len(v["coverage"]) != len(req_ids(run)):
            errors.append("coverage phải có đúng một dòng cho mỗi yêu cầu: " + ", ".join(sorted(req_ids(run))))
        errors += [f"{c['id']}: status không hợp lệ" for c in v["coverage"] if c["status"] not in ("met", "partial", "missing")]
        for f in v["findings"]:
            if f["severity"] not in ("blocking", "important", "nit"):
                errors.append(f"severity không hợp lệ: {f['severity']}")
            f["title"], f["detail"], f["suggestion"], f["file"], f["line"]
        [c["evidence"] for c in v["coverage"]], v["summary"]
        return errors

    prompt = (f"# YÊU CẦU VÀ USER STORY\n{as_json(run['ba'])}\n\n# THIẾT KẾ\n{as_json(run['sa'])}\n\n"
              f"# KẾT QUẢ KIỂM TRA\n{failures(checks) or 'Tất cả đạt' if checks else 'Dự án chưa cấu hình lệnh kiểm tra'}\n\n"
              f"# DIFF\n{diff[:cap]}{note}\n\nReview độc lập. Đọc thêm file xung quanh khi cần.")
    return gw.structured("reviewer", prompt, REVIEW_CONTRACT, check, Toolbox(cfg, run.worktree))


# ---------- PR ----------

def stage_pr(cfg, run):
    tree, slug = run.worktree, run["slug"]
    push(cfg, run)
    found = json.loads(sh(["gh", "pr", "list", "--head", run["branch"], "--state", "open", "--json", "number,url"], tree) or "[]")
    if not found:
        args = ["gh", "pr", "create", "--base", cfg["project"]["base"], "--head", run["branch"],
                "--title", run["ba"]["title"], "--body-file", "-"]
        try:
            sh(args + ([] if run["ready"] else ["--draft"]), tree, stdin=pr_body(cfg, run))
        except FlowError as e:
            if "not permitted to create" in str(e):
                raise FlowError("Repo chưa cho GitHub Actions tạo PR. Vào Settings → Actions → General, bật "
                                "'Allow GitHub Actions to create and approve pull requests', rồi chạy tiếp.") from None
            if "draft pull requests are not supported" not in str(e).lower():
                raise
            sh([*args[:-1], "-", "--title", "[NHÁP] " + run["ba"]["title"]], tree, stdin=pr_body(cfg, run))
        found = json.loads(sh(["gh", "pr", "list", "--head", run["branch"], "--state", "open", "--json", "number,url"], tree))
        if not found:
            raise FlowError("Đã tạo PR nhưng GitHub chưa trả về. Chạy continue để thử lại.")
    run.save(pr=found[0])
    if not run.get("review_posted"):
        sh(["gh", "api", "--method", "POST", f"repos/{{owner}}/{{repo}}/pulls/{found[0]['number']}/reviews", "--input", "-"],
           tree, stdin=json.dumps(review_payload(run)))
        run.save(review_posted=True)


ICON = {"blocking": "🔴 Chặn", "important": "🟠 Quan trọng", "nit": "⚪ Nhỏ"}


def review_payload(run):
    lines, comments, rest = diff_lines(feature_diff(run)), [], []
    for f in run["review"]["findings"]:
        text = f"**{ICON[f['severity']]}: {f['title']}**\n\n{f['detail']}\n\nĐề xuất: {f['suggestion']}"
        if isinstance(f["line"], int) and f["line"] in lines.get(f["file"], ()):
            comments.append({"path": f["file"], "line": f["line"], "side": "RIGHT", "body": text})
        else:
            rest.append(f"`{f['file']}`: {text}")
    body = "\n\n".join([f"**AI reviewer** (chỉ nhận xét, không approve)\n\n{run['review']['summary']}", *rest])
    return {"commit_id": git(run.worktree, "rev-parse", "HEAD").strip(), "event": "COMMENT", "body": body, "comments": comments}


def cell(text):
    return str(text).replace("|", "\\|").replace("\n", " ")


def pr_body(cfg, run):
    ba, review, folder = run["ba"], run["review"], f"docs/features/{run['slug']}"
    texts = {r["id"]: r["text"] for r in ba["requirements"]}
    out = [ba["summary"], "", f"Tài liệu: `{folder}/` (SRS, user stories, thiết kế)", ""]
    if not run["ready"]:
        out += ["> **PR nháp:** sau các vòng sửa vẫn còn kiểm tra lỗi hoặc yêu cầu chưa đạt.", ""]
    if run.get("diff_truncated"):
        out += ["> Diff lớn nên không gửi hết cho AI reviewer trong một lần. Hãy xem kỹ hơn bình thường.", ""]
    out += ["## Yêu cầu", "", "| ID | Yêu cầu | Trạng thái | Bằng chứng |", "|---|---|---|---|"]
    out += [f"| {c['id']} | {cell(texts[c['id']])} | {c['status']} | {cell(c['evidence'])} |" for c in review["coverage"]]
    out += ["", "## Kiểm tra", ""]
    out += [f"- {'✅' if c['passed'] else '❌'} `{c['command']}`" + (" (đã lỗi sẵn trước feature này)" if c["command"] in run["baseline"] else "")
            for c in run["checks"]] or ["Chưa cấu hình lệnh kiểm tra nào."]
    assumed = [f"- {r['id']}: {r['text']}" for r in ba["requirements"] if not r["quote"]]
    assumed += [f"- {q['question']} → {q['recommended']}" for q in ba["questions"]]
    out += ["", "## Giả định cần bạn xác nhận", "", *(assumed or ["Không có."])]
    return "\n".join(out) + "\n"
