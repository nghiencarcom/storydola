---
name: storyai-ai-drama
description: Comprehensive guide for coding agents writing episodic AI Drama scripts, character reference locks, 180-degree axis continuity, and 15-second camera combos in StoryAI.
---

# StoryAI — Hướng Dẫn Code Agent Viết Kịch Bản Phim AI Drama Chuẩn Điện Ảnh & Tối Ưu Giữ Chân

Tài liệu này là cẩm nang bắt buộc dành cho Code Agent khi khởi tạo, xây dựng cốt truyện và viết kịch bản JSON (`scene-script.v1`) cho thể loại **Phim AI (AI Drama)** trên StoryAI.

---

## 1. Quy trình 2 Bước Bắt buộc khi Sản xuất AI Drama

Mọi dự án Phim AI do Agent tạo lập bắt buộc phải tuân thủ trình tự sau:

1. **Bước 1: Khởi tạo Dự án & Drama Plan (`storyai_create_ai_drama_project`):**
   - Agent tự soạn kế hoạch hoàn chỉnh gồm: `videoTitle`, `logline`, `synopsis`, `continuityRules`, danh sách `characters` (mở đầu `description` của mọi nhân vật có thoại bằng **giới tính + chất giọng/âm vực phân biệt rõ**, đặc biệt giữa các nhân vật cùng giới như mẹ chồng – con dâu hoặc anh – em: vd `'Female, sharp authoritative elderly alto voice.'` vs `'Female, calm clear youthful voice.'`, `'Male, earnest youthful tenor voice.'` vs `'Male, gruff deep baritone voice.'`, đồng thời không chọn TTS voice ID; kèm base `imagePrompt` chi tiết theo cấu trúc `SUBJECT / FACE / HAIR / FIGURE / OUTFIT / GARMENT DETAILS / POSTURE / CHARACTER EXCLUDE` để hệ thống ghép thành Character Casting Contact Sheet 16:9 3 góc nhìn), danh sách `locations` (kèm base prompt tạo ảnh bối cảnh chuẩn), và mảng `episodes` khớp chính xác số tập theo công thức:
     $$\text{totalScenes} = \left\lceil \frac{\text{durationMinutes} \times 60}{15} \right\rceil$$
     $$\text{expectedEpisodes} = \left\lceil \frac{\text{totalScenes}}{\text{chunkSize}} \right\rceil$$
   - StoryAI sẽ lưu Drama Plan làm kịch bản nguồn (`sourceText`) và tạo cấu trúc chunk dự án (`A01`, `A02`...).

2. **Bước 2: Lấy Context & Nhập JSON Từng Tập Tuần tự:**
   - Gọi `storyai_get_episode_script_context` với `chunkId` tương ứng (`A01`, rồi đến `A02`, `A03`...).
   - Agent tự viết JSON `scene-script.v1` cho riêng tập đó, tuân thủ đúng dải scene ID (`expectedSceneIds`) và nối tiếp timeline (`timelineStartSec`).
   - Gọi `storyai_import_episode_script` với `{ slug, script, replace: false, preserveProjectSettings: true }`. Lặp lại cho đến tập cuối cùng.

---

## 2. Khóa Nhận Diện Nhân Vật & Gắn Token Tham Chiếu (Reference Identity Lock)

Trong StoryAI, mỗi nhân vật chính đều được tạo một **Character Casting Contact Sheet** khung ngang `16:9` trên nền giấy studio xám nhạt gồm 3 góc nhìn tách biệt từ trái sang phải (`LEFT`: cận đầu-vai chính diện · `CENTER`: bán thân góc 3/4 · `RIGHT`: toàn thân chính diện đủ tay chân & giày). Hệ thống gán ảnh tham chiếu theo thứ tự `@Image1`, `@Image2`... hoặc token tên canonical `@CharacterName`.

### A. Lỗi Nghiêm Trọng Cần Tuyệt Đối Tránh
- **Lỗi chép lại văn xuôi mô tả ngoại hình tĩnh:** Trong `image_prompt` hoặc `video_prompt`, Agent tự động chép lại các tính từ mô tả từ Character Bible (*"Ba Loan: 60-year-old Vietnamese mother, wrinkled face, salt-and-pepper hair in a low bun..."* hoặc *"Huong: 32-year-old woman with straight black hair..."*).
- **Hậu quả hệ thống:**
  1. **Kích hoạt lỗi từ chối của StoryAI (`requireReferenceIdentityOnly`):** Hệ thống sẽ ném ngoại lệ và dừng render nếu phát hiện từ khóa tuổi tác (`32-year-old`, `60-year-old`, `elderly`, `young`) hoặc mô tả tĩnh khuôn mặt (`wrinkled face`, `oval face`, `almond eyes`, `skin tone`).
  2. **Gây xung đột mô hình sinh ảnh/video:** Model AI vừa phải bám theo ảnh tham chiếu, vừa cố vẽ lại theo văn bản, dẫn đến việc nhân vật bị "trẻ hóa", đổi kiểu tóc, biến đổi cấu trúc xương mặt hoặc thay đổi phục trang giữa các tập.

### B. Quy Chuẩn Viết Đúng Reference Lock
1. **Chỉ gọi tên Canonical hoặc Token ảnh:**
   * Viết: `@Huong pauses holding the porcelain ladle...` hoặc `Huong stands rigidly on screen-left...`
   * **CẤM:** `A 32-year-old Vietnamese woman named Huong with straight black hair and silver earrings...`
