# MaiVideo StoryAI — quy trình AI Drama

## Hai luồng đưa kịch bản vào project

- **Kịch bản nguồn AI Drama**: văn bản thường để dán khi tạo project. Gồm cốt truyện trọn vẹn, ghi chú story/canon, hồ sơ nhân vật/bối cảnh gọn và outline theo chunk. StoryAI tạo scene khi chạy từng chunk.
- **Nhập JSON**: `scene-script.v1` cho một tập/chunk hoặc `scene-series.v1` cho nhiều tập. Chỉ xuất JSON khi người dùng yêu cầu.
- Không biến project settings thành nội dung kịch bản. Model/provider, thời lượng clip, style, aspect ratio và các lựa chọn media được cấu hình trong UI.

## Hồ sơ nhân vật và bối cảnh trong UI

Tab **Nhân vật** quản lý tên, mô tả nhận diện, prompt ảnh, ảnh tham chiếu và voice tùy chọn. Mô tả dùng cho nhận diện hình ảnh; để tính cách, arc, quan hệ và cách viết thoại ở ghi chú câu chuyện riêng. Mỗi nhân vật có thể dùng voice riêng do người dùng chọn trong UI.

Tab **Bối cảnh** quản lý tên, bí danh, mô tả, prompt ảnh và ảnh tham chiếu. Mô tả nên nêu bố cục, lối vào, landmark, vật liệu và các điểm không đổi qua góc quay.

Prompt hồ sơ:

- **Nhân vật**: bảng casting contact sheet ngang (16:9) cùng một nhân vật trên nền giấy studio xám nhạt (`plain light-gray paper studio backdrop`), ánh sáng mềm cạnh cửa sổ (`soft window-like side light with weaker ambient fill`), gồm đúng 3 ảnh tách biệt từ trái sang phải: **TRÁI** chân dung cận đầu-vai chính diện, **GIỮA** bán thân góc nghiêng 3/4, **PHẢI** toàn thân chính diện rõ cả hai tay, hai chân và toàn bộ giày dép. Prompt ảnh hồ sơ nên có cấu trúc rõ các mục ổn định (`SUBJECT`, `FACE`, `HAIR`, `FIGURE`, `OUTFIT`, `GARMENT DETAILS`, `POSTURE`, `CHARACTER EXCLUDE`), giữ khuôn mặt, độ tuổi đã xác lập, kết cấu da tự nhiên, tóc, vóc dáng, cấu trúc trang phục/đường may và màu sắc nhất quán; không thêm props cầm tay chưa có trong canon. StoryAI tự động ghép khung `LAYOUT` 16:9 và thích ứng khối `PHOTOGRAPHY` / `RENDERING & LIGHTING` theo `Style Hình Ảnh` của project.
- **Bối cảnh**: 1 khung hình môi trường rõ bố cục (chia vùng trái/giữa/phải/sau cho nội thất hoặc tiền/trung/hậu cảnh cho ngoại cảnh), chừa khoảng trống cho blocking và tiền cảnh thoáng cho camera, chỉ giữ kiến trúc/địa hình và đạo cụ cố định tái diễn. Không có người/động vật/sinh vật (không nhắc nhân vật vắng mặt), không ghi cứng tỷ lệ khung hình hay "no CGI" khi dự án dùng 3D/anime/stylized; không bắt buộc board 2×2 bốn hướng.
- Đây là ảnh hồ sơ. `image_prompt` mô tả đúng frame mở đầu tại 0 giây. Video dùng ảnh cảnh làm chuẩn bối cảnh và bố cục, ảnh tham chiếu nhân vật để khóa nhận diện/trang phục; không gửi thêm ảnh hồ sơ bối cảnh khi ảnh cảnh đã được dùng.
- Trong prompt cảnh, khi ảnh tham chiếu nhân vật đã được gắn, để ảnh giữ chuẩn khuôn mặt và tuổi biểu kiến; không lặp lại hoặc định nghĩa lại các đặc điểm ổn định này trong `image_prompt`/`video_prompt`. Biểu cảm và diễn xuất của khoảnh khắc vẫn được mô tả. Khi không có ảnh, dùng mô tả canon trong Character Bible và không bịa/thay đổi tuổi hoặc nhận diện. Character Bible và prompt ảnh hồ sơ tiếp tục ghi rõ tuổi/nhận diện đã xác lập.
- Chỉ khóa vị trí trái/phải, landmark, eyeline và trục 180° khi brief, blocking, ảnh cảnh hoặc hồ sơ bối cảnh đã xác lập. Giữ hướng màn hình qua các góc đối thoại; vượt trục chỉ khi có chuyển động/blocking có chủ đích và xác lập lại hướng. Không thêm điều kiện nền không được canon hỗ trợ, như “NO doors visible”.

## Visual style và Style Hình Ảnh

Hai trường được chọn độc lập trong form project và cùng áp dụng nhất quán cho ảnh hồ sơ, ảnh cảnh, video.

