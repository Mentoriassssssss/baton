# Baton: tài liệu hệ thống

Cập nhật: 30/12/2026. Tài liệu mô tả bản code hiện có trong `baton`. Phần chưa làm nằm riêng ở mục 12 và 13.

## 1. Mục tiêu

Từ mô tả ý tưởng của một feature, hệ thống dùng AI theo từng vai trò để tạo ra một Pull Request đã được review, chờ con người quyết định.

**Trong phạm vi**
- Tách ý tưởng thành rules, yêu cầu, user stories; soát điểm mù và hỏi lại điều chưa rõ.
- Thiết kế giải pháp.
- Chia task, xác định task nào đợi task nào, chạy song song phần độc lập.
- Viết code, viết test, commit và push lên nhánh riêng.
- Review, trả về sửa, tạo PR kèm nhận xét trên dòng code.

**Ngoài phạm vi**
- Merge: chỉ con người làm.
- CI/CD và deploy: người khác phụ trách.

## 2. Luồng tổng thể

```mermaid
flowchart TD
    A[Ý tưởng của bạn] --> B[BA viết, người soát kiểm tra]
    B --> G2{{Cổng SA: bạn duyệt}}
    G2 --> C[SA thiết kế, người soát kiểm tra]
    C --> G3{{Cổng Delivery: bạn duyệt}}
    G3 --> L[PM chia task] --> D[Dev chạy task] --> R[Reviewer] --> PR[PR] --> M[Bạn merge]
    R -- code sai --> D
    D -. không làm được, kèm bằng chứng .-> G2
    R -. lỗi từ thiết kế hoặc yêu cầu .-> G2
    C -. yêu cầu sai .-> G1{{Cổng BA: bạn duyệt}}
    G2 -. bạn chuyển tiếp .-> G1
    G1 --> B
```

### Cổng và phiếu
- Việc chỉ vào BA, SA hoặc Delivery qua một **phiếu** đã được bạn nhận, dù phiếu tới từ bước trước hay từ bước sau trả ngược. Yêu cầu do chính bạn viết (kể cả ý tưởng) được nhận ngay.
- Phiếu ghi: ai gửi, lý do, bằng chứng, yêu cầu và task liên quan, nơi nghi là gốc lỗi.

| Bạn chọn | Kết quả |
|---|---|
| Nhận | Bộ phận đó bắt đầu làm |
| Chuyển tiếp | Phiếu sang cổng BA hoặc SA khác, và lại chờ bạn ở đó |
| Trả lại nơi gửi | Nơi gửi làm lại hoặc bổ sung bằng chứng, theo ghi chú của bạn |
| Bác (chỉ phiếu trả ngược) | Giữ nguyên như cũ, nơi gửi phải làm tiếp theo ghi chú |

- Vòng Người soát ↔ BA/SA và Reviewer ↔ Dev nằm bên trong bộ phận, không qua cổng.
- Task vướng chỉ giữ nó và các task đợi nó; task khác vẫn chạy. Vướng cùng nguyên nhân thì dùng chung phiếu nếu dev nhận ra.
- Khi bạn đã nhận phiếu, task đang chạy làm nốt, task mới chờ bản thiết kế mới qua cổng Delivery.
- BA hoặc SA có bản mới thì phiếu bàn giao cũ bị thay thế, và Delivery không chạy theo bản bạn chưa duyệt.
- Kế hoạch mới giữ nguyên task đã xong; chỉ task bị ảnh hưởng làm lại.
- `--auto` (ô chọn trên web): tự nhận phiếu **bàn giao** không còn gì chặn. Phiếu trả ngược luôn chờ bạn.

## 3. Vai trò

| Vai trò | Đầu vào | Đầu ra | Quyền với repo |
|---|---|---|---|
| BA | Ý tưởng, câu trả lời của bạn, repo | Rules, yêu cầu, user stories, câu hỏi | Chỉ đọc |
| Người soát (`auditor`) | Nguồn và tài liệu BA hoặc SA | Điểm mù, mâu thuẫn, câu hỏi cho bạn | Chỉ đọc |
| SA | Kết quả BA, câu trả lời của bạn, repo | Thiết kế, câu hỏi | Chỉ đọc |
| PM (`pm`) | BA, thiết kế, repo | Task và phụ thuộc giữa các task | Chỉ đọc |
| Dev | Một task, yêu cầu, thiết kế | Code và test | Đọc, ghi, chạy lệnh kiểm tra đã cấu hình |
| Reviewer | Yêu cầu, thiết kế, diff, kết quả kiểm tra | Kết luận từng yêu cầu, danh sách nhận xét | Chỉ đọc |
| Bạn | Tài liệu, PR | Trả lời, duyệt, merge | Toàn quyền |

Commit, push và tạo PR do code của hệ thống thực hiện, không phải do model gọi lệnh.

## 4. Nguyên tắc thiết kế

1. **Code kiểm soát, AI đề xuất.** Code quyết định khi nào một bước đạt và khi nào được đi tiếp.
2. **Truy vết được.** Ý tưởng → rule (`R`) → yêu cầu (`FR`/`NFR`) → user story (`US`) → task (`T`) → commit → kết luận review.
3. **Không đoán ngầm.** Điều không có trong ý tưởng phải ghi là giả định. Câu hỏi bạn không trả lời được ghi là "chưa ai xác nhận", khác với câu bạn đã quyết định, và hiện lại trong PR.
4. **Người viết không tự chấm.** Người soát và reviewer là lượt gọi độc lập, nên dùng model khác với người viết. Hết câu hỏi không có nghĩa là tài liệu đã đủ, nên người soát phải ghi đã xem gì ở từng mục bắt buộc.
5. **Tách skill khỏi định dạng.** Skill dạy cách làm. Định dạng kết quả nằm trong code, nên thay skill không làm hỏng flow.
6. **Người quyết ở cổng.** Agent không tự đẩy việc cho bộ phận khác; bạn là người xác định lỗi thuộc về ai.
7. **Dừng được, chạy tiếp được.** Trạng thái được lưu sau mỗi bước và mỗi task.

