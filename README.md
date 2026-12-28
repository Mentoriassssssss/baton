# featureflow

Ý tưởng → BA (SRS, user stories) → SA (thiết kế, task) → Dev (code, test, commit, push) → Reviewer (review, trả về sửa, tạo PR) → **bạn review và merge**.

Tool không merge, không deploy, không đụng tới thư mục làm việc của bạn: mỗi feature chạy trong một git worktree riêng.

## Hai cách chạy

- **Trên máy bạn:** phần Cài và Dùng bên dưới.
- **Từ web:** giao diện trên Vercel, agent chạy bằng GitHub Actions. Xem [Triển khai web](#triển-khai-web).

## Cài

Cần Python 3.11+, git, và [GitHub CLI](https://cli.github.com) đã `gh auth login`. Không cần cài thư viện Python nào.

1. Chép `flow.example.toml` thành `flow.toml`, điền gateway, model và lệnh `checks` của dự án.
2. Đặt key vào biến môi trường:
   - PowerShell: `$env:AI_GATEWAY_KEY = "..."`
   - bash: `export AI_GATEWAY_KEY=...`

## Dùng

Chạy trong thư mục này:

```
python -m featureflow new "Cho phép người dùng xuất báo cáo ra Excel" --repo D:\code\du-an --slug export-excel
python -m featureflow new --idea-file y-tuong.md --repo D:\code\du-an --pause
python -m featureflow continue export-excel
python -m featureflow continue export-excel --note "Chỉ admin được xuất"
python -m featureflow status
```

- Mặc định chạy thẳng tới PR, chỉ dừng khi BA có câu hỏi chặn. `--pause` dừng thêm sau BA và sau SA để bạn duyệt.
- Lỗi giữa chừng (mạng, hết ngân sách token): chạy `continue`, tool làm tiếp từ bước dang dở.
- Trạng thái, worktree và nhật ký nằm ở `~/.featureflow/<slug>/`.

## Gắn bộ skill của bạn

Đặt file `.md` vào `skills/ba`, `skills/sa`, `skills/dev`, `skills/reviewer`. Mọi file `.md` trong thư mục của role được gửi cho role đó, `SKILL.md` đứng đầu.
Định dạng kết quả nằm trong `featureflow/stages.py`, không nằm trong skill, nên thay skill không làm hỏng flow.

## Phần do code kiểm tra, không giao cho AI

- Câu BA trích từ ý tưởng phải có nguyên văn; không có thì phải ghi là giả định.
- Mọi yêu cầu phải có user story, có task và có dòng kết luận của reviewer.
- Lệnh `checks` chạy sau mỗi task và trước khi review.
- Còn lỗi chặn, yêu cầu chưa đạt hoặc checks lỗi: dev sửa thêm. Hết số vòng mà vẫn còn thì PR là **draft**.
- Agent không đọc/ghi được `.git`, `.env`, file key hay ngoài repo; không sửa được `.github/`.

## An toàn

- `checks` chạy code do AI viết **ngay trên máy bạn**. Đặt `project.container` để chúng chạy trong Docker, chỉ thấy thư mục dự án. Không đặt thì tool vẫn ẩn các biến môi trường có tên chứa KEY/TOKEN/SECRET/PASSWORD/CREDENTIAL, nhưng code đọc được file trên máy. Trong cả hai trường hợp code vẫn dùng được mạng.
- Nội dung repo được gửi tới gateway. Chỉ dùng với dự án được phép.
- Bật branch protection cho `main` và bắt buộc có người approve.

## Triển khai web

1. **Repo:** đẩy thư mục này lên một repo GitHub **private**. Ý tưởng, thiết kế và nhật ký được lưu ở nhánh `ff-state` của repo đó.
2. **Dự án:** chép `flow.example.toml` thành `projects/<ten>.toml`, đặt `skills_dir = "../skills"`, `project.repo`, `project.container`, gateway và model.
   `setup` và mỗi lệnh `checks` chạy trong container riêng, chỉ thư mục dự án được giữ lại. Thư viện phải cài vào trong đó, ví dụ `npm ci`, hoặc `python -m venv .venv` với `.venv` nằm trong `.gitignore`.
3. **Secrets của repo** (Settings → Secrets and variables → Actions):
   - `AI_GATEWAY_KEY`: key của gateway.
   - `TARGET_TOKEN`: fine-grained token, chỉ chọn các repo dự án, quyền Contents và Pull requests: Read and write.
4. **Vercel:** import repo, đặt **Root Directory** là `web`, thêm biến môi trường:
   - `APP_PASSWORD`: mật khẩu vào trang, ít nhất 16 ký tự.
   - `GITHUB_REPO`: `owner/ten-repo` của repo này.
   - `GITHUB_TOKEN`: fine-grained token chỉ cho repo này, quyền Contents: Read-only và Actions: Read and write.
   - `GITHUB_BRANCH`: chỉ cần khi nhánh chính không phải `main`.

Trang chỉ có một mật khẩu chung. Ai có mật khẩu đều chạy được agent bằng tiền của bạn.

## Test

- `python -m unittest discover -s tests` (Linux/macOS; dùng gateway giả, không tốn token)
- `cd web && npm test`
