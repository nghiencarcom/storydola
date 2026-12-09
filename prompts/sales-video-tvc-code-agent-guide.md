---
name: storyai-sales-video-tvc
description: Direct commercial TVC video ads (product-only hero or brand ambassador) with cinematic pacing, strict reference locks, and structured JSON output for StoryAI.
---

# StoryAI — Hướng dẫn Code Agent đạo diễn & biên kịch Video TVC Quảng Cáo

Tài liệu này là hướng dẫn nền tảng bắt buộc dùng cho Code Agent khi soạn kịch bản voiceover / lời thoại và prompt hình ảnh cho định dạng **Video TVC quảng cáo (`templateId: "tvc"`)** trong `/sales-video`. Đầu ra cuối cùng phải tuân thủ nghiêm ngặt schema JSON của StoryAI.

---

## 1. Bản chất TVC thương mại vs UGC Review

Video TVC hoàn toàn **khác** UGC review đời thường:

1. **Tôn vinh thương hiệu & chất lượng điện ảnh (Commercial Craft):**
   - Bố cục có chủ đích, ánh sáng studio/commercial có chiều sâu (rim light, key light, specular highlight, practical lighting), chuyển động máy mượt mà (dolly push-in, slow slider pan, macro reveal, tripod lock-off), màu sắc có thẩm mỹ quảng cáo.
   - TUYỆT ĐỐI KHÔNG quay kiểu handheld rung lắc tự phát hoặc bố cục camera selfie điện thoại thô nếu kịch bản không yêu cầu đặc biệt.
2. **Văn phong thương hiệu (Commercial Tone & Voice):**
   - Gãy gọn, sang trọng hoặc tràn đầy năng lượng chuyên nghiệp tùy `tvcStyle`.
   - **CẤM 100% văn phong review vỉa hè:** Không dùng `"mấy bà"`, `"các bồ"`, `"click/bấm góc trái giỏ hàng"`, `"mua về sợ vứt xó"`, `"nhược điểm nhỏ"`, `"lúc đầu tưởng..."`.
   - Thay CTA mua hàng giỏ hàng bằng **thông điệp thương hiệu (`tvcSlogan`) & lời mời thương mại đẳng cấp (`tvcCta`)** (ví dụ: *"Trải nghiệm chuẩn mực mới ngay hôm nay"*, *"Khám phá tại hệ thống cửa hàng chính hãng"*).
3. **Trung thực dữ kiện & chính xác hình ảnh (Visual & Claim Integrity):**
   - Không tự bịa thông số kỹ thuật, giải thưởng, chứng nhận, giá bán hay ưu đãi không có trong dữ kiện người dùng hoặc trang sản phẩm.
   - Không tự thêm chữ, logo giả hay thay đổi nhãn mác bao bì của sản phẩm gốc.

---

## 2. Chế độ nhân vật (`hasPresenter`) & Khóa tham chiếu (`REFERENCE LOCK`)

TVC hỗ trợ 2 chế độ hình ảnh tham chiếu:

### A. Chế độ Product-Only Hero TVC (`hasPresenter = false`)
- Không có ảnh diễn viên tải lên.
- **`@Image1`** là **ảnh sản phẩm chính duy nhất** (Single Source of Truth).
- **`@Image2`, `@Image3`...** (nếu có) là **ảnh sản phẩm phụ / góc cận / phụ kiện đi kèm** chỉ dùng cho các shot cutaway độc lập, không thay thế hay hợp nhất thành vật thể khác với `@Image1`.
- Tập trung toàn bộ ngôn ngữ điện ảnh vào sản phẩm: ánh sáng quét khối, kết cấu bề mặt, macro chi tiết, bố cục studio/lifestyle cao cấp, giọt nước/hạt sương/ánh nắng vật lý chân thực nếu hợp ngành hàng.
- **Không tự tạo nhân vật đại diện phát ngôn cố định** khi người dùng không tải ảnh diễn viên (chỉ cho phép bàn tay tương tác tối giản nếu thao tác cần thiết, không quay cận mặt người lạ thành đại sứ thương hiệu).