2. **Chỉ mô tả Diễn xuất & Trạng thái tại Frame đó (Frame-Specific State):**
   * Tập trung 100% vào:
     - **Biểu cảm (`emotional expression`):** *eyes wide in shock, lips slightly parted in disbelief, defensive frown, joyful laughter*.
     - **Hướng nhìn (`gaze/eyeline`):** *staring down at the glowing screen, avoiding Huong's direct gaze, looking across the table*.
     - **Tư thế (`body language`):** *posture rigid, shoulders slumped in remorse, standing tall beside the chair*.
     - **Tương tác đạo cụ (`object handling`):** *fingers trembling against the paper, sliding the phone across the table, turning the brass key*.
   * **Mẫu prompt ảnh chuẩn:**
     ```text
     Interior of authentic Vietnamese townhouse dining kitchen, night. Medium shot framing the dark wooden dining table. Huong is paused mid-motion holding a porcelain soup ladle over a steaming bowl of sour soup, her eyes wide in shock as she looks down. Across the table, Ba Loan avoids her gaze, eyes lowered in defensive silence. Binh sits frozen, chopsticks lowered. On the tabletop, a smartphone screen illuminates with an urgent alert.

     REFERENCE LOCK: Bind visual identity, face, age, hair, and costume strictly to attached character reference images for @Huong, @BaLoan, and @Binh. Do not alter facial structure or wardrobe. Warm overhead tungsten pendant light.
     ```

---

## 3. Quy Tắc Trục Quay 180 Độ & Tính Nhất Quán Không Gian (180-Degree Line of Action)

Trong phim ngắn drama, sự đảo lộn phương hướng thị giác giữa các cảnh liên tiếp sẽ làm người xem bị mất định hướng (disorientation) và cắt đứt dòng cảm xúc.

### A. Thiết lập Trục Đối Thoại (Line of Action)
- Trong mọi cảnh có từ 2 nhân vật (đặc biệt là đối thoại, tranh cãi), xác định một đường thẳng tưởng tượng nối giữa 2 nhân vật chính.
- **Quy tắc máy quay:** Mọi góc máy của phân đoạn đó (toàn cảnh, trung cảnh, cận cảnh, qua vai OTS) phải nằm **cùng một phía** của đường thẳng này (Stage-Left hoặc Stage-Right).

### B. Khóa Vị trí Màn hình & Hướng Nhìn (Eyeline Vectors)
- **Nhân vật A (Bên chất vấn/tấn công):** Neo ở **Screen-Left**, hướng nhìn sang phải (**facing screen-right**).
- **Nhân vật B (Bên phòng thủ/giải trình):** Neo ở **Screen-Right**, hướng nhìn sang trái (**facing screen-left**).
- **Khi quay góc qua vai (OTS Shots):**
  * Shot quay A: Camera đặt sau vai phải của B (B ở tiền cảnh screen-right, A ở trung cảnh screen-left nhìn sang phải).
  * Shot quay B: Camera đặt sau vai trái của A (A ở tiền cảnh screen-left, B ở trung cảnh screen-right nhìn sang trái).
  * Hướng nhìn của 2 nhân vật luôn chạm nhau qua từng cú cắt, tạo cảm giác đối thoại chân thực, không bao giờ bị nhảy trục.
- **Mẫu khai báo trong `video_prompt`:**
  ```text
  180-DEGREE AXIS & SCREEN GEOGRAPHY: Camera positioned on the eastern side of the dining table (stage right). Huong is framed screen-left facing screen-right; Binh is framed screen-right facing screen-left. Eyelines and screen direction strictly align across cuts without crossing the line of action.
  ```

---

## 4. Thiết Kế Chuyển Động Máy Quay (Camera Combos) Cho Khung Cảnh 15 Giây

Cảnh 15 giây là chuẩn mực của AI Drama để truyền tải trọn vẹn một beat tâm lý có diễn biến và chuyển đổi cảm xúc. Một prompt video 15 giây chuẩn mực phải được phân bổ thành **3 pha hành động liên tục**, không có thời gian chết:

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                 CẤU TRÚC CHUYỂN ĐỘNG MÁY QUAY 15 GIÂY (3 PHA)               │
└──────────────────────────────────────┬──────────────────────────────────────┘
                                       │
     ┌─────────────────────────────────┼─────────────────────────────────┐
     ▼                                 ▼                                 ▼