**Visual style** điều khiển hướng ánh sáng, bảng màu, tương phản và không khí:

| Preset | Đặc điểm |
| --- | --- |
| Cinematic | Ánh sáng có chủ đích, chiều sâu không khí và grade điện ảnh cân bằng |
| Warm & emotional | Tông ấm, chuyển bóng mềm, ánh sáng giàu cảm xúc |
| Bright & vibrant | Màu sáng, sinh động, chủ thể dễ đọc |
| Dark & suspenseful | Bóng tối có kiểm soát, điểm sáng chọn lọc, không khí hồi hộp |
| Dreamlike | Ánh sáng dịu, màu nhiều lớp, cảm giác mộng và kỳ ảo |
| Neon atmosphere | Đèn màu, phản chiếu có kiểm soát, tương phản lạnh/ấm |
| Natural documentary | Ánh sáng tự nhiên, màu tiết chế, môi trường chân thực |

**Style Hình Ảnh** điều khiển chất liệu và cách dựng hình:

| Preset | Đặc điểm |
| --- | --- |
| Photorealistic | Chất liệu và ánh sáng gần ảnh thật |
| 2D anime | Nét viền rõ, cel shading, biểu cảm anime vẽ 2D |
| 2D storybook | Minh hoạ 2D, hình khối biểu cảm, nền có chất liệu vẽ |
| Stylized 3D | Nhân vật 3D cách điệu, silhouette rõ, không hướng ảnh thật |
| Family 3D animation | Hoạt hình 3D thân thiện, biểu cảm, hoàn thiện bóng bẩy |
| Painterly illustration | Bề mặt cọ vẽ, màu nhiều lớp, nền vẽ tay |
| Graphic novel | Viền mực đậm, sáng tối đồ hoạ; không có khung truyện hay chữ |
| Stop-motion clay | Đất nặn có dấu vết thủ công, ánh sáng như phim stop-motion |

Kết hợp hai trường tự do, ví dụ **2D anime + Dark & suspenseful** hoặc **Family 3D animation + Bright & vibrant**. Hành động, phiêu lưu, động vật và sci-fi là thể loại/chủ đề; chúng không thay thế hai trường style. Với câu chuyện về động vật, chọn chất liệu dựng hình riêng (ví dụ 2D anime hoặc Family 3D animation) rồi giữ đúng loài và giải phẫu theo canon. Người dùng có thể nhập mô tả tuỳ chỉnh.

Khi người dùng muốn “kiểu Disney”, gợi ý **Family 3D animation** ở Style Hình Ảnh; chọn màu/ánh sáng riêng ở Visual style. Mô tả đặc điểm chung, không yêu cầu sao chép chính xác hãng hoặc phim cụ thể. Style không bảo đảm lượt xem; không ghép nhiều chất liệu render trong cùng một project.

Kịch bản JSON nên có `series_bible` và dùng `characters`, `location_name` với đúng tên canonical ở từng cảnh. StoryAI đồng bộ hồ sơ từ Bible hoặc cảnh sau khi import; mô tả bối cảnh được gắn vào prompt tạo ảnh của từng cảnh. Ảnh tham chiếu bối cảnh được gửi kèm nếu đã có sẵn, không cần tạo trước. Voice, audio và video vẫn được cấu hình riêng trong project.

## Thoại, kịch tính scene và voice

- **Quy tắc giữ chân người xem (Audience Retention):**
  - Cảnh mở đầu tập (Scene 1): Bắt buộc nhảy thẳng vào xung đột (*In Media Res*), không mở đầu bằng phong cảnh tĩnh hay lời chào hỏi xã giao vô nghĩa.
  - Mỗi cảnh (10–15 giây) phải có một **Turn (chuyển dịch tình thế)**: cuối cảnh nhân vật phải rơi vào một nhận thức mới, phát hiện mới hoặc hiểm họa mới so với đầu cảnh.
  - Cảnh cuối tập (Final scene of chunk): Luôn gài một **Cliffhanger nghẹt thở** hoặc một câu thoại lật ngược tình thế để giữ chân người xem bấm ngay sang tập sau.
- **Kỹ thuật viết lời thoại cuốn hút (High-Retention Dialogue):**
  - Lời thoại phải có **Subtext** (lời ngoài mặt, ý bên trong): nhân vật thăm dò, che giấu hoặc tấn công đối phương, không nói huỵch toẹt cảm xúc bên trong hay đọc bài giảng giải thích cho khán giả.
  - **Ngữ điệu tiếng Việt tự nhiên:** Câu từ giàu hình ảnh, nhịp thở đời thường; ưu tiên câu trọn vẹn, biểu cảm 12–18 từ, có thể dài hơn khi nhịp tự nhiên. Đan xen có chủ đích câu ngắn trọn vẹn 3–7 từ để nhấn hoặc bùng nổ; câu dưới 12 từ chỉ dùng khi có dụng ý. Cấm băm nhỏ ý hay thành mẩu 4–7 từ.
  - Tránh tuyệt đối văn mẫu dịch máy tiếng Anh ("Ồ thật sao?", "Tôi e rằng...", "Điều đó là không thể!").