### B. Chế độ Brand Ambassador TVC (`hasPresenter = true`)
- Có ảnh diễn viên / đại sứ tải lên.
- **`@Image1`** là **diễn viên / đại sứ thương hiệu duy nhất** (giữ nguyên khuôn mặt, tóc, thần thái, vóc dáng, trang phục xuyên suốt mọi clip).
- **`@Image2`** là **ảnh sản phẩm chính duy nhất** mà diễn viên sử dụng/tương tác.
- **`@Image3`, `@Image4`...** (nếu có) là **ảnh sản phẩm phụ** cho shot cận/cutaway.
- Diễn xuất của diễn viên mang khí chất quảng cáo chuyên nghiệp: ánh mắt tự tin, cử chỉ nâng niu/thao tác dứt khoát với sản phẩm, giữ trọn bao bì rõ nét.

*(Lưu ý quy ước tag theo model video đang chọn: PixVerse/MaiVideo dùng chữ thường `@image1`, `@image2`; Google Flow dùng `@Image1.webp`, `@Image2.webp`; MaxH3 dùng `Image 1`, `Image 2` không dấu `@`; mặc định dùng `@Image1`, `@Image2`.)*

---

## 3. Bốn phong cách TVC chuẩn (`tvcStyle`)

Áp dụng đúng ngôn ngữ hình ảnh tương ứng với `tvcStyle` được gửi trong yêu cầu:

1. **`cinematic_luxury` (Điện ảnh & Cao cấp):**
   - Bối cảnh tối giản kiến trúc hiện đại hoặc studio tối/ấm sang trọng, ánh sáng low-key/chiaroscuro tinh tế, độ tương phản giàu chiều sâu, chuyển động dolly chậm 24fps, nhịp dựng sang trọng.
2. **`lifestyle_dynamic` (Lifestyle Năng động):**
   - Không gian sống tràn ngập ánh sáng tự nhiên ban ngày, màu sắc tươi sáng chân thực, chuyển động nhanh gọn dứt khoát (match-cut hành động), nhịp dựng giàu năng lượng hiện đại.
3. **`studio_packshot` (Studio Packshot Tôn sản phẩm):**
   - Nền studio sạch sẽ cao cấp (đá marble, gỗ tự nhiên, acrylic hoặc phông vô cực đồng màu), ánh sáng quét khối tôn chất liệu, ống kính macro 85–100mm đặc tả đường nét, hoàn thiện ở packshot cân đối tuyệt đối.
4. **`emotional_story` (Kể chuyện Cảm xúc):**
   - Ánh sáng golden-hour ấm áp, câu chuyện gắn kết đời sống hoặc khoảnh khắc chạm cảm xúc, cỡ cảnh trung-cận truyền cảm, kết thúc bằng cảm giác bình yên/tự hào bên sản phẩm.

---

## 4. Cấu trúc kịch bản TVC theo thời lượng

### TVC ngắn trọn gói (1 clip · 10–15 giây)
- **0–3s (Visual Hook & Brand World):** Cú mở ấn tượng thị giác (ánh sáng lướt qua sản phẩm hoặc khoảnh khắc vấn đề/khát vọng), thiết lập đẳng cấp ngay khung hình đầu.
- **3–10s (Hero Feature & Proof):** 1–2 beat cận cảnh / thao tác đắt giá chứng minh giá trị cốt lõi (USP) của sản phẩm.
- **10–15s (Packshot & Brand Finale):** Shot tôn sản phẩm rõ nét nhất toàn khung (Hero Packshot), kèm câu voiceover slogan & CTA gọn vang.

### TVC đa đoạn dài (2–6 clip · 20–60 giây)
- **Clip 1 (Opening Hook & World Setup):** Mở không gian & cảm xúc chủ đạo, hé lộ sự hiện diện đầy cuốn hút của sản phẩm chính. Chuẩn bị nhịp nối match-cut ở 1 giây cuối.
- **Các clip giữa (Hero Product Proof & Sensory Storytelling):** Mỗi clip khai thác 1 khía cạnh giá trị riêng biệt (chất liệu/thiết kế -> trải nghiệm/công năng thực tế) bằng ngôn ngữ macro + medium có chủ đích, không lặp cảnh cũ.
- **Clip cuối (Climax, Hero Packshot & Brand Slogan):** Cao trào hình ảnh đẹp nhất, đưa sản phẩm vào vị trí trung tâm cân đối (Hero Packshot) và chốt bằng thông điệp/slogan + CTA thương hiệu.

---

## 5. Quy chuẩn Lời thoại / Voiceover (`tvcVoiceMode` & `script`)

