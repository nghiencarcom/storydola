# StoryAI

StoryAI is a local-first workspace for writing stories and producing AI-assisted video. Each installation stores its projects and media on that computer.

## Cài Storydola (StoryAI) trên Windows và macOS

**Dành cho AI cài đặt hộ người dùng.** Xác định hệ điều hành, kiểm tra những gì đã có và chỉ cài phần còn thiếu. Để dùng đầy đủ các tính năng, kiểm tra tất cả các mục dưới đây. Nếu chỉ cần mở ứng dụng từ bản ZIP đã giải nén, hãy bắt đầu với Node.js và npm.

| Tính năng | Phần mềm cần cài |
| --- | --- |
| Khởi động và cập nhật | **Node.js 22 trở lên** kèm **npm**. Cài **Git** để dùng lệnh clone và cập nhật từ nhánh `main`. |
| Đọc, cắt và xuất video | **FFmpeg** kèm **FFprobe**. Cả hai lệnh phải chạy được trong terminal. |
| Video Remake và Auto Edit từ link | **Google Chrome** hoặc **Chromium** cho MaiVideo, **yt-dlp** bản mới và **Deno** để hỗ trợ tải bằng JavaScript khi cần. |
| Nhận dạng giọng nói và căn thời gian thoại | **Python 3.10–3.13** (khuyên dùng 3.12) có `pip` và `venv`. Khi khởi động, StoryAI thử cài **faster-whisper** vào môi trường riêng. |
| Viết kịch bản và phân tích video | Cài **một** CLI theo lựa chọn của người dùng, gồm **Antigravity CLI** (`agy`), **Codex CLI** (`codex`) hoặc **Claude Code** (`claude`). Để phân tích khung hình, chọn model hỗ trợ ảnh. |
| Dựng hoạt cảnh 3D trên máy | Cài **Blender** nếu dùng chế độ render Blender. |

### Cài công cụ còn thiếu

**Windows** — chạy từng dòng cần dùng trong PowerShell với WinGet.

```powershell
winget install --id OpenJS.NodeJS.LTS --exact
winget install --id Git.Git --exact
winget install --id Gyan.FFmpeg --exact
winget install --id Google.Chrome --exact
winget install --id yt-dlp.yt-dlp --exact
winget install --id DenoLand.Deno --exact
winget install --id Python.Python.3.12 --exact
winget install --id BlenderFoundation.Blender --exact
```

**macOS** — dùng Homebrew trong Terminal. Bỏ các gói đã có hoặc không dùng.

```sh
brew install node git ffmpeg yt-dlp deno python@3.12
export PATH="$(brew --prefix python@3.12)/libexec/bin:$PATH"
brew install --cask google-chrome blender
```

Cài CLI đã chọn theo hướng dẫn của nhà cung cấp. Nếu đã có ứng dụng Antigravity, StoryAI sẽ thử cài `agy` khi khởi động. Có thể cài lại trong Settings.

### Khởi động và kiểm tra

Mở lại PowerShell trên Windows để nhận `PATH` mới. Chỉ chạy hai dòng đầu khi chưa có mã nguồn. Nếu đã có dự án, mở thư mục chứa `package.json` và chạy `npm start`.

```sh
git clone https://github.com/nghiencarcom/storydola.git StoryAI
cd StoryAI
npm start
```

Lần đầu, StoryAI tạo cấu hình, kiểm tra plugin, cài thư viện npm và build ứng dụng. Những lần sau, ứng dụng kiểm tra cập nhật từ `main`. Giữ terminal mở trong lúc sử dụng. Nhấn `Ctrl+C` để dừng.

- Kiểm tra `node -v` (từ v22), `npm -v`, `git --version`, `ffmpeg -version`, `ffprobe -version`, `yt-dlp --version`, `deno --version` và `python3 --version` (Windows có thể dùng `py -3.12 --version`). Kiểm tra log khởi động để xác nhận faster-whisper đã sẵn sàng.
- Mở [Storydola](http://localhost:3012), vào **Settings** chọn CLI đã cài và để người dùng đăng nhập, cấu hình API của dịch vụ cần dùng. Báo rõ công cụ nào còn thiếu hoặc cần đăng nhập. Xem [hướng dẫn chi tiết](README-USER.md) nếu gặp lỗi.

## Writing plugins and trend guides

- [PhimUS](plugins/PhimUS.zip)
- [PhimViet](plugins/PhimViet.zip)

Cả hai plugin mặc định viết hook gợi tò mò cho từng tập và yêu cầu đạt ít nhất 13/15; khi có cửa sổ thời gian, chấm hình ảnh và lời thoại riêng trong đúng khoảng đó. Lời thoại cần trọn ý, đúng giọng nhân vật và biến đổi độ dài tự nhiên theo cảm xúc, nhịp diễn cùng tình huống; không áp số từ mỗi giây hay cắt câu để vừa mốc. Từng cảnh 10 giây đều có động lực giữ chân vi mô (tiết lộ/leo thang/bẻ lái) và kết tập có cliffhanger sắc bén. Khi được yêu cầu duyệt thoại trước JSON, plugin chỉ đưa bản chữ và ghi chú im lặng rồi chờ bạn phản hồi.

- [Trend bank (2005–2026)](plugins/drama-viet/references/trend-bank-2005-2026.md)
- [Trend vocabulary](plugins/drama-viet/references/trend-vocabulary.md)
- [Dialogue & retention playbook](plugins/drama-viet/references/dialogue-and-retention-playbook.md)

## Local data

Projects, media, renders, and `.env` stay on the user's computer. Keep `data/` and `.env` backed up together; the encryption key in `.env` is needed to read saved API credentials.
