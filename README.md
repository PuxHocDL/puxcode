# puxcode

Một cú bấm để có một coding agent chạy bằng **LLM miễn phí**:

- **[FreeLLMAPI](https://github.com/tashfeenahmed/freellmapi)**: gom free tier của hàng chục nhà cung cấp (Gemini, Groq, Cerebras, OpenRouter…) thành một API duy nhất, tự chuyển model khi một bên hết quota.
- **[OpenCode](https://github.com/sst/opencode) web 2.3.2**: giao diện agent trong trình duyệt, có thêm hai tính năng của puxcode:
  - **Quota**: pill `Quota 45/48` trên ô chat và tab Quota bên phải, cho biết từng model đã dùng bao nhiêu token, còn bao nhiêu hạn mức, model nào đang bị khóa. Nút **Use** đổi model ngay tại đó.
  - **Thêm thư mục**: pill `Add folder` trên ô chat, chọn thư mục là mở phiên làm việc mới trong thư mục đó.
- **Skills** (Apache-2.0, từ [anthropics/skills](https://github.com/anthropics/skills)): làm Word, Excel, PowerPoint, PDF, thiết kế front-end, viết MCP server, test web app, tạo skill mới…
- **MCP tools**: Playwright (điều khiển trình duyệt thật) và Context7 (tra tài liệu thư viện mới nhất).
- **AGENTS.md**: hướng dẫn agent cách làm việc cẩn thận (đọc trước khi sửa, chạy test trước khi báo xong, hỏi trước khi làm việc khó hoàn tác).

## Cần có

- Windows 10/11
- [Git](https://git-scm.com)
- [Node.js 22 LTS](https://nodejs.org) (bản 20 đến 24 đều được)
- Khoảng 3 GB trống. Lần đầu cài mất 5–10 phút tùy mạng.

`bun` sẽ được tự cài nếu máy chưa có.

## Dùng

```powershell
git clone https://github.com/PuxHocDL/puxcode.git
cd puxcode
.\puxcode
```

Hoặc bấm đúp **`puxcode.cmd`**.

Lần đầu, puxcode tải và cài mọi thứ vào thư mục `.deps\`, rồi:

1. mở cửa sổ **FreeLLMAPI** (giữ nó mở),
2. nối OpenCode với FreeLLMAPI,
3. mở **OpenCode** trong trình duyệt, đã đăng nhập sẵn.

Các lần sau chỉ cần chạy lại `.\puxcode`: nó bật những gì chưa chạy rồi mở trình duyệt.

### Việc nên làm ngay sau lần đầu

Mới cài thì chỉ có vài model không cần key (yếu, hạn mức thấp). Để có model mạnh:

1. Mở dashboard FreeLLMAPI: **http://localhost:5173**, tạo tài khoản admin.
2. Vào trang **Keys**, thêm key miễn phí của **Google AI Studio (Gemini)**, **Groq**, **Cerebras**, **OpenRouter**…
3. Trong OpenCode, gõ `/free-models-sync` rồi chạy lại `.\puxcode` để danh sách model cập nhật.

Mỗi người dùng key của chính mình. Key được mã hóa và chỉ nằm trên máy bạn.

## Lệnh trong OpenCode

| Lệnh | Tác dụng |
|---|---|
| `/quota` | Mở tab Quota |
| `/folder` | Mở hộp chọn thư mục (giống pill Add folder) |
| `/free-models` | Liệt kê model đang dùng được |
| `/free-models-sync` | Cập nhật danh sách model sau khi thêm key |
| `/free-quota` | Quota dạng chữ |

## Tùy chọn

```powershell
.\puxcode -Stop         # tắt OpenCode web và server quota
.\puxcode -Rebuild      # cài lại dependency, build lại OpenCode
.\puxcode -InstallOnly  # chỉ cài, không bật gì
.\puxcode -NoBrowser    # không tự mở trình duyệt
```

## Cổng và file

| | Địa chỉ |
|---|---|
| OpenCode web | http://127.0.0.1:4096 (mật khẩu ở `.deps\opencode-password.txt`) |
| FreeLLMAPI API | http://localhost:3001 |
| FreeLLMAPI dashboard | http://localhost:5173 |
| Server quota | http://127.0.0.1:3099 |

Mọi thứ chỉ nghe trên máy bạn. Cấu hình OpenCode nằm ở `%USERPROFILE%\.config\opencode\`: puxcode chỉ **gộp thêm** vào đó (MCP, lệnh, skills), không xóa cấu hình bạn tự viết. `AGENTS.md` chỉ được tạo khi bạn chưa có.

## Gỡ

```powershell
.\puxcode -Stop
```

Đóng cửa sổ FreeLLMAPI, rồi xóa thư mục `puxcode`. Nếu muốn gỡ hẳn cấu hình: xóa các thư mục trong `%USERPROFILE%\.config\opencode\skills\` có file `.puxcode`, và các mục `freellmapi`, `playwright`, `context7` trong `opencode.json`.

## Cấu trúc repo

```
puxcode.cmd / puxcode.ps1   bộ cài + khởi động
patches/                    bản vá OpenCode 2.3.2 (plugin Quota, Add folder, 2 sửa lỗi Windows)
config/scripts/             server quota, lọc model
config/commands/            lệnh /free-models, /free-quota…
config/AGENTS.md            hướng dẫn làm việc cho agent
tools/                      cài cấu hình, nối OpenCode với FreeLLMAPI
```

Phiên bản FreeLLMAPI, OpenCode và skills được ghim cố định trong `puxcode.ps1`.

## Giới hạn

- Model miễn phí không bằng model trả phí: chậm hơn, đôi khi bị giới hạn, chất lượng giảm về cuối ngày khi model tốt hết quota.
- Hiện chỉ hỗ trợ Windows.
