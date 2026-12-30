# Baton

Ý tưởng → BA (rules, yêu cầu) → soát điểm mù → SA (thiết kế) → soát → PM (chia task, phụ thuộc) → Dev (chạy song song phần độc lập) → Reviewer → PR → **bạn review và merge**.

Tool không merge, không deploy, không đụng tới thư mục làm việc của bạn: mỗi feature chạy trong một git worktree riêng.

## Hai cách chạy

- **Trên máy bạn:** phần Cài và Dùng bên dưới.
- **Từ web:** đăng nhập bằng GitHub, agent chạy bằng GitHub Actions trong repo của từng người. Xem [Bản web](#bản-web).

## Cài

Cần Python 3.11+, git, và [GitHub CLI](https://cli.github.com) đã `gh auth login`. Không cần cài thư viện Python nào.

1. Chép `flow.example.toml` thành `flow.toml`, điền gateway, model và lệnh `checks` của dự án.
2. Đặt key vào biến môi trường:
   - PowerShell: `$env:AI_GATEWAY_KEY = "..."`
   - bash: `export AI_GATEWAY_KEY=...`

## Dùng

Chạy trong thư mục này:

```
python -m baton new "Cho phép người dùng xuất báo cáo ra Excel" --repo D:\code\du-an --slug export-excel
python -m baton new --idea-file y-tuong.md --repo D:\code\du-an --auto
python -m baton continue export-excel
python -m baton decide export-excel P-02 back --note "Q-01: Chỉ admin được xuất"
python -m baton decide export-excel P-05 accept
python -m baton status
```

- Mỗi lần chuyển giữa BA, SA và Delivery là một phiếu chờ bạn ở cổng, kể cả khi bước sau trả ngược về. `--auto` tự nhận phiếu bàn giao không có gì chặn; phiếu trả ngược vẫn chờ bạn.
- Lỗi giữa chừng (mạng, hết ngân sách token): chạy `continue`, tool làm tiếp từ bước dang dở.
- Trạng thái, worktree và nhật ký nằm ở `~/.baton/<slug>/`.

## Gắn bộ skill của bạn

Đặt file `.md` vào `skills/<vai trò>` (`ba`, `auditor`, `sa`, `pm`, `dev`, `reviewer`). Mọi file `.md` trong thư mục của role được gửi cho role đó, `SKILL.md` đứng đầu.
Định dạng kết quả nằm trong `baton/stages.py`, không nằm trong skill, nên thay skill không làm hỏng flow.

## Phần do code kiểm tra, không giao cho AI

- Câu trích trong rule phải có nguyên văn; không có thì phải ghi là giả định.
- Người soát phải kết luận từng mục bắt buộc; vấn đề chặn chưa xử lý thì không đi tiếp.
- Task không phụ thuộc vòng tròn; hai task cùng sửa một file không chạy song song.
- Mọi yêu cầu phải có user story, có phần thiết kế, có task và có dòng kết luận của reviewer.
- Lệnh `checks` chạy sau mỗi task và trước khi review.
- Còn lỗi chặn, yêu cầu chưa đạt hoặc checks lỗi: dev sửa thêm. Hết số vòng mà vẫn còn thì PR là **draft**.
- Agent không đọc/ghi được `.git`, `.env`, file key hay ngoài repo; không sửa được `.github/`.

## An toàn

- `checks` chạy code do AI viết **ngay trên máy bạn**. Đặt `project.container` để chúng chạy trong Docker, chỉ thấy thư mục dự án. Không đặt thì tool vẫn ẩn các biến môi trường có tên chứa KEY/TOKEN/SECRET/PASSWORD/CREDENTIAL, nhưng code đọc được file trên máy. Trong cả hai trường hợp code vẫn dùng được mạng.
- Nội dung repo được gửi tới gateway. Chỉ dùng với dự án được phép.
- Bật branch protection cho `main` và bắt buộc có người approve.

## Bản web

### Người dùng
1. Đăng nhập bằng GitHub, cài Baton cho repo muốn dùng, rồi tạo project và chọn repo cho nó. Mỗi repo gắn với một project.
2. Trong Cài đặt project, điền cấu hình agent. Baton mở một PR thêm `.baton/config.toml` và `.github/workflows/baton.yml`.
3. Thêm secret `AI_GATEWAY_KEY`, bật "Allow GitHub Actions to create and approve pull requests", rồi merge PR.
4. Nhập ý tưởng.

Phút Actions và tiền AI tính vào tài khoản của chủ repo. Trạng thái nằm ở nhánh `baton-state` của repo đó, nên **repo public thì ý tưởng và nhật ký cũng public**.
PR do GitHub Actions tạo có thể không tự kích hoạt CI của repo; khi đó đóng rồi mở lại PR.

### Người vận hành
1. Repo Baton phải **public**, vì workflow trong repo của người khác gọi tới `.github/workflows/run.yml` ở đây.
2. Tạo GitHub App bằng [liên kết điền sẵn này](https://github.com/settings/apps/new?name=baton-flow&description=T%E1%BB%AB+%C3%BD+t%C6%B0%E1%BB%9Fng+t%E1%BB%9Bi+Pull+Request&url=https%3A%2F%2Fbaton-drab.vercel.app&callback_urls%5B%5D=https%3A%2F%2Fbaton-drab.vercel.app%2Fapi%2Fauth%2Fcallback&setup_url=https%3A%2F%2Fbaton-drab.vercel.app&public=true&webhook_active=false&contents=write&actions=write&workflows=write&pull_requests=write&metadata=read). Quyền: Contents, Actions, Workflows, Pull requests (ghi). Không cần webhook hay private key.
3. Vercel, Root Directory là `web`, biến môi trường:
   - `GITHUB_APP_SLUG`: tên trong địa chỉ `github.com/apps/<tên>`.
   - `GITHUB_APP_CLIENT_ID`
   - `GITHUB_APP_CLIENT_SECRET`: cũng dùng để mã hóa phiên đăng nhập; đổi nó thì mọi người phải đăng nhập lại.

Ai ghi được vào nhánh `main` của repo này đều thay đổi được đoạn mã chạy bằng key và token của mọi người dùng. Hãy bảo vệ nhánh `main` và bật xác thực hai lớp.
Đổi tên hoặc fork repo thì sửa `ENGINE` trong `web/lib/server.js` và `repository` trong `.github/workflows/run.yml`.

## Test

- `python -m unittest discover -s tests` (Linux/macOS; dùng gateway giả, không tốn token)
- `cd web && npm test`