Pha 1: 00:00 – 00:05              Pha 2: 00:05 – 00:10              Pha 3: 00:10 – 00:15
(Start Framing & Trigger)         (Movement & Climax Beat)          (End Framing & Hook/Cut)
Cỡ cảnh xuất phát ổn định.        Thực thi combo máy quay chính.     Khóa cỡ cảnh đích (Close-up
Camera bắt đầu di chuyển theo     Chuyển nét (Rack Focus) hoặc      hold hoặc Wide pull-back).
động lực hành động / âm thanh.    di chuyển đồng bộ với thoại.      Khép lại trọn vẹn nhịp diễn.
```

### Bảng Phân Bổ 3 Pha Mẫu
1. **Pha 1 (00:00–00:05):** Mở đầu từ `image_prompt` (Medium Shot / OTS / Low-Angle). Động lực xuất hiện (chuông điện thoại, bước chân xộc vào, đồ vật rơi).
2. **Pha 2 (00:05–00:10):** Camera thực hiện cú di chuyển chủ đạo theo Combo đã chọn (`Slow Push-In`, `OTS Push-In + Rack Focus`, `Lateral Tracking + Counter-Pan`, `Whip Pan + Tracking Follow`) đồng bộ với thoại và phản ứng.
3. **Pha 3 (00:10–00:15):** Dừng tại cỡ cảnh kết thúc (Close-up giữ nét căng thẳng, Pull-Back mở rộng không gian cô đơn, hoặc Pan bám theo nhân vật bước ra khỏi khung hình) trước khi chuyển cảnh.

> **Lưu ý thiết kế beat chi tiết, 2–3s mở đầu & VFX hình thể (15s/30s/60s):**
> - Giữ mô tả chi tiết theo từng mốc thời gian (`00:00–...`) xuyên suốt cảnh. Chuyển động bắt đầu tự nhiên ngay tại `00:00` (không đóng băng khung hình), nhưng **luôn dành `2.0–3.0s` đầu (`00:00–00:02.5`) để setup bối cảnh, vị trí và động tác lấy đà/tiền đề** *trước* cú va chạm mạnh, cú lộn nhào hay hiệu ứng VFX lớn đầu tiên (tránh bị model dồn cao trào ngay ở giây `00:00`).
> - Với biểu cảm/biến dạng hài hước (sưng má, đỏ mặt, sưng đuôi/mông), mô tả theo **giải phẫu tự nhiên trên cơ thể nhân vật** (vd: má đỏ bừng phồng căng từ bên trong và xì khói ở tai, vùng chạm ửng đỏ hài hước) thay vì ví thành vật thể rời (*"quả bóng đỏ"*, *"cherry-red sphere"*), tránh bị model vẽ khối cầu giả dính lên mặt hoặc thân.
> - **12 Chuẩn Kỹ Thuật Chống Lỗi Logic, Vật Lý & Model Video:**
>   1. **Tách biệt bối cảnh, khóa mở đầu & gọi tên khi quay lại:** Mỗi bối cảnh trong `location_bible` dùng landmark/chất liệu tách bạch (không lặp đặc trưng như hàng rào xanh ở 2 bối cảnh chung 1 cảnh); đặt `location_name` đúng `00:00` và `location_names` đúng thứ tự ghé thăm lần đầu; neo `blocking` tại `00:00`; khi quay lại bối cảnh cũ ghi rõ tên chuẩn bối cảnh ngay ở beat quay lại.
>   2. **1 đạo cụ chủ đạo, rõ nguồn gốc & xóa sạch sau buông/nuốt:** Mọi đạo cụ mới phải có nguồn gốc hợp lý (mang từ cảnh trước, nhặt từ landmark có trong ảnh bối cảnh hoặc vật tự nhiên ven đường — **cấm đẻ sẵn ngoài đất không lý do**); sau khi ném/buông/nuốt phải ghi rõ tay/mỏ/lông trống sạch để không dính sang beat sau; cấm đẻ thêm đạo cụ trùng (`second bicycle`) hay bắt thú 4 chân nhấc bổng xe đạp chạy 2 chân.
>   3. **Cơ học bẫy, ná, cầu & cửa đúng vật lý (tối đa 2–3 bước/beat):** Không nhồi 5+ bước lắp ráp trong 5–7s. Ná phóng người bắt buộc dùng **2 trụ gỗ/thân cây vững cắm cố định cách ~1 m** căng dây ngang — **cả 2 trụ giữ nguyên vị trí cắm đất khi phóng** (cấm ná 1 cọc chạc nhỏ tự bay); cầu ván phải tựa chắc lên **cả 2 bờ đối diện**; cửa mở ghi rõ hướng đẩy vào/kéo ra.
>   4. **Khoảng cách kẻ đuổi & tách dứt điểm beat vượt chướng ngại (chạm đất xong mới trêu):** Khi gài bẫy hoặc vượt vực, giữ kẻ đuổi khuất ngoài khung hoặc ở xa (`>6 m behind, out of reach`). Chốt **tiếp đất đứng vững trên bờ mới** xong hết beat đó, rồi sang beat sau mới quay đầu vẫy/trêu chọc (chống đảo thứ tự).
>   5. **Khóa trục camera dọc hành lang rẽ nước/hẻm/cửa mở:** Khi rẽ nước/sương/đám đông hay chạy qua cầu ván/hành lang hẹp, khóa camera nhìn dọc theo hướng hành lang mở (chếch sau vai nhìn thẳng tới mục tiêu hoặc ngang đồng trục) và đặt nhân vật chạy **bên trong** hành lang mở.
>   6. **Khớp cỡ cảnh với quãng di chuyển & khóa góc payoff:** Giữ Wide / Medium-Wide cho chạy bứt tốc, nhảy xa, va chạm hoặc mối đe dọa phía sau (`wide two-shot`); chỉ cắt vào góc trước / chếch 3/4 Medium Close-Up trong `0.5–2.5s` lúc payoff mặt rồi kéo/cắt toàn cảnh ngay trước khi di chuyển lớn.
>   7. **Tỷ lệ kích thước, trọng lượng, mất xe đi bộ & phân vùng đám đông:** Giữ đúng tỷ lệ to–nhỏ và độ trĩu cánh khi thú nặng đáp lên vật cưỡi; sau khi ngã/rời xe phải ghi rõ các beat sau là **chạy bộ / 4 chân (hoàn toàn không còn xe)**; tránh xếp chồng `>= 3` nhân vật trên không; phân rõ vùng `LEFT/CENTER/RIGHT/BACKGROUND` và giữ tham chiếu gọn (`<= 7–8` ảnh/cảnh).
>   8. **Vật chứa / túi / tường kín không xuyên thấu & màn che biến hình (`A -> B`):** Nhân vật trong túi mỏ/thùng/xe/sau tường kín ẩn 100% (chỉ gợi bằng độ trĩu), chỉ ló mặt hoặc thoát qua **khe mở tường minh** (mỏ hé mở, cửa/rèm mở) chứ không xuyên vách. Mọi biến hình đổi màu/hình thái (`Tundra -> Crag`, bật giáp) bọc qua **1 màn khói/chớp sáng đục** tại mốc giây xác định (trước 100% A, sau 100% B).
>   9. **Đúng thứ tự nhân quả, 3 điểm đạn đạo & chiều vào khung:** Mọi beat viết theo đúng thứ tự (*Setup → Kích hoạt → Buông/Va chạm → Phản ứng → Kết quả*); vật ném/bắn đủ 3 điểm (buông tay có ngắm → quỹ đạo bay → điểm rơi/trúng); giữ chiều vào khung trái→phải từ beat trước và đặt mọi `VFX:`/`SFX:` đúng beat tương ứng.
>   10. **Chuyển bối cảnh hợp lý, vùng đệm hệ sinh thái & quay lại có động cơ (`A -> B -> A`):** Giữ bối cảnh chạy bộ cùng vùng khí hậu/địa lý (trừ khi qua cổng/hầm/đèo); khi chuyển giữa 2 môi trường đối lập (hồ băng <-> đồng nắng, mặt biển <-> đồng khô), **không cắt khi nhân vật đứng giữa mặt băng/mặt nước**, mà phải vượt ranh giới bờ/rặng cây/bụi lá/gờ đồi trước cú `whip-pan` / `hard cut` và xóa sạch tuyết/nước ở nền mới. Được phép quay lại A khi hợp lý với cú chuyển + gọi tên chuẩn A; cấm nhảy nền giữa chừng và cấm tự bịa kiến trúc trung gian (cầu thang đá, hành lang, cầu vòm cây) ngoài ảnh.
>   11. **Đúng quan hệ rượt đuổi & khóa miệng nhân vật im lặng:** Không để con mồi tự nhiên cưỡi lên lưng kẻ đuổi (trừ tình huống nguy hiểm ngắn hạn rồi tách ngay); người nghe và nhân vật trong cảnh `visual_led` phải khép miệng (không mấp máy nhép lời).
>   12. **Ghi rõ mốc tắt hiệu ứng tạm thời trên cơ thể:** Mọi vết sưng, đỏ mặt/mông, ngọn lửa, bùn bẩn, sao hoa mắt tạm thời phải khu trú đúng vùng nhỏ (vd *"small localized rosy spot on the lower rump while head, back, and legs remain brown fur"*, không viết *"across fur"*) và ghi rõ mốc giây xẹp/hết hẳn để video 30s–60s không bị dính vết bẩn/cục đỏ suốt cả clip.
>   13. **Câu khẳng định, ngân sách gọn sắc nét, góc ngang kéo ná & 1 khối mang vác:** Viết `video_prompt` bằng ngôn ngữ **khẳng định trực diện điều cần thấy** — **cấm nhồi ngoặc đơn phủ định** (`zero hedges`, `no tunnel`, `never cutting back inside`) vì model diffusion sẽ đọc danh từ trong ngoặc và tự vẽ vật thừa đó ra. Giữ `video_prompt` gọn sắc nét (cảnh 60s khoảng `400–620` từ / `~2.800–4.500` ký tự để tránh loãng chú ý). Quay góc ngang **lateral side-profile (trái→phải)** cho cảnh kéo ná/cung tên theo phương ngang; khi nhân vật A vác/cõng B luôn viết gộp thành **1 khối thống nhất** (không tách câu hành động rời cho B làm model nhân bản ra thêm 1 nhân vật dưới sàn).

### Đạo Diễn Hình – Tiếng Phổ Quát (Áp Dụng Mọi Thể Loại Phim)

Tuyệt đối tránh biến mọi lượt thoại thành chuỗi cảnh quay trực diện mặt người nói (talking-head) lặp đi lặp lại. Áp dụng linh hoạt **5 nguyên tắc đạo diễn hình – tiếng phổ quát** sau cho mọi thể loại phim:

1. **Tách hình khỏi người nói (Audio–Visual Counterpoint / Off-Screen Coverage):**
   - Không khóa toàn bộ lượt thoại vào góc quay trực diện mặt người nói. Khi một nhân vật đang nói (đối chất, phát biểu, ra lệnh, thuyết phục, kể chuyện), chủ động cắt hoặc lia máy sang **người nghe, những người xung quanh, hoặc toàn cảnh không gian** để ghi lại phản ứng thật trong lúc lời thoại vẫn tiếp tục ngoài khung. *(Với hài không lời, dùng tiếng động hoặc tác nhân vật lý ngoài khung để cắt sang phản ứng tương ứng.)*
   - **Khớp kỹ thuật StoryAI:** Trong `video_prompt`, ghi rõ `<Speaker> speaks off-screen`, `<Speaker> calls out from the distant background`, hoặc `close-up on <Listener>` while `<Speaker> speaks off-screen` để bộ nhận diện `isOffCameraOrDistantSpeakerCue` tự tắt lip-sync trên người nghe (giữ miệng khép tự nhiên, không nhép nhầm).
2. **Cận đặc tả tâm lý & Rack Focus tiền – hậu cảnh gánh thoại (Detail Inserts & Depth Shift):**
   - Thay vì cắt qua lại mặt A – mặt B liên tục, dùng **cận đặc tả bộ phận cơ thể hoặc đạo cụ** (đôi mắt, bàn tay, vật chứng, thiết bị) và **chuyển nét tiền cảnh → hậu cảnh (Rack Focus)** trong lúc thoại vẫn vang lên ngoài khung — vừa tăng chiều sâu điện ảnh, vừa giảm lỗi lệch khẩu hình ở cự ly xa.
3. **Tương phản cỡ cảnh & Góc máy quyền lực/cô lập (Scale & Power Framing):**
   - Luân phiên giữa **góc cao/toàn cảnh rộng** (đặt chủ thể nhỏ bé trong không gian lớn hoặc dưới ánh nhìn áp đảo), **góc thấp/ngược sáng** (tôn uy thế hoặc cảm giác đe dọa), và **cận chặt** (khóa cảm xúc). Tránh giữ mãi một cỡ cảnh trung bình (medium shot) đều đều suốt tập.
4. **Dồn nén bằng góc lưng / không gian tĩnh → Cắt gắt sang phản ứng không lời (Tension Hold → Non-Verbal Cut):**
   - Khi đẩy cao trào áp lực (bị chất vấn, bị buộc tội, sắp ra quyết định, hoặc đón cú sốc), giữ **một cú đẩy/xoay chậm sau lưng hoặc góc nghiêng nhân vật đang im lặng** trong khi giọng nói/tiếng động ngoài khung dồn tới, rồi **cắt gắt (hard cut)** sang cận biểu cảm không lời (nghiến răng, ánh mắt đổi sắc, khựng tay, hít sâu) để chốt beat hoặc làm cliffhanger cuối tập.
5. **Không gian âm thanh nhiều lớp & Foley dẫn nhịp cắt (Layered Diegetic Sound):**
   - Luôn khai báo `SFX:` đúng chất âm học của bối cảnh (độ vang phòng lớn/hành lang, tiếng xì xào hoặc sinh hoạt nền bên dưới giọng thoại chính) và tiếng foley vật lý sắc nét (đặt ly, đóng cửa, bước chân, va chạm đồ vật) làm điểm neo chuyển cảnh.

#### Gợi Ý Áp Dụng Theo Thể Loại

| Thể loại | Đánh võng hình – tiếng (Off-screen) | Cận đặc tả / Rack Focus gánh thoại | Dồn nén → Chốt không lời |
|---|---|---|---|
| **Drama / Gia đình / Công sở / Tình cảm** | Thoại chất vấn ở bàn ăn, phòng họp, tiệc cưới → cắt sang người thân/đồng nghiệp liếc nhau, cúi mặt, sững người | Bàn tay siết ly nước/đũa/tờ hợp đồng; Rack Focus từ điện thoại/vật chứng tiền cảnh ra ánh mắt phía sau | Quay chậm sau lưng nhân vật đang im lặng nghe lời buộc tội → cắt gắt sang cận mắt đỏ hoe hoặc nắm tay siết chặt |
| **Hài có thoại (`comedy_spoken`)** | Một người thao thao bất tuyệt ngoài khung → giữ máy ở gương mặt chết lặng (deadpan) hoặc mắt đảo ngang của người xung quanh | Cận tay gõ nhịp sốt ruột, cận đồ vật sắp hỏng/đổ trong lúc chủ nhân vẫn huyên thuyên ngoài khung | Góc toàn rộng thấy cả phòng im phăng phắc → cắt gắt vào biểu cảm ngơ ngác/nhíu mày 0.5s |
| **Trinh thám / Kinh dị / Giật gân** | Giọng nói vọng từ phòng bên, điện thoại, loa hoặc sau cánh cửa trong khi camera bám chặt người nghe | Cận tay run đặt lên tay nắm cửa, mắt nhìn qua khe hở; Rack Focus từ bóng mờ phía sau ra vật chứng tiền cảnh | Đẩy chậm sau lưng nhân vật đứng bất động giữa hành lang tối → cắt gắt sang cận đồng tử giãn ra |
| **Hành động / Sci-Fi** | Giọng chỉ huy/đối thủ vang qua bộ đàm, loa khoang tàu hoặc ngoài khung → cắt sang đồng đội nhìn nhau, kiểm tra trang bị | Cận tay kéo chốt/đặt lên cần gạt/vũ khí; Rack Focus từ màn hình hình học tiền cảnh ra không gian rộng phía sau | Góc cao nhìn xuống đấu trường/khoang tàu trước giờ nổ súng → cắt gắt sang cận ánh mắt lạnh hoặc bàn tay siết vũ khí |
| **Cổ trang / Tiên hiệp / Giả tưởng** | Tuyên cáo/chất vấn giữa đại điện → cắt sang quan viên, đám đông xì xào, tướng lĩnh nhíu mày | Cận mắt sau mành, bàn tay đặt lên tay vịn/xiềng xích; Rack Focus từ đạo cụ tiền cảnh ra bóng người nhỏ giữa sảnh | Góc lưng nhân vật đứng trước luồng sáng lớn dưới nhiều giọng buộc tội ngoài khung → cắt gắt sang cận nghiêng nhe răng/đổi ánh mắt |
| **Hài không lời (`comedy_silent`)** | Không thoại, dùng **tiếng động/hành động ngoài khung** → cắt sang phản ứng giật mình/nhìn nhau của nhân vật xung quanh | Cận bàn chân trượt, sợi dây căng sắp đứt, đạo cụ rung trước cú va chạm | Dừng 0.3s sau lưng nhân vật sắp dính bẫy → cắt sang cú phản ứng hài hước trực diện |

---

## 5. Quy Chuẩn Lời Thoại & Giới Hạn Khoảng Lặng (Dialogue & Pacing)

- **Phân tách giọng đa nhân vật (`gender + distinct vocal timbre`):** Trong `characters[].description`, mọi nhân vật có thoại (đặc biệt các cặp cùng giới tính trong drama gia đình, hành động, hài thoại, sci-fi hay tu tiên) bắt buộc khai báo ở mệnh đề đầu theo mẫu tiếng Anh rõ giới tính + sắc thái/cao độ giọng (vd *`Female, sharp authoritative elderly alto voice.`* vs *`Female, calm clear youthful voice.`*; *`Male, earnest youthful tenor voice.`* vs *`Male, deep gruff baritone voice.`*) để pipeline tự trích xuất vào `AUTHORITATIVE DIALOGUE CUES` của model video (không chọn TTS voice ID).
- **`dialogue_led` (Cảnh thoại dẫn dắt):**
  - Bắt buộc phải có `dialogue_segments` với timecode tương đối trong cảnh (`0.0` đến `15.0s`).
  - **Giới hạn khoảng lặng bắt buộc:**
    * Từng khoảng nghỉ liên tục (khoảng trống giữa các câu thoại hoặc đầu/đuôi cảnh) tối đa **$\le 4.0$ giây**.
    * Tổng thời gian im lặng tối đa **$\le 5.0$ giây** trong cảnh 10 giây và **$\le 6.5$ giây** trong cảnh 15 giây. Giới hạn này cố ý để rộng: không kéo giãn cue để thoả giới hạn mà hãy thêm nhịp phản ứng, chọn cảnh ngắn hơn hoặc dùng `visual_led`.
    * Giữa 2 cảnh `dialogue_led` liền nhau: Khoảng lặng đuôi cảnh trước + khoảng lặng đầu cảnh sau phải **$\le 3.0$ giây**.
  - **Quy định thời lượng thoại ở đầu/cuối cảnh (cảnh dài từ 5 đến 15 giây, tính theo từng giây):**

    | Cảnh | Cue đầu bắt đầu | Cue cuối kết thúc trước hết cảnh | Vùng nói hữu dụng | Lượng thoại gợi ý | Số cue |
    |---|---|---|---|---|---|
    | 5s | ≥ 0.2s | ≥ 0.5s | ~4.0s | tối đa ~13 từ | 1 (tối đa 2 câu rất ngắn) |
    | 10s | ≥ 0.2s | ≥ 0.5s | ~8.9s | ~12–30 từ | 2–4 |
    | 15s | ≥ 0.2s | ≥ 0.5s | ~13.8s | ~20–44 từ | 3–5 |

    * **Ưu tiên câu tự nhiên trước, rồi nới khung cue cho vừa miệng nói:** Viết lời thoại tự nhiên, trọn ý trước; nếu câu tự nhiên dài hơn dự kiến thì **tăng/nới thời lượng khung cue** (`start_sec`–`end_sec`, hoặc chọn cảnh 10s/15s / tách lượt nói) để tốc độ đọc nằm ở mức <= ngưỡng tối đa của ngôn ngữ (**<= 3.8 chữ/s** với tiếng Việt — tự nhiên ~3.0–3.5 chữ/s; **<= 3.5 từ/s** với tiếng Anh; **<= 4.5** với Trung/Nhật/Hàn). Khung cue = thời gian đọc tự nhiên của câu + 0.2–0.4s. Vẫn **không kéo cue ngắn cho đầy cảnh**: khung kéo dài quá thưa khiến model video đọc chậm, lặp từ hoặc lặp cả câu.
    * Cue đầu bắt đầu từ **≥ 0.2s** (không đặt ở `0.0s`); muốn muộn hơn cho tự nhiên thì tuỳ diễn xuất. Chừa 0.3–0.8s giữa hai lượt nói (không dưới 0.2s).
    * Câu cuối cảnh ngắn gọn (≤ ~12 từ) và không chạm mép cảnh; phần còn lại dành cho phản ứng hoặc khoảng lặng có chủ đích.
    * Thoại thưa → chọn cảnh ngắn hơn (5s thay vì 10s) hoặc đánh dấu `visual_led`; không thêm từ hay kéo cue cho đủ.
    * Nếu thoại quá thưa để đạt giới hạn tổng nghỉ mà không phải kéo cue, hệ thống **chỉ khuyên** (không báo lỗi): hãy chọn cảnh ngắn hơn hoặc dùng `visual_led`, đừng kéo cue cho đủ.
    * Hệ thống chỉ cảnh báo (không chặn) khi: cue đầu trước 0.2s, cue cuối sát mép cảnh, khung cue dưới ~2 từ/giây, câu cuối dài, hai cue cách nhau dưới 0.2s. Trên giao diện timeline StoryAI, nếu một cue vượt (`>`) ngưỡng tốc độ đọc tối đa của ngôn ngữ (khi AI viết xong hoặc người dùng chỉnh sửa), **khung báo vàng** sẽ tự động hiện để bạn nới cue hoặc chỉnh nhẹ câu.
  - Không áp số từ mỗi giây làm mục tiêu cứng để cắt cụt ý thoại; luôn viết lời thoại trọn ý theo giọng nhân vật, ý đồ, cảm xúc và cách diễn, rồi nới cue theo nhịp nói tự nhiên.
- **`visual_led` (Cảnh hành động / khám phá manh mối / im lặng có chủ đích):**
  - Dành cho cảnh tìm kiếm tài liệu, sốc tâm lý, quan sát, ngã quỵ hoặc nấu ăn.
  - Được **miễn trừ toàn bộ giới hạn khoảng lặng** và giúp bẻ gãy chuỗi ràng buộc boundary giữa các cảnh thoại.
  - Đặt `speaker_character: "NONE"`, `dialogue_or_voiceover: ""`, và `dialogue_segments: []`.

### Quy tắc hành động vật lý (áp dụng MỌI thể loại: action, drama, tình cảm, kinh dị, hài...)

Khi có va chạm/lực (đánh, đá, tát, đẩy, ném, ngã, tông), KHÔNG tả tên chiêu hay viết chung chung. Mỗi đòn phải nêu: **ai dùng bộ phận/vật nào → trúng chỗ nào → phản ứng cơ thể → kết quả có quỹ đạo + số mét → điểm dừng**; quỹ đạo và khoảng cách phải đúng logic vật lý (bay theo hướng lực, tỷ lệ với lực/khối lượng/điểm trúng/bề mặt; quét chân thì ngã tại chỗ, không văng xa), kèm mốc thời gian và SFX/VFX đồng bộ. Lực nhẹ 0.5–1.5 m, mạnh 2–4 m, tối đa ~5 m (trừ xe/nổ/sức mạnh đã thiết lập). **Luôn NO slow motion** (tốc độ thực 1x, không speed ramp/bullet time/đóng băng khung hình; camera push-in chậm vẫn được).

- Action: `00:01.2 — Minh vung gậy hai tay từ phải sang trái, đầu gậy trúng hông trái gã áo đen; gã gập người, hai chân rời đất, văng ngang sang phải theo cung thấp ~3 m (cùng hướng cú vung), đập lưng vào chồng thùng gỗ, thùng vỡ, gã nằm sấp. SFX bốp khô 00:01.2, gỗ vỡ 00:01.4. Tốc độ thực 1x, NO slow motion.`
- Drama: `00:03.0 — Lan tát bằng lòng bàn tay phải vào má trái Hùng; đầu Hùng xoay sang phải ~45°, người lùi nửa bước (~0.3 m), tay đưa lên ôm má. SFX chát tại 00:03.0. NO slow motion.`

### Bảng Kỷ Luật Nhịp & VFX Theo 6 Thể Loại Trọng Tâm

| Thể loại | Nhịp & Setup (`1x real-time`) | Máy quay & Khung hình | VFX / Từ vựng & Lỗi cần tránh |
|---|---|---|---|
| **Funny không lời (`comedy_silent`)** | Chuyển động sinh động ngay `0.0s` nhưng luôn chừa **`2.0–2.5s` đầu setup/lấy đà** trước cú va chạm/VFX lớn đầu tiên; pause hài chỉ `0.2–0.4s`, cấm slow-motion | Whip-pan, Push-Pull (`#20`, `#22`), mở rộng khung khi tung đòn văng (`wide two-shot`) | VFX giải phẫu tự nhiên (cấm *cherry-red sphere / balloon*), giữ 1 đạo cụ chủ đạo, SFX foley chuẩn phần mười giây |
| **Comedy có thoại (`comedy_spoken`)** | Setup tình huống đời thực → câu thoại punchline gọn sắc (không băm nhỏ câu thoại) → reaction deadpan/double-take `0.3–0.6s` | Medium two-shot / OTS trục `180°` + Quick Push-In reaction (`#04`, `#12`, `#22`) | **CẤM `squash-and-stretch` hoạt hình trên người thật**; giữ miệng người nghe khép kín khi chưa tới cue |
| **Hành động (`action`)** | Nếu có thoại: dồn thế nén lực lúc nói → bứt tốc `1x` đúng mốc ra đòn; **tối đa 1–2 đòn rõ mỗi nhịp 5s** để tránh xoắn tay chân | Medium-Wide / Low-angle Tracking thấy trọn thân hai bên (`#19`, `#20`, `#21`), **khóa chặt tay cầm vũ khí (trái/phải)** | Cấm từ hoạt hình (*boing, squash-and-stretch*); VFX bụi/tia lửa/giọt nước tan nhanh; dùng tên vũ khí sạch |
| **Drama (`drama` / `romance`)** | Nhịp tâm lý lắng đọng, khoảng nghỉ thở có chủ đích; **micro-acting cụ thể** (siết ly/tay áo, khựng tay `0.5s`, cụp mắt rồi ngước nhìn, lùi nửa bước) | Slow Push-In / OTS Rack Focus (`#04`, `#11`, `#12`, `#18`) khóa trục `180°`; cho phép chuyển mượt tối đa 2 phòng liền kề ở cảnh `15s+` | **`vfx: none`**; **CẤM cười xã giao hay vung tay thừa khi thoại căng thẳng**; người nghe khép miệng khi đối phương nói |
| **Khoa học viễn tưởng (`science-fiction`)** | Nhịp quan sát/vận hành công nghệ có kiểm soát (không ép chạy tốc độ cao từ `0.0s` nếu là cảnh khám phá/hologram) | Scale rộng + Push-In / Arc quanh khoang tàu, giao diện (`#01`, `#02`, `#04`, `#06`) | **Màn hình HUD/hologram CHỈ hiển thị hình học & biểu tượng trừu tượng — CẤM chữ/số đọc được để tránh chữ rác**; VFX có mốc bật-tắt rõ |
| **Tu tiên / Tiên hiệp (`cultivation`)** | Phong thái tu sĩ trang nghiêm theo chuỗi *Tụ linh/Kết ấn → Khai trận/Phi kiếm → Va chạm linh lực → Dư chấn áo bào/tóc bay gió* | Low-angle / Slow Arc tạo uy thế → Whip/Tracking theo luồng kiếm khí (`#01`, `#04`, `#09`, `#20`) | Dùng từ sạch (`jade-hilted spirit blade`, `spirit talisman`, `golden lotus barrier`, `qi shockwave`); **VFX trận pháp chỉ dùng hoa văn hình học (CẤM chữ Hán/rune text, CẤM lóe trắng che mặt)** |

