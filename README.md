# StoryAI

**Cài Storydola bằng AI** — Nhấn nút sao chép ở góc phải của khối bên dưới, rồi gửi cho AI có quyền chạy lệnh trên máy của bạn.

```text
Hãy đọc README tại https://github.com/nghiencarcom/storydola, tự động nhận diện hệ điều hành, kiểm tra và cài đặt đầy đủ các phần mềm, thư viện và công cụ còn thiếu.
Tải Storydola phiên bản mới nhất từ nhánh main, cấu hình Agent CLI, MCP và chạy npm start.
Tự xử lý các lỗi phát sinh, kiểm tra toàn bộ cài đặt và chỉ yêu cầu tôi thao tác khi cần cấp quyền, đăng nhập hoặc nhập API key.
```

StoryAI is a local-first workspace for writing stories and producing AI-assisted video. Each installation stores its projects and media on that computer.

## Cài Storydola (StoryAI) trên Windows 11 và macOS

**Dành cho AI cài đặt hộ người dùng.** Xác định hệ điều hành, kiểm tra những gì đã có và chỉ cài phần còn thiếu. Để dùng đầy đủ các tính năng, kiểm tra tất cả các mục dưới đây. Nếu chỉ cần mở ứng dụng từ bản ZIP đã giải nén, hãy bắt đầu với Node.js và npm.

| Tính năng | Phần mềm cần cài |
| --- | --- |
| Khởi động và cập nhật | **Node.js 22 trở lên** kèm **npm**. Cài **Git** để dùng lệnh clone và cập nhật từ nhánh `main`. |
| Đọc, cắt và xuất video | **FFmpeg** kèm **FFprobe**. Cả hai lệnh phải chạy được trong terminal. |
| Video Remake và Auto Edit từ link | **Google Chrome** hoặc **Chromium** cho MaiVideo, **yt-dlp** bản mới và **Deno** để hỗ trợ tải bằng JavaScript khi cần. |
| Nhận dạng giọng nói và căn thời gian thoại | **Python 3.10–3.13** (khuyên dùng 3.12) có `pip` và `venv`. Khi khởi động, StoryAI thử cài **faster-whisper** vào môi trường riêng. |
| Viết kịch bản và phân tích video | Cài **một** CLI theo lựa chọn của người dùng, gồm **Antigravity CLI** (`agy`), **Codex CLI** (`codex`) hoặc **Claude Code** (`claude`). Để phân tích khung hình, chọn model hỗ trợ ảnh. |
| Dựng hoạt cảnh 3D trên máy | Cài **Blender** nếu dùng chế độ render Blender. |

### 1. Chuẩn bị máy mới

AI chỉ chạy phần dành cho hệ điều hành hiện tại, trong tài khoản sẽ dùng Storydola. Cần Internet. Khi hệ điều hành hỏi quyền quản trị, mật khẩu hoặc xác nhận giấy phép, để người dùng thao tác rồi tiếp tục. Nếu lệnh lỗi, xử lý và kiểm tra lại trước khi sang bước phụ thuộc. Không ghi đè thư mục dự án, `.env` hoặc `data/` đã có.

#### Windows 11 · PowerShell