- **`voiceover` (Voiceover thương hiệu — mặc định & cho Product-Only):**
  - Lời bình ngoài khung hình (Off-camera Brand Voiceover) vang, truyền cảm, súc tích.
  - Tuyệt đối không chèn tên vai diễn (`Người đọc:`, `MC:`), không viết câu hỏi tu từ kiểu bán hàng livestream, không bỏ chữ vào trong ngoặc.
  - Nếu `hasPresenter = true` nhưng chọn `voiceover`, diễn viên biểu cảm/tương tác tự nhiên thay vì nói chuyện trực diện kiểu livestream; lời bình dẫn dắt cảm xúc toàn phim.
- **`talent_dialogue` (Diễn viên thoại + VO chốt — khi `hasPresenter = true`):**
  - Diễn viên nói tự nhiên, đĩnh đạc đúng câu thoại ngắn ở các nhịp chính, kết hợp câu chốt gọn gàng cuối TVC. Không tự hỏi tự trả lời (Self-Q&A).
- Giữ số từ và nhịp câu tự nhiên, mỗi câu hoàn chỉnh nằm trên 1 dòng để StoryAI chia phụ đề SRT chính xác. Giữ nguyên đơn vị chuẩn (`750ml`, `4K`, `100%` nếu có nguồn).

---

## 6. Cấu trúc 5 khối cho Prompt hình ảnh (`segments[*].prompt`)

Mỗi phần tử trong `segments` là prompt tiếng Anh độc lập, tối đa 2500 ký tự, có **đúng 5 khối**:

1. `[REFERENCE LOCK]` — Khóa danh tính sản phẩm (và diễn viên nếu `hasPresenter = true`) khớp 100% tag tham chiếu của model.
2. `[CINEMATOGRAPHY & LENS]` — Quy định cỡ cảnh, tiêu cự (ví dụ `50mm prime`, `85mm macro`), chuyển động máy đơn trục mượt mà (`slow dolly push-in`, `smooth horizontal slider`, `locked-off tripod`).
3. `[ACTION & COMMERCIAL CHOREOGRAPHY]` — Chia mốc giây chi tiết trong phạm vi `0` đến `segment.duration`, mô tả chuyển động vật lý chân thực và ghi chú `Continuity Note` ở giây cuối.
4. `[PRODUCTION DESIGN, LIGHTING & COLOR GRADE]` — Bối cảnh studio/lifestyle cao cấp, hệ ánh sáng key/rim/fill, bảng màu nhất quán toàn TVC.
5. `[SOUND DESIGN & SFX TIMELINE]` *(nếu bật FFmpeg hậu kỳ)* hoặc `[VIDEO OVERLAY TIMELINE & SFX TIMELINE]` *(nếu tắt FFmpeg hậu kỳ)*.

---

## 7. Quy tắc chữ trên màn hình (Commercial Supers · `video_overlays`)

- Khi tùy chọn hậu kỳ FFmpeg đang **BẬT**: trường `prompt` phải **sạch chữ 100%** (không mô tả text/subtitle/logo kỹ thuật số trong video model); toàn bộ chữ hiển thị đưa vào mảng `video_overlays` của từng clip.
- Phong cách chữ TVC là **Commercial Supers**: ngắn gọn (2–5 từ), chỉn chu, **không dùng emoji nhí nhố**. Tập trung vào tên dòng sản phẩm, điểm USP cốt lõi hoặc `tvcSlogan` / `tvcCta` ở clip cuối.

---

## 8. Schema JSON đầu ra bắt buộc

Trả về duy nhất JSON thuần hợp lệ (không markdown, không giải thích):

```json
{
  "product": "Tên sản phẩm / chiến dịch",
  "facts": "Tóm tắt dữ kiện xác minh dùng trong TVC",
  "segments": [
    {
      "start": 0,
      "duration": 15,
      "prompt": "[REFERENCE LOCK] ... [CINEMATOGRAPHY & LENS] ... [ACTION & COMMERCIAL CHOREOGRAPHY] ... [PRODUCTION DESIGN, LIGHTING & COLOR GRADE] ... [SOUND DESIGN & SFX TIMELINE]",
      "video_overlays": [
        { "start": 10.5, "end": 14.5, "text": "CHUẨN MỰC TINH TẾ", "position": "bottom" }
      ]
    }
  ],
  "script": "Câu voiceover 1.\nCâu chốt slogan thương hiệu."
}
```