---

## 6. Mẫu Cảnh JSON Hoàn Chỉnh Thực Chiến

```json
{
  "id": "S001",
  "start_sec": 0,
  "end_sec": 15,
  "duration_sec": 15,
  "act": "Act I - The Incident",
  "purpose": "Establish the opening dramatic hook with the phone notification interrupting the family dinner.",
  "beat_summary": "Hương đang múc canh chua cho mẹ chồng thì màn hình điện thoại trên bàn sáng lên thông báo trừ tiền 200 triệu, khiến chiếc muôi canh khựng lại trên không.",
  "dialogue_mode": "visual_led",
  "dialogue_or_voiceover": "",
  "dialogue_segments": [],
  "characters": ["Bà Loan", "Hương", "Bình"],
  "location_name": "Phòng Bếp & Bàn Ăn Gia Đình",
  "location_names": ["Phòng Bếp & Bàn Ăn Gia Đình"],
  "speaker_character": "NONE",
  "media_type": "video",
  "image_keyword": "vietnamese family dinner kitchen phone alert",
  "video_keyword": "slow push in rack focus soup ladle phone notification",
  "image_prompt": "Interior of authentic Vietnamese townhouse dining kitchen, night. Medium shot framing the dark wooden dining table. Huong is paused mid-motion holding a porcelain soup ladle over a steaming bowl of sour soup, her eyes wide in shock as she looks down. Across the table, Ba Loan avoids her gaze, eyes lowered in defensive silence. Binh sits frozen, chopsticks lowered. On the tabletop, a smartphone screen illuminates with an urgent banking alert banner.\n\nREFERENCE LOCK: Bind visual identity, face, age, hair, and costume strictly to attached character reference images for @Huong, @BaLoan, and @Binh. Do not alter facial structure or wardrobe. Warm overhead tungsten pendant light.",
  "video_prompt": "PRIMARY CAMERA COMBO: 04 Slow Push-In + Rack Focus.\nCHARACTER LOCK: Preserve canonical identity, facial features, age, and assigned wardrobe for @Huong, @BaLoan, and @Binh. No de-aging or wardrobe drift.\n180-DEGREE AXIS & SCREEN GEOGRAPHY: Camera positioned on the eastern side of the dining table (stage right). Huong is seated screen-left facing screen-right; Binh is seated screen-right facing screen-left; Ba Loan sits at the table head in the upper-right background facing down. Eyelines strictly adhere to this conversation axis.\n15-SECOND TIMED CAMERA PLAN:\n- 00:00-00:05 (Start Framing: Medium Two-Shot): Camera begins at eye level. At 00:02, the smartphone screen on the table lights up and buzzes with a high-contrast banking notification. Huong's hand freezes holding the soup ladle over the steaming bowl.\n- 00:05-00:10 (Movement: Slow Push-In & Focus Shift): Camera pushes in smoothly toward Huong while racking focus from her startled eyes down to the glowing smartphone screen on the table. A single droplet of soup drips from the ladle back into the bowl. Across the table, Ba Loan avoids Huong's eyeline.\n- 00:10-00:15 (End Framing: Tight Insert): Camera settles into an intimate, sharp close-up on the glowing notification reading '-200,000,000 VND' alongside Huong's rigid fingers, holding tension through 00:15.\nSFX: Soft ceramic clink, dull phone vibration hum, quiet simmering broth.",
  "continuity_in": "Bữa cơm tối thường nhật bắt đầu với mâm cơm gia đình ấm cúng và bát canh chua bốc khói.",
  "continuity_out": "Hương sững sờ buông chiếc muôi canh, ánh mắt hướng trừng trừng vào màn hình điện thoại hiển thị số dư trừ.",
  "source_basis": "Tập 1 Opening Hook: Tiếng thìa sứ rơi leng keng xuống mâm cơm khi màn hình điện thoại của Hương sáng lên tin nhắn ngân hàng trừ sạch 200 triệu quỹ gia đình.",
  "risk_flags": [],
  "voiceover_target_sec": 0
}
```