Mở PowerShell và chạy `winget --version`. Nếu không tìm thấy, cài hoặc cập nhật [App Installer từ Microsoft Store](https://apps.microsoft.com/detail/9nblggh4nns1), mở lại PowerShell rồi thử lại. Nếu máy mới đã có App Installer nhưng chưa đăng ký [WinGet](https://learn.microsoft.com/windows/package-manager/winget/), chạy:

```powershell
Add-AppxPackage -RegisterByFamilyName -MainPackage Microsoft.DesktopAppInstaller_8wekyb3d8bbwe
winget --version
```

Cài các gói còn thiếu. Bỏ Blender nếu không dựng 3D, bỏ Chrome nếu đã có Chromium. Nếu Node.js dưới 22, nâng cấp lên LTS trước khi tiếp tục.

```powershell
$packages = @('OpenJS.NodeJS.LTS','Git.Git','Gyan.FFmpeg','Google.Chrome','yt-dlp.yt-dlp','DenoLand.Deno','Python.Python.3.12','BlenderFoundation.Blender')
foreach ($pkg in $packages) {
    winget install --id $pkg --exact --source winget --no-upgrade
    if ($LASTEXITCODE -ne 0) { Write-Warning "Kiểm tra gói $pkg bằng winget list --id $pkg --exact" }
}
```

Đóng và mở lại Windows Terminal hoặc PowerShell để nạp PATH. Nếu PowerShell chặn `npm.ps1` do Execution Policy, dùng `npm.cmd` và `codex.cmd` thay cho `npm` và `codex`. Không cần thay đổi chính sách hệ thống. Nếu thiếu lệnh, dùng `where.exe node`, `where.exe git` hoặc `where.exe ffmpeg` để kiểm tra. Thêm thư mục chứa file thực thi vào **Environment Variables → User variables → Path** rồi mở lại terminal.

#### macOS · Terminal (zsh)

Kiểm tra `xcode-select -p`. Nếu chưa có Command Line Tools, chạy `xcode-select --install`, chờ người dùng hoàn tất hộp thoại cài đặt rồi kiểm tra lại. Nếu `brew --version` chưa chạy được và chưa có [Homebrew](https://brew.sh/), chạy:

```sh
/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
```

Nạp Homebrew cho Apple Silicon hoặc Intel. Chạy trong Terminal của người dùng, không chạy `brew` bằng sudo.

```sh
if [ -x /opt/homebrew/bin/brew ]; then
  brew_bin=/opt/homebrew/bin/brew
else
  brew_bin=/usr/local/bin/brew
fi
brew_line="eval \"\$($brew_bin shellenv)\""
grep -Fqx "$brew_line" ~/.zprofile 2>/dev/null || echo "$brew_line" >> ~/.zprofile
eval "$("$brew_bin" shellenv)"
brew install node git ffmpeg yt-dlp deno python@3.12
brew install --cask google-chrome blender
```

Bỏ các gói đã có hoặc không dùng. Nếu `python3` trỏ tới Python không phù hợp, thêm dòng sau vào `~/.zprofile` một lần và chạy ngay trong Terminal hiện tại:

```sh
export PATH="$(brew --prefix python@3.12)/libexec/bin:$PATH"
```

### 2. Cài một Code Agent CLI

Dùng lựa chọn đã lưu trong **Cài đặt**. Trên máy mới, nếu chưa biết người dùng muốn dùng agent nào, hãy hỏi trước khi cài CLI. Chỉ chạy lệnh trong ô tương ứng. Mở terminal mới sau khi cài, chạy lệnh ở cột cuối và để người dùng đăng nhập trong trình duyệt nếu được yêu cầu.

| Agent | Windows 11 PowerShell | macOS Terminal | Mở và đăng nhập |
| --- | --- | --- | --- |
| [Codex](https://developers.openai.com/codex/cli/) | `npm.cmd install -g @openai/codex` | `npm install -g @openai/codex` | `codex` hoặc `codex.cmd` |
| [Claude Code](https://code.claude.com/docs/en/quickstart) | `winget install --id Anthropic.ClaudeCode --exact` | `brew install --cask claude-code` | `claude` |
| [Antigravity](https://antigravity.google/docs/getting-started/) | Xem lệnh PowerShell bên dưới | Xem lệnh Terminal bên dưới | `agy` |

Chỉ khi chọn Antigravity, chạy **một** lệnh tương ứng với hệ điều hành.

Windows 11 PowerShell:

```powershell
irm https://antigravity.google/cli/install.ps1 | iex
```

macOS Terminal:

```sh
curl -fsSL https://antigravity.google/cli/install.sh | bash
```

Nếu CLI chưa có trong PATH, kiểm tra thư mục do bộ cài thông báo. Với Codex, dùng `npm.cmd prefix -g` trên Windows hoặc `$(npm prefix -g)/bin` trên macOS để xác định thư mục. Nếu dùng ứng dụng Antigravity, StoryAI cũng có thể cài `agy` khi khởi động hoặc từ **Cài đặt**.

### 3. Tải mã nguồn và khởi động

Trên máy mới, mở thư mục cha có quyền ghi rồi chạy hai lệnh sau. Nếu đã có bản clone hoặc ZIP đã giải nén, bỏ qua hai lệnh và mở thư mục chứa `package.json` của StoryAI.

```sh
git clone https://github.com/nghiencarcom/storydola.git StoryAI
cd StoryAI
```

Chạy **`npm.cmd start` trên Windows** hoặc **`npm start` trên macOS**. Giữ terminal này mở. Lần đầu, ứng dụng tạo cấu hình, kiểm tra plugin, thử cài faster-whisper, cài thư viện npm và build. Các lần sau ứng dụng kiểm tra cập nhật từ `main`. Nhấn `Ctrl+C` để dừng.

### 4. Kiểm tra cài đặt trong terminal thứ hai

Mở cùng thư mục dự án. Các lệnh dưới đây cần in ra phiên bản hoặc đường dẫn hợp lệ. Node.js phải từ v22. Chỉ kiểm tra CLI đã chọn và các tính năng đã cài.

**Windows 11 PowerShell**

```powershell
node -v
npm.cmd -v
git --version
ffmpeg -version
ffprobe -version
yt-dlp --version
deno --version
py -3.12 -c "import sys, pip, venv; print(sys.version)"
Get-Command codex.cmd,claude,agy -ErrorAction SilentlyContinue
.\data\tools\faster-whisper\Scripts\python.exe -c "import faster_whisper; print(faster_whisper.__version__)"
```

**macOS Terminal**

```sh
node -v
npm -v
git --version
ffmpeg -version
ffprobe -version
yt-dlp --version
deno --version
python3 -c "import sys, pip, venv; print(sys.version)"
which -a codex claude agy
./data/tools/faster-whisper/bin/python -c "import faster_whisper; print(faster_whisper.__version__)"
```

- Nếu dùng Python khác trên Windows, thay `py -3.12` bằng lệnh Python tương ứng. Nếu đổi `STORYAI_DATA_DIR`, thay `data` bằng đường dẫn đó. Nếu thiếu môi trường Whisper, chạy `py -3.12 -m venv data/tools/faster-whisper` hoặc `python3 -m venv data/tools/faster-whisper`, rồi dùng chính Python trong môi trường trên với `-m pip install "faster-whisper>=1.1.0"` và kiểm tra lại.
- Mở Chrome/Chromium và Blender nếu đã cài. Nếu StoryAI không tìm thấy trình duyệt hoặc yt-dlp, đặt `STORYAI_BROWSER_PATH` hoặc `STORYAI_YT_DLP_PATH` trong `.env` tới file thực thi rồi khởi động lại.
- Mở [Storydola](http://localhost:3012) hoặc địa chỉ trong log. Nếu không mở được, kiểm tra lỗi đầu tiên trong terminal và [hướng dẫn xử lý lỗi](README-USER.md). Giao diện mở được chưa xác nhận CLI hoặc Whisper đã hoạt động.

### 5. Đăng nhập, kết nối MCP và cấu hình API

1. Trên chính máy chạy StoryAI, để người dùng đăng nhập MaiVideo. Trong **Cài đặt**, chọn CLI đã đăng nhập và model hỗ trợ ảnh nếu phân tích video.
2. Mở **Cài đặt → Kết nối coding agent qua MCP**, tạo token nếu được yêu cầu rồi nhấn **Kết nối** đúng agent. Tải lại MCP hoặc khởi động lại CLI. Yêu cầu agent “Dùng StoryAI MCP liệt kê dự án hiện có, không thay đổi dữ liệu”. Danh sách trống vẫn hợp lệ nếu công cụ trả về thành công.
3. Trong **Cài đặt**, chọn nhà cung cấp ảnh, video và giọng nói cần dùng. Để người dùng nhập khóa trực tiếp và lưu. OmniVoice TTS dùng API key MaiVideo. Không đưa khóa, token hay nội dung `.env` vào chat. Không tạo job tính phí để thử cài đặt.
4. AI báo kết quả từng mục đã kiểm tra, phần bỏ qua, lỗi còn lại và bước cần người dùng đăng nhập. Nếu chưa thử tạo media, ghi rõ mới kiểm tra cấu hình. Xem [hướng dẫn sử dụng và kết nối agent](README-USER.md).

## Writing plugins and trend guides

- [PhimUS](plugins/PhimUS.zip)
- [PhimViet](plugins/PhimViet.zip)

Cả hai plugin mặc định viết hook gợi tò mò cho từng tập và yêu cầu đạt ít nhất 13/15; khi có cửa sổ thời gian, chấm hình ảnh và lời thoại riêng trong đúng khoảng đó. Lời thoại cần trọn ý, đúng giọng nhân vật và biến đổi độ dài tự nhiên theo cảm xúc, nhịp diễn cùng tình huống; không áp số từ mỗi giây hay cắt câu để vừa mốc. Từng cảnh 10 giây đều có động lực giữ chân vi mô (tiết lộ/leo thang/bẻ lái) và kết tập có cliffhanger sắc bén. Khi được yêu cầu duyệt thoại trước JSON, plugin chỉ đưa bản chữ và ghi chú im lặng rồi chờ bạn phản hồi.

- [Trend bank (2005–2026)](plugins/drama-viet/references/trend-bank-2005-2026.md)
- [Trend vocabulary](plugins/drama-viet/references/trend-vocabulary.md)
- [Dialogue & retention playbook](plugins/drama-viet/references/dialogue-and-retention-playbook.md)

## Local data

Projects, media, renders, and `.env` stay on the user's computer. Keep `data/` and `.env` backed up together; the encryption key in `.env` is needed to read saved API credentials.
