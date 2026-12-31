# Baton

Baton biến một ý tưởng thành Pull Request. AI phân tích yêu cầu, thiết kế, chia task, viết code và tự review. Bạn duyệt từng lần chuyển giao và là người merge.

```mermaid
flowchart LR
    A[Ý tưởng] --> B[BA] --> S{{Cổng SA}} --> C[SA] --> D{{Cổng Delivery}} --> E[PM, Dev, Reviewer] --> P[PR] --> M[Bạn merge]
    E -. bị vướng .-> S
    C -. yêu cầu sai .-> G{{Cổng BA}} --> B
    S -. bạn chuyển tiếp .-> G
```

Baton không merge và không deploy.

- [Cần có gì](#cần-có-gì)
- [Lấy key hoặc token](#lấy-key-hoặc-token)
- [Cài đặt trên web](#cài-đặt-trên-web)
- [Sử dụng](#sử-dụng)
- [Chạy trên máy](#chạy-trên-máy)
- [Tùy chỉnh](#tùy-chỉnh)
- [Gặp lỗi](#gặp-lỗi)
- [An toàn](#an-toàn)
- [Tự vận hành Baton](#tự-vận-hành-baton)

Chi tiết bên trong hệ thống nằm ở [HE-THONG.md](HE-THONG.md).

## Cần có gì

1. **Tài khoản GitHub** và một repo bạn có quyền quản trị, đã có ít nhất một commit.
2. **Một trong ba cách chạy AI:** API key, gói Claude, hoặc gói ChatGPT. Xem [cách lấy](#lấy-key-hoặc-token).
3. **Lệnh kiểm tra** của dự án, ví dụ `npm test`. Không có test thì không có gì chứng minh code chạy đúng.

**Ai trả tiền?** AI tính vào key hoặc gói của người đặt secret trong repo, phút GitHub Actions tính vào chủ repo. Người khác có quyền ghi vào repo cũng chạy được bằng key hoặc gói đó.

## Lấy key hoặc token

| Cách chạy | Tên secret | Hợp khi |
|---|---|---|
| **API key** | `AI_GATEWAY_KEY` | Muốn trả theo lượng dùng, hoặc cho nhiều người dùng chung repo |
| **Gói Claude** (Pro, Max, Team…) | `CLAUDE_CODE_OAUTH_TOKEN` | Đã có gói Claude và tự dùng trên repo của mình |
| **Gói ChatGPT** (Plus, Pro…) | `CODEX_AUTH_JSON` | Đã có gói ChatGPT, repo **private**, chấp nhận chạy lần lượt |

Ba giá trị này đều như mật khẩu: chỉ dán vào secret của GitHub, không dán vào Baton, file cấu hình, ý tưởng hay khung chat.

### API key
Lấy từ dịch vụ có API kiểu OpenAI (`/chat/completions`) và model hỗ trợ tool calling. Bạn cần địa chỉ API, tên model và key.

### Gói Claude
Cần [Claude Code](https://code.claude.com/docs/en/setup) trên máy.

1. Chạy `claude setup-token`, đăng nhập và đồng ý trên trình duyệt.
2. Chép token hiện ra trong terminal vào secret `CLAUDE_CODE_OAUTH_TOKEN`. Token dùng được một năm.

- **Hạn mức:** Baton dùng chung hạn mức với phần bạn chat và dùng Claude Code hằng ngày. Hết hạn mức thì feature dừng; chờ tới giờ được làm mới rồi bấm **Chạy tiếp**.
- **Quy định:** token chỉ dành cho chính người mua gói. Anthropic không cho ứng dụng bên thứ ba thu giữ token hoặc chạy yêu cầu của người khác qua gói của bạn, nên đừng đặt token của mình vào repo cho nhiều người dùng. Nếu mở Baton cho người khác dùng theo cách này, hãy hỏi Anthropic trước. Xem [quy định của Claude Code](https://code.claude.com/docs/en/legal-and-compliance).

### Gói ChatGPT
Cần [Codex CLI](https://www.npmjs.com/package/@openai/codex) trên máy: `npm install -g @openai/codex`.

1. Tạo một đăng nhập **riêng cho Baton**, không dùng chung với Codex bạn đang xài. Dùng chung thì hai bên làm mất hiệu lực đăng nhập của nhau.

   PowerShell:
   ```powershell
   $env:CODEX_HOME = "$HOME\.codex-baton"
   mkdir $env:CODEX_HOME
   codex -c cli_auth_credentials_store=file login
   Get-Content -Raw "$env:CODEX_HOME\auth.json" | Set-Clipboard
   ```
   macOS, Linux:
   ```bash
   export CODEX_HOME=~/.codex-baton
   mkdir -p "$CODEX_HOME"
   codex -c cli_auth_credentials_store=file login
   cat "$CODEX_HOME/auth.json"
   ```
2. Dán toàn bộ nội dung `auth.json` vào secret `CODEX_AUTH_JSON`, rồi đóng cửa sổ terminal đó. Đừng dùng thư mục `.codex-baton` để chạy Codex nữa.

- **Chỉ repo private.** OpenAI yêu cầu không dùng cách này cho repo public, nên Baton sẽ từ chối.
- **Chạy lần lượt:** mỗi lúc một task và một feature trong repo, vì một đăng nhập không được dùng ở nhiều nơi cùng lúc. Một repo nên có một đăng nhập riêng.
- Codex tự đổi token theo thời gian. Baton lưu bản mới ở nhánh `baton-state`, đã mã hóa bằng khóa tạo từ secret. Ai đọc được cả secret lẫn nhánh này thì dùng được đăng nhập của bạn.
- OpenAI vẫn khuyên dùng API key cho phần lớn việc tự động. Xem [hướng dẫn của OpenAI](https://learn.chatgpt.com/docs/auth/ci-cd-auth).

## Cài đặt trên web

### 1. Tạo project
1. Mở [Baton](https://baton-drab.vercel.app), bấm **Đăng nhập bằng GitHub**.
2. Bấm **Cài Baton trên GitHub** và chọn repo muốn dùng. Đã cài rồi mà thiếu repo thì bấm **Project mới → Cấp thêm repo cho Baton**.
3. Bấm **Project mới**, đặt tên, chọn repo. Mỗi repo gắn với một project.

### 2. Cấu hình agent
Mở **Cài đặt**, điền rồi bấm **Tạo PR cài đặt**:

| Ô | Điền gì |
|---|---|
| Chạy AI bằng | API key, gói Claude hoặc gói ChatGPT |
| Địa chỉ gateway AI | Chỉ khi dùng API key: địa chỉ API, thường kết thúc bằng `/v1` |
| Model cho BA, SA, Dev, Reviewer | API key: tên model của dịch vụ. Gói Claude: `sonnet`, `opus` hoặc tên đầy đủ. Gói ChatGPT: tên trong lệnh `/model` của Codex. Reviewer nên khác Dev |
| Loại dự án | Node.js hoặc Python thì các ô dưới được điền sẵn |
| Image Docker | Môi trường chạy code, ví dụ `node:22` |
| Lệnh cài đặt | Ví dụ `npm ci`. Thư mục thư viện phải có trong `.gitignore` |
| Lệnh kiểm tra | Mỗi dòng một lệnh, ví dụ `npm test` |

### 3. Hoàn tất trên GitHub
Trang cài đặt có sẵn liên kết cho cả ba việc:

1. **Thêm secret** có tên ghi trên trang, theo [cách bạn đã chọn](#lấy-key-hoặc-token).
2. **Mở cài đặt Actions**, bật "Allow GitHub Actions to create and approve pull requests".
3. **Xem và merge PR cài đặt.** PR chỉ thêm `.baton/config.toml` và `.github/workflows/baton.yml`.

Quay lại Baton, bấm **Tôi đã làm xong**. Lần đầu nên thử trên một repo phụ với một ý tưởng nhỏ.

### Đổi cách chạy AI
Mở **Cài đặt → Cách chạy AI**, chọn lại rồi bấm **Tạo PR đổi cấu hình**. Thêm secret tương ứng và merge PR. Các mục khác trong `.baton/config.toml` được giữ nguyên. Repo cài Baton trước khi có tính năng này cũng đổi theo cách đó, vì file workflow cần được cập nhật.

### Ngắt kết nối repo
Mở **Cài đặt → Project và repo → Ngắt kết nối**. Project biến mất khỏi Baton; code, PR và dữ liệu feature vẫn còn trên GitHub, tạo lại project với repo đó thì thấy lại.

## Sử dụng

### 1. Gửi ý tưởng
Bấm **Ý tưởng mới**, mô tả điều bạn muốn rồi bấm **Bắt đầu**. Nêu ai dùng, để làm gì và điều gì không được xảy ra.

> Cho quản trị viên xuất báo cáo doanh thu theo tháng ra Excel. Nhân viên thường không được xuất. Tháng không có dữ liệu thì báo rõ, không tạo file trống.

### 2. Duyệt phiếu ở cổng
Mỗi lần việc chuyển sang BA, SA hoặc Delivery, một phiếu chờ bạn ở trang **Việc của bạn**. Mở phiếu thì tài liệu nằm bên trái, phần quyết định nằm bên phải. Phiếu ghi ai gửi, lý do, bằng chứng và task nào đang bị giữ.

| Nút | Dùng khi |
|---|---|
| **Nhận vào …** | Nội dung ổn, cho bộ phận đó bắt đầu |
| **Chuyển sang cổng …** | Gốc lỗi thuộc bộ phận khác, ví dụ lỗi thiết kế thật ra do yêu cầu sai |
| **Trả lại …** | Nơi gửi cần làm lại hoặc bổ sung bằng chứng. Phải ghi lý do |
| **Bác, giữ nguyên** | Phiếu trả ngược không hợp lý. Nơi gửi làm tiếp theo ghi chú của bạn |

**Nên xem gì ở từng cổng**
- **Cổng SA (sau BA):** rules và yêu cầu có đúng ý bạn không, mục nào ghi "AI giả định". Đây là cổng quan trọng nhất.
- **Cổng Delivery (sau SA):** thiết kế có vừa phải không, có quyết định nào khó đổi về sau không.
- **Phiếu trả ngược:** đọc bằng chứng trước, rồi mới quyết lỗi thuộc về ai.

**Trả lời câu hỏi của AI:** chọn câu trả lời ngay trên phiếu, rồi bấm **Trả lại BA** (hoặc SA) để AI đưa vào tài liệu. Nhận phiếu mà bỏ trống thì Baton dùng đề xuất và ghi "chưa ai xác nhận".

### 3. Theo dõi task
**Bảng task** có hai cách xem:
- **Bảng:** task đang đợi, sẵn sàng, đang chạy, đang vướng hoặc đã xong.
- **Sơ đồ luồng:** task nào đợi task nào, task nào chạy song song được.

Bạn vẫn duyệt phiếu được khi task khác đang chạy. Baton áp dụng quyết định sau khi các task đang chạy xong.

### 4. Review và merge
Khi xong, trang feature có liên kết tới Pull Request:
- **PR sẵn sàng:** AI review và lệnh kiểm tra đều đạt. Bạn vẫn nên đọc phần "Chưa ai xác nhận, cần bạn xem".
- **PR nháp:** còn lỗi hoặc yêu cầu chưa đạt.

Muốn sửa tiếp thì mở trang feature → **Gửi yêu cầu mới**, chọn Delivery, SA hoặc BA. Baton cập nhật chính PR đó. Baton chưa đọc nhận xét bạn viết trên GitHub.

## Chạy trên máy

Cần Python 3.11+, git và [GitHub CLI](https://cli.github.com) đã `gh auth login`. Không cần cài thư viện Python nào.

1. Chép `flow.example.toml` thành `flow.toml`, điền `[gateway]`, model và `checks`.
2. Nếu dùng API key, đặt key vào biến môi trường:
   - PowerShell: `$env:AI_GATEWAY_KEY = "..."`
   - bash: `export AI_GATEWAY_KEY=...`

   Nếu dùng gói, đặt `provider` và cài công cụ tương ứng:
   - `provider = "claude-code"`: cài Claude Code, đăng nhập một lần bằng lệnh `claude`.
   - `provider = "codex"`: cài Codex, đăng nhập bằng `codex -c cli_auth_credentials_store=file login`.
3. Chạy trong thư mục Baton:

```
python -m baton new "Cho quản trị viên xuất báo cáo ra Excel" --repo D:\code\du-an --slug xuat-excel
python -m baton status
```

Khi có phiếu, Baton in sẵn các lệnh dùng được:

```
python -m baton decide xuat-excel P-02 accept
python -m baton decide xuat-excel P-02 back --note "Q-01: Chỉ quản trị viên"
python -m baton decide xuat-excel P-04 forward --to ba --note "Gốc lỗi ở yêu cầu"
python -m baton decide xuat-excel P-04 reject --note "Làm theo thiết kế, dùng bảng sales"
python -m baton request xuat-excel delivery "Thêm cột tổng"
python -m baton continue xuat-excel
```

- `continue` chạy tiếp sau khi bị lỗi hoặc ngắt giữa chừng.
- `new ... --auto` tự nhận phiếu bàn giao khi không có gì chặn. Phiếu trả ngược vẫn chờ bạn.
- `--idea-file y-tuong.md` đọc ý tưởng từ file.
- Trạng thái và bản làm việc nằm ở `~/.baton/<slug>/`, tách khỏi thư mục bạn đang code.

## Tùy chỉnh

Sửa `.baton/config.toml` trong repo dự án (chạy trên máy thì sửa `flow.toml`):

| Khóa | Mặc định | Ý nghĩa |
|---|---|---|
| `gateway.provider` | `api` | `api`, `claude-code` hoặc `codex`. Chạy từ web thì đổi ở trang cài đặt, vì workflow cũng phải đổi |
| `models.auditor` | theo Reviewer | Model tìm điểm mù. Nên khác model của BA và SA |
| `models.pm` | theo SA | Model chia task |
| `limits.parallel` | 3 | Số task chạy cùng lúc. Codex luôn là 1 |
| `limits.audit_rounds` | 1 | Số lần Người soát trả về cho AI tự sửa |
| `limits.budget_tokens` | 3.000.000 | Mỗi feature chạm mức này thì dừng. Với gói Claude hoặc ChatGPT, mức này chỉ được kiểm tra giữa các lượt làm việc nên có thể vượt nhiều hơn |
| `limits.agent_timeout` | 3600 | Số giây tối đa cho một lượt Claude Code hoặc Codex |

Danh sách đầy đủ có trong [HE-THONG.md](HE-THONG.md#7-cấu-hình).

**Dùng skill riêng:** thêm `.baton/skills/<vai trò>/SKILL.md`, vai trò là `ba`, `auditor`, `sa`, `pm`, `dev` hoặc `reviewer`. Chạy trên máy thì sửa trong `skills/`. Vai trò nào không có skill riêng thì dùng bản mặc định.

## Gặp lỗi

| Dấu hiệu | Cách xử lý |
|---|---|
| Không thấy repo khi tạo project | Cấp thêm repo cho Baton trên GitHub rồi tải lại trang |
| "Chưa có API key của gateway" | Thêm secret `AI_GATEWAY_KEY` cho đúng repo |
| "Chưa có token của gói Claude" | Thêm secret `CLAUDE_CODE_OAUTH_TOKEN`. Đã thêm rồi thì đổi cấu hình lại ở trang cài đặt để cập nhật workflow |
| "Claude Code báo lỗi" có chữ "limit" | Hết hạn mức gói. Chờ làm mới rồi bấm **Chạy tiếp**, hoặc đổi sang API key |
| "Chưa có đăng nhập Codex", "CODEX_AUTH_JSON không phải…" | Làm lại các bước ở [Gói ChatGPT](#gói-chatgpt), dán cả file `auth.json` |
| "Codex báo lỗi" về đăng nhập hoặc 401 | Đăng nhập lại, rồi cập nhật secret `CODEX_AUTH_JSON` |
| "Gateway báo lỗi 401" hoặc 403 | Key sai, hết hạn hoặc không dùng được với địa chỉ gateway đã điền |
| "Gateway báo lỗi 404" | Sai địa chỉ gateway hoặc tên model |
| "Repo chưa cho GitHub Actions tạo PR" | Làm lại việc thứ hai ở bước 3 của phần cài đặt |
| Workflow không chạy | Cài đặt Actions của repo hoặc tổ chức phải cho phép dùng workflow từ repo khác |
| "Lệnh setup lỗi" | Chạy thử lệnh cài đặt trong đúng image Docker đã chọn |
| "Chạm ngân sách" | Tăng `limits.budget_tokens` hoặc chia nhỏ ý tưởng |
| PR không chạy CI của repo | Đóng rồi mở lại PR |
| "Feature này tạo bằng bản Baton cũ" | Tạo lại feature từ ý tưởng |

Sửa xong, mở trang feature và bấm **Chạy tiếp**. Baton làm tiếp từ chỗ dừng. Nguyên nhân chi tiết nằm ở liên kết **Nhật ký chạy** cuối trang.

## An toàn

- **Repo public thì ý tưởng, thiết kế và nhật ký cũng public.** Baton lưu trạng thái ở nhánh `baton-state` của repo; đừng merge nhánh này.
- Chạy từ web thì code do AI viết luôn chạy trong Docker. Chạy trên máy thì `checks` chạy code đó **ngay trên máy bạn**. Đặt `project.container` để chúng chạy trong Docker, chỉ thấy thư mục dự án. Không đặt thì tool vẫn ẩn các biến môi trường có tên chứa KEY/TOKEN/SECRET/PASSWORD/CREDENTIAL, nhưng code đọc được file trên máy. Trong cả hai trường hợp code vẫn dùng được mạng.
- Nội dung repo được gửi tới gateway, Anthropic hoặc OpenAI, tùy cách chạy AI. Chỉ dùng với dự án được phép.
- Claude Code và Codex không được dùng công cụ chạy lệnh hay tìm web của chúng. Chúng chỉ đọc, sửa file và chạy kiểm tra qua công cụ của Baton, với cùng giới hạn như khi dùng API key.
- Bật branch protection cho `main` và bắt buộc có người approve.

## Tự vận hành Baton

Chỉ cần đọc phần này nếu bạn triển khai một bản Baton riêng.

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