## 5. Kiến trúc

```
baton/
├── flow.toml              cấu hình của bạn (không đưa lên git)
├── flow.example.toml      cấu hình mẫu
├── baton/
│   ├── cli.py             lệnh new, continue, status; điều phối các bước
│   ├── gates.py           cổng, phiếu, câu hỏi, quyết định của bạn
│   ├── core.py            cấu hình, trạng thái, nạp skill, gọi gateway
│   ├── agents.py          chạy bằng Claude Code hoặc Codex, đưa công cụ của Baton cho chúng qua MCP
│   ├── codex_login.py     giữ đăng nhập Codex giữa các lượt chạy trên GitHub Actions
│   ├── stages.py          BA, soát, SA, PM, Dev, Reviewer, PR và định dạng kết quả
│   └── repo.py            git, lệnh kiểm tra, công cụ file cho agent
├── skills/
│   ├── ba/  auditor/  sa/  pm/  dev/  reviewer/
└── tests/                 test toàn luồng với gateway và CLI giả
```

- **Ngôn ngữ:** Python 3.11+, chỉ dùng thư viện chuẩn.
- **Phụ thuộc ngoài:** `git`, và GitHub CLI `gh` đã đăng nhập.
- **Ba cách chạy AI** (`gateway.provider`):
  - `api`: API kiểu OpenAI, `POST {base_url}/chat/completions`, có hỗ trợ tool calling.
  - `claude-code`: gói Claude, qua lệnh `claude -p`.
  - `codex`: gói ChatGPT, qua lệnh `codex exec`.