- **Đạo diễn hình – tiếng (Off-screen dialogue, reaction coverage & detail inserts — mọi thể loại):**
  - Không khóa mọi lượt thoại vào cảnh quay trực diện mặt người nói (talking-head). Trong mọi bối cảnh (bàn ăn, phòng họp, hành lang, khoang tàu, hội trường...), cắt hoặc lia máy sang người nghe, những người xung quanh hoặc toàn cảnh không gian để bắt phản ứng thật trong lúc người nói tiếp tục ngoài khung; ghi rõ `<Speaker> speaks off-screen` / `speaks from the distant background` (hoặc `close-up on <Listener>` while `<Speaker> speaks off-screen`) trong `video_prompt` để StoryAI tự tắt lip-sync trên người nghe và giữ miệng họ khép tự nhiên. Với hài không lời, dùng tiếng động hoặc tác nhân ngoài khung dẫn tới phản ứng tương tự.
  - Đan xen cận đặc tả tâm lý/đạo cụ (đôi mắt, bàn tay siết ly/tài liệu/tay nắm cửa/thiết bị), Rack Focus tiền–hậu cảnh (đạo cụ ở gần chuyển nét ra người nói xa hoặc nhóm người phản ứng), tương phản cỡ cảnh (góc cao/toàn cảnh cô lập đối lập góc thấp/ngược sáng), và cú quay chậm sau lưng nhân vật im lặng dưới giọng nói/âm thanh dồn ép rồi cắt gắt sang cận biểu cảm không lời. Luôn khai báo `SFX:` đúng chất âm học không gian (độ vang, tiếng nền/xì xào, foley vật lý) để làm điểm neo chuyển cảnh.
- Mỗi cảnh có thể có nhiều lượt thoại. Không tách cảnh chỉ vì đổi speaker.
- `dialogue_segments` là timeline phân speaker: mỗi lượt có `speaker_character`, `text`, `start_sec`, `end_sec`. Speaker phải là tên canonical hoặc `NARRATOR`; cue theo thứ tự và nằm trong duration cảnh.
- `dialogue_or_voiceover` nối chính xác các câu theo thứ tự, không kèm nhãn speaker. `speaker_character` cấp scene ghi người nói đầu tiên. Cảnh im lặng dùng `NONE`, chuỗi thoại rỗng và `dialogue_segments: []`.
- StoryAI chọn voice theo hồ sơ nhân vật; GPT không xuất voice ID, tên voice, TTS hay voice direction.
- `start_sec`/`end_sec` là timeline của câu chuyện. Chúng không chọn model hoặc tự đổi thời lượng clip do model video tạo; model và clip duration được cấu hình riêng trong project UI. Nếu một clip cần diễn trọn beat, hãy dùng beat phù hợp clip length đã chọn hoặc chia cảnh.
- Mỗi cảnh tối đa 15 giây. Timeline liên tục toàn series; ID dạng `S001`, `S002`… nối tiếp qua các tập.
- `image_prompt` tiếng Anh mô tả một frame hoàn chỉnh; `video_prompt` tiếng Anh mô tả blocking, acting, camera, pacing và ambience phù hợp cảnh.

## Cách nhập JSON trong StoryAI

- Import nhận `scene-script.v1` hoặc `scene-series.v1`. Các trường thật sự được importer yêu cầu và mapping scene nằm trong `MaiVideo_StoryAI_Import_Reference.md`.
- `scene-series.v1` có thể giữ `series_bible` dưới dạng metadata. StoryAI dùng các mục `characters`/`locations` trong Bible để đồng bộ hồ sơ UI; điền `image_prompt` cho profile và dùng cùng tên canonical ở các cảnh. `location_name` là bắt buộc cho từng cảnh AI Drama để ảnh bối cảnh tương ứng được gắn vào prompt ảnh.
- Khi tạo project mới bằng màn **Nhập JSON**, tên project và project/media settings do form cung cấp. Không dựa vào `project` metadata trong JSON để cấu hình model, duration clip hay hồ sơ.
- Không cần gửi `publishing_package` mặc định. Tạo title/thumbnail bằng công cụ Publishing trong project khi cần.

## Bảo toàn nội dung

- Brief, transcript, bible và canon người dùng cung cấp là nguồn sự thật. Không tự bịa tuổi, nguồn gốc, trang phục, quan hệ, công nghệ, phép thuật hoặc props.
- Prompt và lời thoại phải tuân ngôn ngữ video đã chọn; image/video prompts bằng tiếng Anh. Giữ ngoại hình, trang phục, đạo cụ, layout và hướng nhìn nhất quán giữa cảnh.