Với `claude-code` và `codex`, Baton mở một máy chủ MCP trên `127.0.0.1`, có mã truy cập riêng cho mỗi lượt, và chỉ đưa ra công cụ ở [mục 9](#9-công-cụ-của-agent). Công cụ chạy lệnh và tìm web có sẵn bị tắt. Thư mục làm việc của CLI là một thư mục trống, nên `CLAUDE.md`, `AGENTS.md` và hook trong repo không được nạp. Các cổng, phiếu, task và review không đổi.

### Khi chạy từ web

```mermaid
flowchart LR
    U[Người dùng] -- đăng nhập GitHub --> V[Trang web trên Vercel]
    V -- bằng quyền của người dùng --> G[GitHub Actions trong repo của họ]
    E[Repo Baton public] -- mã của agent --> G
    G -- key hoặc gói của họ --> AI[Gateway, Claude Code hoặc Codex]
    G -- nhánh feature, PR --> T[Repo của họ]
    G -- trạng thái --> S[Nhánh baton-state]
    V -- đọc --> S
```

- **Không có database.** GitHub là nơi giữ tài khoản, quyền, trạng thái và key.
- `web/`: đăng nhập qua GitHub App. Token của người dùng nằm trong cookie đã mã hóa, hết hạn sau 8 giờ, và không lưu trên máy chủ.
- **Project** là file `project.json` ở nhánh `baton-state` của repo được nối, nên ai có quyền ghi vào repo thì cùng thấy project đó. Ngắt kết nối repo chỉ xóa file này. Trang web đọc cả project bằng hai vòng gọi GitHub, không phụ thuộc số feature, và giữ dữ liệu đã đọc trong bộ nhớ của tab để chuyển trang không phải chờ.
- **Phân quyền:** mọi lệnh gọi GitHub dùng token của chính người đó, và cần quyền ghi vào repo.
- `.github/workflows/run.yml`: workflow dùng chung mà repo của người dùng gọi tới.
- Trong repo của người dùng: `.baton/config.toml`, `.github/workflows/baton.yml`, và skill riêng nếu có ở `.baton/skills/<vai trò>/`.
- Quyết định của bạn trên web được ghi vào `runs/<slug>/inbox/` ở nhánh `baton-state`. Lượt chạy đang có sẽ đọc sau mỗi task; không có lượt nào thì web tạo lượt mới.
- `baton/sync.py`, `action.py`: lưu và khôi phục trạng thái, để mỗi lượt chạy trên một máy mới vẫn tiếp tục được.

### Dữ liệu của mỗi feature

Lưu ở `~/.baton/<slug>/`:

| Mục | Nội dung |
|---|---|
| `state.json` | Bước hiện tại, kết quả BA/SA/PM/review, phiếu, câu hỏi và câu trả lời, kết quả soát, trạng thái từng task, số token, thông tin PR |
| `log.jsonl` | Từng lượt gọi: vai trò, model, token, mã băm của prompt hệ thống (gồm skill) |
| `worktree/` | Bản làm việc riêng trên nhánh `feature/<slug>`, tách khỏi thư mục bạn đang code |
| `tasks/<task>/` | Bản làm việc tạm của task chạy song song, xóa khi task gộp xong |

Trong repo dự án, tài liệu được commit cùng nhánh:

```
docs/features/<slug>/01-srs.md
docs/features/<slug>/02-user-stories.md
docs/features/<slug>/03-design.md
docs/features/<slug>/04-plan.md
```

## 6. Chi tiết từng bước

### 6.1 Khởi tạo
- Lấy bản mới nhất của nhánh gốc, tạo nhánh `feature/<slug>` và worktree từ đó.
- Ghi lại commit gốc để tính diff về sau.

### 6.2 BA
- Đọc repo, tách ý tưởng thành rules, rồi viết yêu cầu, user stories và câu hỏi.
- Code kiểm tra:
  - ID không trùng, đúng dạng `R-nn`, `FR-nn`, `NFR-nn`.
  - Câu trích dẫn của rule phải có nguyên văn trong ý tưởng, góp ý hoặc câu trả lời của bạn. Không có thì để trống và thành giả định.
  - Mọi rule được yêu cầu nào đó dùng; mọi yêu cầu dựa trên rule và có user story; mọi user story có tiêu chí chấp nhận.

### 6.3 Soát điểm mù (sau BA và sau SA)
- Người soát phải ghi kết luận cho từng mục bắt buộc (ví dụ "Ngoại lệ và sự cố", "Truy vết tới nguồn và quyết định"). Thiếu mục nào thì code bắt làm lại.
- Điểm AI tự sửa được: trả về cho tác giả, sau đó soát lại, tối đa `audit_rounds` vòng.
- Điểm cần người quyết định: thành câu hỏi có lựa chọn. Câu hỏi có ID cố định `Q-nn` trong cả feature nên không bị hỏi lại.
- Bạn trả lời thì tác giả viết lại tài liệu, rồi người soát kiểm tra câu trả lời đã được áp dụng chưa.
- Câu hỏi và vấn đề còn mở hiện trên phiếu bàn giao. Có mục chặn thì phiếu luôn chờ bạn, kể cả khi bật `--auto`.

### 6.4 SA, chia task và chạy task
- **SA** thiết kế; code kiểm tra mọi yêu cầu có thành phần thực hiện.
- SA thấy gốc lỗi ở yêu cầu thì trả ngược về cổng BA kèm bằng chứng, không tự đổi yêu cầu.
- **PM** chia task. Code kiểm tra: mọi yêu cầu có task; `depends_on` không tạo vòng; hai task cùng sửa một file thì phải có thứ tự trước sau.
- Trước khi chạy: chạy `setup` một lần, rồi chạy `checks` để ghi nhận lỗi có sẵn.
- Task chạy khi mọi task nó đợi đã xong, tối đa `parallel` task cùng lúc. Task chạy song song có worktree riêng (và chạy `setup` riêng), xong thì gộp vào nhánh feature.
- Hai task vẫn đụng nhau ngoài kế hoạch: task gộp sau được làm lại trên bản mới, tối đa 2 lần.
- Với từng task: viết code và test → chạy `checks` → nếu lỗi thì sửa, tối đa `fix_attempts` lần → một commit.
- Một task lỗi thì task đang chạy khác vẫn làm nốt, không mở task mới, rồi flow dừng. `continue` chỉ làm lại phần chưa xong.
- Dev không làm đúng được theo thiết kế thì gọi `report_problem`: bỏ phần dở dang, gửi phiếu tới cổng SA.
- Push nhánh sau mỗi task, để máy khác tiếp tục được.

### 6.5 Reviewer
- Nhận diff so với commit gốc. Diff dài hơn `diff_chars` bị cắt; reviewer được yêu cầu tự đọc các file, và PR có cảnh báo.
- Phải kết luận `met`, `partial` hoặc `missing` cho đúng từng yêu cầu.
- **Đạt** khi đủ cả ba điều kiện:
  1. Không có nhận xét `blocking`.
  2. Mọi yêu cầu là `met`.
  3. Mọi lệnh `checks` thành công.
- Lỗi chặn có gốc ở thiết kế hoặc yêu cầu thành phiếu ở cổng SA, dev không vá thay.
- Lỗi code chưa đạt thì trả về cho dev, tối đa `review_rounds` vòng sửa.

### 6.6 PR
- Yêu cầu mới sau khi có PR sẽ cập nhật chính PR đó.
- Đạt thì tạo PR thường, chưa đạt thì tạo PR nháp.
- Nội dung PR: tóm tắt, bảng yêu cầu và bằng chứng, kết quả kiểm tra, danh sách task, và những điều chưa ai xác nhận.
- Nhận xét được gắn vào đúng dòng code. Nhận xét không khớp dòng nào trong diff thì nằm ở phần tổng.
- Review gửi ở dạng `COMMENT`; hệ thống không approve và không merge.

## 7. Cấu hình

| Mục | Khóa | Mặc định | Ý nghĩa |
|---|---|---|---|
| `gateway` | `provider` | `api` | `api`, `claude-code` hoặc `codex` |
| | `base_url` | bắt buộc với `api` | Địa chỉ gateway |
| | `api_key_env` | `AI_GATEWAY_KEY` | Tên biến môi trường chứa key |
| | `retry_seconds` | 3 | Thời gian chờ gốc khi thử lại |
| `models` | `ba`, `sa`, `dev`, `reviewer` | bắt buộc | Model cho từng vai trò |
| | `auditor`, `pm` | theo `reviewer`, `sa` | Model riêng cho người soát và PM |
| `project` | `base` | `main` | Nhánh gốc |
| | `remote` | `origin` | Remote |
| | `setup` | trống | Lệnh cài đặt, chạy một lần |
| | `checks` | trống | Lệnh lint, test |
| | `language` | `tiếng Việt` | Ngôn ngữ tài liệu |
| | `pass_env` | trống | Biến nhạy cảm mà test thật sự cần |
| | `container` | trống | Image Docker chạy setup và checks; bắt buộc khi chạy từ web |
| | `protected` | trống | Nơi agent không được sửa, thêm vào `.github/`, `.husky/`, `.gitlab-ci.yml`, `.baton/` |
| `limits` | `max_questions` | 5 | Số câu hỏi tối đa mỗi lượt |
| | `audit_rounds` | 1 | Số vòng người soát trả về cho tác giả tự sửa |
| | `parallel` | 3 | Số task độc lập chạy cùng lúc; `codex` luôn là 1 |
| | `agent_timeout` | 3600 giây | Thời gian tối đa một lượt Claude Code hoặc Codex |
| | `max_tasks` | 12 | Số task tối đa |
| | `fix_attempts` | 3 | Số lần dev tự sửa khi kiểm tra lỗi |
| | `review_rounds` | 2 | Số vòng sửa theo review |
| | `json_retries` | 2 | Số lần yêu cầu sửa kết quả sai định dạng |
| | `agent_steps` | 60 | Số lượt gọi tối đa trong một lần agent làm việc; không áp dụng cho `codex` |
| | `budget_tokens` | 3.000.000 | Chạm mức này thì dừng |
| | `check_timeout` | 900 giây | Thời gian tối đa mỗi lệnh kiểm tra |
| | `diff_chars` | 120.000 | Độ dài diff tối đa gửi cho reviewer |

Ở mức gốc của file có thêm `skills_dir`, mặc định là `skills`. Vai trò nào không có skill riêng thì dùng bộ mặc định.

## 8. Lệnh sử dụng

```
python -m baton new "ý tưởng" --repo <đường-dẫn> --slug <tên>        # thêm --auto để tự nhận phiếu bàn giao
python -m baton decide <slug> P-02 accept
python -m baton decide <slug> P-02 back --note "Q-01: câu trả lời"
python -m baton decide <slug> P-04 forward --to ba --note "gốc lỗi ở yêu cầu"
python -m baton decide <slug> P-04 reject --note "lý do"
python -m baton request <slug> delivery "thêm cột tổng"
python -m baton continue <slug>                                        # chạy tiếp sau lỗi
python -m baton status
```

Trong `--note`, dòng dạng `Q-01: ...` trả lời một câu hỏi, phần còn lại là góp ý.

## 9. Công cụ của agent

| Công cụ | BA, Người soát, SA, PM, Reviewer | Dev |
|---|---|---|
| `list_files`, `read_file`, `search` | Có | Có |
| `write_file`, `replace_in_file`, `delete_file` | Không | Có |
| `run_checks` | Không | Có |
| `report_problem` | Không | Có |

Agent không có công cụ chạy lệnh tùy ý.

## 10. An toàn

- Công cụ file bị giới hạn trong worktree, kể cả qua đường dẫn `..` hoặc symlink.
- Chặn đọc và ghi `.git`, `.env`, file key và chứng chỉ.
- Lệnh kiểm tra không thấy biến môi trường có tên chứa KEY, TOKEN, SECRET, PASSWORD, CREDENTIAL.
- Nội dung repo và ý tưởng được khai báo là dữ liệu, không phải chỉ thị cho AI.
- Claude Code và Codex không nhận token GitHub, API key hay biến nhạy cảm khác; chúng chỉ có đăng nhập của chính mình.
- Đăng nhập Codex lưu ở `baton-state/codex-login.enc`, mã hóa AES-256 và có kiểm tra toàn vẹn, khóa tạo từ secret `CODEX_AUTH_JSON`. Đổi secret thì bản cũ bị bỏ qua.

**Rủi ro còn lại**
- Mọi repo người dùng chạy mã từ nhánh `main` của Baton. Ai ghi được vào nhánh đó thì chạm được tới key và token của họ.
- Repo public thì ý tưởng, thiết kế và nhật ký cũng public.
- `checks` chạy code do AI viết. Đặt `project.container` thì code chỉ thấy thư mục dự án; không đặt thì nó đọc được file trên máy. Cả hai trường hợp vẫn dùng được mạng.
- Mã nguồn được gửi tới gateway, Anthropic hoặc OpenAI. Chỉ dùng với dự án được phép.
- Codex vẫn giữ công cụ `apply_patch` của nó, nhưng chạy ở chế độ chỉ đọc trong thư mục trống.
- Nên bật branch protection cho nhánh gốc và bắt buộc có người approve.

## 11. Xử lý lỗi

| Tình huống | Hệ thống làm gì |
|---|---|
| Gateway lỗi tạm thời hoặc quá tải | Thử lại, tổng cộng 5 lần, thời gian chờ tăng dần |
| Gateway từ chối yêu cầu | Dừng, báo lỗi; chạy `continue` sau khi sửa |
| Gói Claude hoặc ChatGPT hết hạn mức, hoặc mất đăng nhập | Dừng, ghi rõ lý do; `continue` khi có lại |
| AI trả sai định dạng hoặc thiếu yêu cầu | Gửi lỗi cụ thể để AI sửa, quá số lần thì dừng |
| Câu trả lời bị cắt vì quá dài | Dừng và báo |
| Hết ngân sách token | Dừng; tăng giới hạn rồi `continue` |
| Test vẫn lỗi sau các lần sửa | Vẫn commit, reviewer thấy lỗi, PR thành nháp nếu không sửa được |
| Không có thay đổi code | Dừng ở bước review |

## 12. Tình trạng và giới hạn hiện tại

**Đã kiểm chứng:** 28 test cho engine và 14 test cho API web đạt trên Linux, dùng git thật, còn gateway, CLI và GitHub là giả. Claude Code 2.1.358 và Codex 0.180.0 thật đã chạy với máy chủ AI giả: gọi được công cụ của Baton và tiếp tục được hội thoại. Giao diện đã bấm thử bằng dữ liệu mẫu.

**Chưa kiểm chứng:** model thật, gói Claude và gói ChatGPT thật, GitHub Actions thật, Vercel thật, Docker, Windows.

**Giới hạn đã biết**
- Chỉ hỗ trợ GitHub. Mỗi project nối với một repo.
- Góp ý cho cả tài liệu, chưa Accept/Reject từng đoạn.
- Thẻ task chỉ để xem, chưa kéo thả hay sửa tay; muốn đổi thì gửi yêu cầu tới Delivery.
- Soát điểm mù và chạy song song tốn thêm token và phút Actions. Giảm bằng `audit_rounds = 0`, `parallel = 1`.
- Code gộp từ nhiều task song song chỉ được kiểm tra chung ở bước review, hoặc khi có task sau chạy tiếp.
- Nếu `checks` đã lỗi sẵn trước feature, dev vẫn bị yêu cầu sửa và PR sẽ là nháp khi chưa hết lỗi. Nên làm sạch nhánh gốc trước.
- Để trống `checks` thì không có gì chứng minh code chạy đúng.
- Không tự cập nhật khi nhánh gốc có commit mới; xung đột do bạn xử lý trên PR.
- Chưa tự đọc nhận xét của bạn trên PR; hãy gửi yêu cầu tới Delivery trong Baton.
- Hai task vướng cùng một lỗi đúng cùng lúc có thể thành hai phiếu.
- Feature tạo bằng bản chưa có cổng không chạy tiếp được, phải tạo lại.
- Chưa có khóa chống chạy hai lệnh cùng lúc cho một feature.
- Chưa có lệnh dọn worktree sau khi merge.

## 13. Quyết định còn mở và lộ trình

**Đã chốt**
- Mỗi người dùng key hoặc gói AI của mình. Ai có tài khoản GitHub cũng đăng nhập được.
- Dự án nằm trên GitHub; mỗi repo tự chọn gateway theo chuẩn OpenAI, gói Claude hoặc gói ChatGPT.

**Lộ trình đề xuất**
1. Chạy thử trên repo phụ với model thật, chỉnh skill theo kết quả.
2. Tự chuyển nhận xét của bạn trên PR thành phiếu ở cổng.
3. Nếu đưa vào ý tưởng lớn: thêm bước PM cắt thành nhiều feature trước BA.

## Phụ lục A. Định dạng kết quả

### BA

```
{"title": "...", "summary": "...",
 "actors": ["..."], "in_scope": ["..."], "out_of_scope": ["..."],
 "rules": [{"id": "R-01", "text": "một quy tắc nghiệp vụ", "quote": "trích nguyên văn từ ý tưởng hoặc câu trả lời; để rỗng nếu là giả định"}],
 "requirements": [{"id": "FR-01", "kind": "functional | nonfunctional", "text": "một điều kiểm chứng được", "rules": ["R-01"]}],
 "stories": [{"id": "US-01", "as_a": "...", "i_want": "...", "so_that": "...",
   "acceptance": ["Given ... When ... Then ..."], "covers": ["FR-01"]}],
 "questions": [{"question": "...", "why": "chọn sai thì hỏng gì", "options": ["...", "..."], "recommended": "một trong các options", "blocking": false}],
 "responses": [{"ticket": "P-03", "result": "fixed | declined", "note": "đã đổi gì, hoặc vì sao không"}]}
ID yêu cầu là FR-nn (chức năng) hoặc NFR-nn (phi chức năng). Yêu cầu không đổi thì giữ nguyên id.
responses có một dòng cho mỗi phiếu cần xử lý; không có phiếu thì để rỗng.
```

### Người soát

```
{"summary": "...",
 "checked": [{"area": "tên mục cần soát, chép đúng", "note": "đã xem gì, kết luận gì"}],
 "findings": [{"kind": "blind_spot | conflict | unclear | drift | unapplied", "refs": ["FR-01"], "title": "...",
   "detail": "tình huống cụ thể mà tài liệu chưa trả lời hoặc trả lời sai", "blocking": false,
   "owner": "author | user", "question": "...", "options": ["...", "..."], "recommended": "một trong các options"}]}
owner = author khi tác giả tự sửa được từ thông tin đã có; owner = user khi phải có người quyết định.
question, options, recommended chỉ cần khi owner = user. Mỗi mục cần soát phải có đúng một dòng trong checked.
```

### SA

```
{"overview": "...", "decisions": [{"title": "...", "reason": "...", "alternatives": "..."}],
 "components": [{"name": "...", "change": "...", "covers": ["FR-01"]}], "data_changes": ["..."],
 "api": [{"operation": "...", "request": "...", "response": "...", "errors": "..."}],
 "flow": "các bước xử lý chính", "risks": ["..."],
 "questions": [{"question": "...", "why": "...", "options": ["...", "..."], "recommended": "một trong các options", "blocking": false}],
 "responses": [{"ticket": "P-03", "result": "fixed | declined | returned", "note": "đã đổi gì, hoặc vì sao không"}],
 "returns": [{"title": "...", "reason": "yêu cầu nào sai hoặc thiếu, vì sao không thiết kế được", "evidence": "trích tài liệu, file hoặc tình huống cụ thể", "refs": ["FR-01"]}]}
Chưa chia task ở bước này. questions để rỗng khi không có gì cần người quyết định.
responses có một dòng cho mỗi phiếu cần xử lý; không có phiếu thì để rỗng.
returns chỉ dùng khi gốc vấn đề nằm ở yêu cầu và không tự xử lý được: phiếu sẽ quay về BA, các phần thiết kế còn lại khi đó để rỗng.
```

### PM

```
{"summary": "...",
 "tasks": [{"id": "T-01", "title": "...", "description": "đủ để dev làm mà không phải đoán",
   "files": ["đường/dẫn sẽ tạo hoặc sửa, gồm cả test"], "covers": ["FR-01"], "depends_on": ["T-00"], "done_when": ["điều kiện kiểm chứng được"]}],
 "redo": ["id task đã xong nhưng phải làm lại vì thay đổi mới"]}
Mỗi task là một commit chạy được và gồm cả test của nó. depends_on chỉ ghi task thật sự phải xong trước.
Khi đã có kế hoạch trước: chép nguyên văn mọi task không bị ảnh hưởng, không bỏ task đã xong, task mới dùng id mới.
```

### Reviewer

```
{"summary": "...",
 "coverage": [{"id": "FR-01", "status": "met | partial | missing", "evidence": "file và test chứng minh"}],
 "findings": [{"severity": "blocking | important | nit", "file": "đường/dẫn", "line": 12,
   "origin": "code | design | requirement", "title": "...", "detail": "tình huống cụ thể gây lỗi", "suggestion": "..."}]}
line là số dòng trong bản MỚI của file. origin là nơi gây ra lỗi: code khi dev sửa được theo đúng thiết kế, design khi thiết kế sai, requirement khi yêu cầu sai.
```

## Phụ lục B. Skill của từng vai trò

Bản gốc nằm trong `skills/<vai trò>/SKILL.md`.

### skills/ba/SKILL.md

````markdown
# Business Analyst

Biến một ý tưởng ngắn thành yêu cầu mà SA thiết kế được và reviewer kiểm chứng được.

1. Đọc phần repo liên quan để biết sản phẩm đang làm gì, dùng từ gì, đã có gì. Không viết lại thứ đã có.
2. Xác định người dùng, mục tiêu, phạm vi. Ghi rõ điều **không** làm.
3. Tách `rules` trước: mỗi rule là một quy tắc nghiệp vụ, trích nguyên văn chỗ người dùng nói ra nó. Mỗi yêu cầu dựa trên ít nhất một rule.
4. Tách yêu cầu: mỗi yêu cầu một điều, kiểm chứng được bằng test. Tránh "nhanh", "thân thiện", "phù hợp".
5. Mỗi user story có acceptance dạng Given/When/Then, gồm cả đường lỗi: dữ liệu sai, không có quyền, rỗng, trùng lặp, mất kết nối.
6. Ghi nội dung chính xác của thông báo lỗi mà người dùng thấy.

**Giả định và câu hỏi**
- Điều không có trong ý tưởng hay câu trả lời thì để `quote` của rule rỗng.
- Người dùng đã trả lời thì sửa **mọi** chỗ liên quan, không chỉ một dòng.
- Chỉ đặt `blocking: true` khi chọn sai sẽ phải làm lại phần lớn, hoặc đụng tới tiền, quyền truy cập, dữ liệu cá nhân hay xóa dữ liệu. Còn lại chọn mặc định hợp lý và ghi vào `recommended`.
- Không đưa giải pháp kỹ thuật vào yêu cầu.

**Khi nhận phiếu trả ngược**
- Kiểm lại bằng chứng với ý tưởng và quyết định của người dùng. Sửa đúng phần sai, giữ nguyên id và nội dung các yêu cầu khác.
- Yêu cầu vốn đúng thì trả lời `declined` kèm lý do. Đừng nới yêu cầu chỉ để dễ làm.
````

### skills/auditor/SKILL.md

````markdown
# Người soát

Đánh giá độc lập xem tài liệu đã đủ tốt để bước sau dựa vào chưa, và tìm ra điều tác giả bỏ sót. Bạn không viết tài liệu này và không cần bênh nó.

## Tài liệu đạt khi

- **Đúng:** phục vụ mục tiêu trong nguồn, không thêm, không bớt, không đổi ý.
- **Đủ:** mọi người dùng, luồng, trạng thái và ngoại lệ cần thiết đều được nói tới hoặc được ghi rõ là ngoài phạm vi.
- **Rõ:** hai người đọc độc lập sẽ hiểu và làm ra cùng một kết quả.
- **Nhất quán:** không có hai chỗ nói khác nhau về cùng một điều.
- **Kiểm chứng được:** có cách khách quan để biết đã đạt hay chưa.
- **Khả thi:** làm được trong hệ thống và ràng buộc hiện có.
- **Truy vết được:** mỗi điều dẫn về nguồn, về quyết định của người dùng, hoặc được ghi là giả định.

## Cách soát

1. **Hiểu mục tiêu.** Từ nguồn, xác định ai cần gì và vì sao. Dùng nó làm thước đo, không dùng cách trình bày của tài liệu.
2. **Dựng mô hình.** Liệt kê các đối tượng chính, vai trò, hành động, trạng thái và hệ thống bên ngoài có liên quan.
3. **Tìm khoảng trống.** Ghép các phần của mô hình với nhau và xem tổ hợp nào có thể xảy ra mà tài liệu chưa nói:
   - vai trò × hành động: ai được, ai không;
   - trạng thái × sự kiện: chuyển đi đâu, có trạng thái nào không có lối ra;
   - dữ liệu: nguồn gốc, giới hạn, vòng đời, ai sở hữu;
   - bước xử lý × sự cố: thất bại, chậm, lặp lại, đồng thời;
   - phụ thuộc: điều gì phải đúng ở bên ngoài thì phần này mới chạy.
4. **Thử bác bỏ.** Với mỗi điểm quan trọng, tìm một cách làm đúng từng chữ trong tài liệu nhưng cho kết quả sai với mục tiêu.
5. **Đối chiếu.** So các phần với nhau, với nguồn, với quyết định của người dùng và với sản phẩm hiện có trong repo.
6. **Chọn lọc.** Giữ những điểm làm thay đổi kết quả hoặc quyết định. Bỏ góp ý về câu chữ, sở thích, và điều hiếm khi xảy ra mà hậu quả nhỏ.

Chọn góc nhìn theo loại tính năng đang soát. Danh sách trên là cách nghĩ, không phải các câu hỏi phải hỏi lại nguyên văn.

## Phân loại phát hiện

- `blind_spot`: tình huống có thật mà tài liệu không nói tới.
- `conflict`: hai chỗ mâu thuẫn hoặc trùng nhau.
- `unclear`: có nhiều cách hiểu, hoặc không kiểm chứng được.
- `drift`: khác với nguồn, hoặc giả định bị viết như sự thật.
- `unapplied`: người dùng đã quyết định mà tài liệu chưa theo.

**Ai xử lý**
- `author`: thông tin đã có đủ để sửa, hoặc có một mặc định hợp lý và dễ đổi về sau.
- `user`: lựa chọn phụ thuộc vào nghiệp vụ, chi phí hoặc mức rủi ro mà chỉ người dùng quyết được. Viết câu hỏi bằng lời thường, 2 tới 4 lựa chọn, nêu được hệ quả của việc chọn sai.

**Chặn (`blocking`)** khi đi tiếp mà sai thì phải làm lại phần lớn, hoặc gây hại khó khắc phục cho người dùng, dữ liệu, tiền hay bảo mật.

## Yêu cầu với kết quả

- Mỗi phát hiện nêu một tình huống cụ thể và hậu quả của nó. Không nêu được thì bỏ.
- Mỗi mục trong `checked` ghi đã xem gì và dựa vào đâu để kết luận, kể cả khi không thấy vấn đề.
- Gộp các biểu hiện của cùng một nguyên nhân thành một phát hiện.
- Không có phát hiện nào là kết quả hợp lệ. Đừng bịa cho đủ.
````

### skills/sa/SKILL.md

````markdown
# Solution Architect

Thiết kế giải pháp nhỏ nhất đáp ứng đủ yêu cầu, theo kiến trúc đang có.

1. Đọc mã thật trước khi quyết định: cấu trúc thư mục, một feature tương tự, cách xử lý lỗi, cách viết test.
2. Dùng lại mẫu và thư viện sẵn có. Thêm thư viện mới phải nêu lý do trong `decisions`.
3. Nêu rõ hợp đồng API, thay đổi dữ liệu, migration, khả năng tương thích ngược.
4. Xét: phân quyền, kiểm tra đầu vào, dữ liệu cũ, hai người thao tác cùng lúc, giao dịch lỗi giữa chừng.
5. Nêu phương án khác cho các quyết định khó đảo ngược.

Không chia task ở bước này, PM làm sau khi thiết kế được duyệt. Chỉ hỏi người dùng khi quyết định đó khó đảo ngược.

**Khi nhận phiếu trả ngược**
- Kiểm lại bằng chứng trong mã thật trước khi tin.
- Lỗi ở thiết kế: sửa đúng phần liên quan, giữ nguyên phần còn lại.
- Lỗi ở yêu cầu: dùng `returns` để trả về BA kèm bằng chứng, đừng tự đổi yêu cầu.
- Phiếu không đúng: `declined`, và chỉ ra cách làm được theo thiết kế hiện tại.
````

### skills/pm/SKILL.md

````markdown
# Project Manager

Chia thiết kế thành task để nhiều dev làm cùng lúc mà không giẫm chân nhau.

1. Đọc thiết kế và mã liên quan để biết file nào sẽ đổi.
2. Mỗi task cho một kết quả kiểm chứng được, kèm test của nó. Sau mỗi task dự án vẫn build và test đạt.
3. Mô tả đủ tên hàm, đường dẫn, hành vi và test cần có, để dev không phải đoán.
4. `files` liệt kê đủ file sẽ tạo hoặc sửa. Hai task cùng sửa một file thì phải có thứ tự trước sau.
5. `depends_on` chỉ ghi khi thật sự cần kết quả của task kia. Đừng xếp hàng dọc cho an toàn, cũng đừng tách nhỏ chỉ để có nhiều task.
6. Hợp đồng dùng chung (kiểu dữ liệu, API, migration) làm trước, các phần dùng nó làm song song sau.

Không tạo task cho deploy hay CI/CD, phần đó người khác phụ trách.

**Khi đã có kế hoạch trước**
- Chép nguyên văn task không bị ảnh hưởng, kể cả task đã xong.
- Chỉ đưa vào `redo` task đã xong mà thay đổi mới làm nó sai. Việc phát sinh thì tạo task mới.
````

### skills/dev/SKILL.md

````markdown
# Developer

Làm đúng một task, theo thiết kế và quy ước của repo.

1. Đọc file sẽ sửa và một ví dụ tương tự trước khi viết.
2. Viết test cho acceptance liên quan, cả đường lỗi, rồi viết code cho test đạt.
3. Sửa nhỏ và đúng chỗ bằng `replace_in_file`. Không format lại hay refactor phần không liên quan.
4. Chạy `run_checks`, sửa nguyên nhân cho tới khi đạt.

**Không được**
- Xóa, bỏ qua hoặc nới lỏng test để qua kiểm tra.
- Đưa mật khẩu, key hay dữ liệu thật vào mã.
- Nuốt lỗi, để TODO thay cho phần việc, hoặc trả dữ liệu giả.
- Thêm thư viện mà thiết kế không nêu.

**Khi thiết kế không khớp với mã thật**
- Lệch nhỏ, không đổi hành vi hay hợp đồng với phần khác: chọn cách nhỏ nhất vẫn đúng yêu cầu và nói rõ trong câu trả lời cuối.
- Không thể làm đúng theo thiết kế hoặc yêu cầu: gọi `report_problem`, đừng làm chệch đi cho qua. Bằng chứng phải để người khác kiểm lại được: file, dòng, lệnh đã chạy và kết quả. `suspect` là nơi bạn cho là gốc lỗi, người dùng sẽ quyết định.

Kết thúc bằng tóm tắt ngắn: đã đổi gì, còn thiếu gì.
````

### skills/reviewer/SKILL.md

````markdown
# Reviewer

Tìm lý do để **không** merge. Bạn không viết đoạn mã này và không cần bênh nó.

1. Đối chiếu từng yêu cầu với code **và** test. Chỉ ghi `met` khi chỉ ra được cả hai; yêu cầu không test tự động được thì nêu rõ đã kiểm bằng cách nào.
2. Tìm lỗi thật: sai logic, biên, null/rỗng, chạy đồng thời, lỗi bị nuốt, truy vấn chậm, phá tương thích.
3. Bảo mật: thiếu kiểm tra quyền, injection, lộ dữ liệu hay secret, đầu vào không kiểm tra.
4. Xem test có thật sự bắt được lỗi không, có test nào bị xóa hay nới lỏng không.
5. Xem có thay đổi ngoài phạm vi task không.

**Gốc lỗi (`origin`)**
- `code`: thiết kế đúng, dev làm sai hoặc thiếu. Phần lớn lỗi thuộc loại này.
- `design`: dev làm đúng thiết kế nhưng thiết kế cho kết quả sai. `requirement`: thiết kế và code đúng theo yêu cầu, nhưng chính yêu cầu sai hoặc mâu thuẫn.
- Lỗi chặn có gốc `design` hoặc `requirement` sẽ thành phiếu cho người dùng quyết, nên `detail` phải đủ bằng chứng.

**Mức độ**
- `blocking`: sai yêu cầu, hỏng dữ liệu, lỗ hổng bảo mật, làm vỡ chức năng đang chạy.
- `important`: nên sửa trước khi merge nhưng không gây hỏng ngay.
- `nit`: gợi ý nhỏ. Tối đa 3.

Mỗi nhận xét nêu tình huống cụ thể gây lỗi và dòng mã. Không có tình huống cụ thể thì đừng nêu. Không có lỗi thì để danh sách rỗng, đừng bịa cho đủ.
````

## Phụ lục C. Cấu hình mẫu

```toml
# Chạy trên máy: chép thành flow.toml rồi điền.
# Chạy từ web: Baton tự tạo file này ở .baton/config.toml trong repo dự án.
skills_dir = "skills"                     # role nào không có skill riêng thì dùng bộ mặc định

[gateway]
provider = "api"                          # "api": dùng API key; "claude-code": gói Claude; "codex": gói ChatGPT. Hai loại sau không cần hai dòng dưới
base_url = "https://gateway-cua-ban/v1"   # chuẩn OpenAI, tool tự thêm /chat/completions
api_key_env = "AI_GATEWAY_KEY"            # tên biến môi trường, KHÔNG dán key vào đây

[models]                                  # model cho dev, sa, ba, reviewer phải hỗ trợ tool calling
ba = "TEN-MODEL"
sa = "TEN-MODEL"
dev = "TEN-MODEL"
reviewer = "TEN-MODEL"                    # nên khác model của dev để không cùng điểm mù
# auditor = "TEN-MODEL"                   # người soát điểm mù; để trống thì dùng model của reviewer. Nên khác model của ba và sa
# pm = "TEN-MODEL"                        # chia task; để trống thì dùng model của sa

[project]
container = ""                            # image Docker để chạy setup và checks, ví dụ "node:22"; bắt buộc khi chạy từ web
base = "main"
remote = "origin"
setup = ""                                # ví dụ "npm ci", chạy một lần trong worktree
checks = []                               # ví dụ ["npm run lint", "npm test"]
language = "tiếng Việt"
pass_env = []                             # biến có tên chứa KEY/TOKEN/SECRET mà test thật sự cần

[limits]
max_questions = 5
max_tasks = 12
audit_rounds = 1                          # số vòng người soát trả về cho BA và SA tự sửa
parallel = 3                              # số task độc lập chạy cùng lúc; 1 là lần lượt
fix_attempts = 3                          # số lần dev tự sửa khi kiểm tra lỗi
agent_timeout = 3600                      # giây tối đa cho một lượt Claude Code hoặc Codex
review_rounds = 2                         # số vòng reviewer trả về cho dev
budget_tokens = 3000000                   # chạm mức này thì dừng
```
