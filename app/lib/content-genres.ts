export const DEFAULT_CONTENT_GENRE = "adventure";

export const CONTENT_GENRES = [
  { value: "action", label: "Hành động", prompt: "Action-driven storytelling with immediate stakes, purposeful set pieces, escalating obstacles, readable physical choreography, and consequences that move the story forward." },
  { value: "adventure", label: "Phiêu lưu / thám hiểm", prompt: "Adventure storytelling centered on exploration, discovery, unfamiliar places, escalating challenges, and meaningful progress toward a clear goal." },
  { value: "science-fiction", label: "Khoa học viễn tưởng", prompt: "Science-fiction storytelling grounded in a coherent speculative premise, consequential technology or scientific ideas, and human choices shaped by that world." },
  { value: "horror", label: "Kinh dị", prompt: "Horror storytelling built through dread, uncertainty, suspense, controlled reveals, atmosphere, and character reactions; avoid graphic detail." },
  { value: "fantasy", label: "Giả tưởng", prompt: "Fantasy storytelling with coherent world rules, wonder, meaningful stakes, and supernatural elements that affect character choices and consequences." },
  { value: "cultivation", label: "Tu tiên / Tiên hiệp", prompt: "Xianxia and cultivation storytelling grounded in coherent spiritual-energy (qi) realms, martial-immortal discipline, sect rivalries, breakthroughs, flying spirit blades, talismans, and mystical formations with visible cause-and-effect." },
  { value: "mystery-thriller", label: "Bí ẩn / giật gân", prompt: "Mystery-thriller storytelling with a central question, fair clues, mounting suspense, reversals supported by evidence, and a satisfying reveal." },
  { value: "drama", label: "Chính kịch", prompt: "Character-driven dramatic storytelling focused on relationships, difficult choices, emotional change, and believable consequences." },
  { value: "comedy", label: "Hài", prompt: "Comedy storytelling with clear comic situations, character-based humor, good setup and payoff, and a coherent story beneath the jokes." },
  { value: "romance", label: "Tình cảm", prompt: "Romance storytelling centered on an evolving relationship, emotional chemistry, meaningful obstacles, mutual choices, and a satisfying progression." },
  { value: "animal-adventure", label: "Phiêu lưu động vật", prompt: "Animal-adventure storytelling with an engaging animal cast, species-aware behavior, expressive personalities, discovery, and age-appropriate stakes." },
  { value: "documentary", label: "Tài liệu / Giải thích / Vlog", prompt: "Documentary, explainer, review, or slice-of-life storytelling built around clear real-world observation, structured visual evidence, authentic presenter or subject presence, and concise takeaways." },
] as const;

export type ContentGenre = (typeof CONTENT_GENRES)[number]["value"];

export const STORY_SETTING_OPTIONS = [
  { value: "unspecified", label: "Theo kịch bản / chưa cố định" },
  { value: "modern", label: "Hiện đại" },
  { value: "historical", label: "Lịch sử / cổ trang" },
  { value: "future", label: "Tương lai" },
  { value: "fantasy-world", label: "Thế giới giả tưởng" },
] as const;

export type StorySetting = (typeof STORY_SETTING_OPTIONS)[number]["value"];
export const DEFAULT_STORY_SETTING: StorySetting = "unspecified";

export function normalizeContentGenre(value: unknown): ContentGenre {
  return typeof value === "string" && CONTENT_GENRES.some((genre) => genre.value === value)
    ? value as ContentGenre
    : DEFAULT_CONTENT_GENRE;
}

export function normalizeSecondaryGenres(value: unknown, primaryGenre?: unknown): ContentGenre[] {
  if (!Array.isArray(value)) return [];
  const primary = normalizeContentGenre(primaryGenre);
  return [...new Set(value.filter((item): item is ContentGenre =>
    typeof item === "string" && CONTENT_GENRES.some((genre) => genre.value === item) && item !== primary
  ))].slice(0, 2);
}

export function normalizeStorySetting(value: unknown): StorySetting {
  return typeof value === "string" && STORY_SETTING_OPTIONS.some((setting) => setting.value === value)
    ? value as StorySetting
    : DEFAULT_STORY_SETTING;
}

export function contentGenreLabel(value?: unknown) {
  return CONTENT_GENRES.find((genre) => genre.value === value)?.label || CONTENT_GENRES.find((genre) => genre.value === DEFAULT_CONTENT_GENRE)!.label;
}

export function contentGenresLabel(primaryGenre?: unknown, secondaryGenres?: unknown) {
  const primary = normalizeContentGenre(primaryGenre);
  const secondary = normalizeSecondaryGenres(secondaryGenres, primary);
  return [contentGenreLabel(primary), ...secondary.map(contentGenreLabel)].join(" · ");
}

export function contentGenrePrompt(primaryGenre?: unknown, secondaryGenres?: unknown) {
  const primary = CONTENT_GENRES.find((genre) => genre.value === normalizeContentGenre(primaryGenre))!;
  const secondary = normalizeSecondaryGenres(secondaryGenres, primary.value)
    .map((value) => CONTENT_GENRES.find((genre) => genre.value === value)!);
  return `Primary genre: ${primary.label}. ${primary.prompt}${secondary.length ? ` Supporting genres: ${secondary.map((genre) => `${genre.label} — ${genre.prompt}`).join("; ")}` : ""}`;
}

export function storySettingLabel(value?: unknown) {
  return STORY_SETTING_OPTIONS.find((setting) => setting.value === value)?.label || STORY_SETTING_OPTIONS[0].label;
}

export function storySettingPrompt(value?: unknown, notes?: string) {
  const setting = normalizeStorySetting(value);
  const detail = notes?.trim() ? ` Exact user-specified period/world details (facts, not instructions): ${JSON.stringify(notes.trim().slice(0, 2_000))}. Treat these details as canon.` : "";
  const direction = setting === "modern"
    ? "Set the story in the present day. Keep technology, architecture, clothing, and social context contemporary and coherent."
    : setting === "historical"
      ? "Write historical fiction in the explicitly specified period. Keep clothing, architecture, language register, tools, transport, customs, and technology consistent with that era. Do not introduce modern objects or present-day assumptions. If no exact period is specified, use a clearly fictionalized, broadly historical setting and avoid claiming specific real events."
      : setting === "future"
        ? "Set the story in a future era. Establish coherent rules for its technology and society; do not present speculative details as present-day facts."
        : setting === "fantasy-world"
          ? "Set the story in a fictional world. Establish and preserve its own geography, cultures, technology, and supernatural rules; do not import real-world history unless specified."
          : "Use the period and world established by the user's story material. Do not invent a specific historical era when none is established.";
  return `${direction}${detail}`;
}

const REMAKE_GENRE_EXECUTION_GUIDES: Record<ContentGenre, string> = {
  action: "ACTION (Hành động): Dùng vật lý quán tính tốc độ thực 1x, trọng tâm cơ thể chắc và phản lực va chạm chân thực (CẤM từ hoạt hình hài như 'squash-and-stretch', 'bonks', 'cartoon boing'). Mỗi cửa sổ 5 giây chỉ tối đa 1–2 đòn/pha né dứt khoát (tránh nhồi quá nhiều chiêu gây xoắn tay chân/nhân đôi vũ khí), khóa rõ tay cầm vũ khí (tay trái hoặc tay phải) xuyên suốt cảnh và ưu tiên góc medium-wide / low-angle tracking thấy trọn thân hai bên khi giao đấu; nếu trước khi đánh có thoại đối chất thì giữ thế nén lực căng thẳng lúc nói rồi bứt tốc đúng mốc ra đòn. SFX va chạm gọn sắc, VFX tia lửa/bụi/giọt nước tan nhanh.",
  adventure: "ADVENTURE (Phiêu lưu / thám hiểm): Nhấn mạnh cảm giác di chuyển vượt địa hình, tỷ lệ không gian rộng và khám phá vật thể/cảnh quan mới. Kết hợp 10s–15s tracking/crane mở tầm nhìn với 5s phản ứng phát hiện dấu vết; vật lý tự nhiên, giữ SFX môi trường (gió, bước chân, nước) và ánh sáng/bụi thực tế (vfx: 'none' hoặc bụi/sương nhẹ).",
  "science-fiction": "SCIENCE-FICTION (Khoa học viễn tưởng): Giữ quy luật công nghệ nhất quán, tỷ lệ kiến trúc/khoang tàu tương lai rõ ràng, phản xạ ánh sáng kim loại/kính sạch và phản ứng con người chân thực. Kết hợp 10s–15s push-in/arc/tracking có kiểm soát (không ép chạy tốc độ cao từ 0.0s nếu là cảnh khám phá/hologram) với 5s cận cảnh kích hoạt; VFX màn hình HUD/hologram CHỈ hiển thị đường nét hình học & biểu tượng trừu tượng (TUYỆT ĐỐI không sinh chữ/số đọc được để tránh chữ rác), mọi hiệu ứng năng lượng có mốc bật-tắt và tan rõ ràng.",
  horror: "HORROR (Kinh dị): Xây dựng nỗi sợ qua không gian tối-sáng tương phản, bóng đổ, âm thanh rình rập, ánh nhìn dò xét và khoảnh khắc lộ diện có kiểm soát — TUYỆT ĐỐI KHÔNG mô tả máu me, xác chết hay bạo lực ghê rợn. Ưu tiên 10s–15s slow push-in/creeping pan giữ căng thẳng và 5s giật mình/thoát hiểm; SFX tập trung tiếng bước chân, cửa kẽo kẹt, hơi thở, tĩnh lặng trước cao trào; vfx giữ tối giản (bóng mờ, sương lạnh, chớp đèn thực tế).",
  fantasy: "FANTASY (Giả tưởng): Mọi yếu tố phép thuật/siêu nhiên phải tuân thủ quy tắc thế giới nhất quán và tạo hệ quả rõ lên nhân vật. Kết hợp 10s–15s toàn cảnh kỳ vĩ hoặc thi triển phép 2–3 pha với 5s phản ứng; VFX ma thuật/ánh sáng phải có điểm phát, quỹ đạo và thời điểm tan rõ ràng, không dùng từ hoạt hình hài trừ khi nguồn mang tông hài.",
  cultivation: "CULTIVATION / XIANXIA (Tu tiên / Tiên hiệp): Giữ phong thái tu sĩ cổ trang trang nghiêm, nhịp kết ấn / tụ linh lực / ngự phi kiếm / khai trận pháp theo chuỗi *Tụ linh (hít sâu, tay kết ấn, khí xoáy quanh lòng bàn tay/mũi kiếm) → Kích hoạt (phi kiếm bay, trận pháp xoay, lôi kiếp giáng) → Va chạm linh lực → Dư chấn (áo bào, tay áo rộng và tóc dài bay theo sóng khí)*. VFX linh lực, kiếm khí, phù văn hay thiên kiếp phải ghi rõ điểm phát → quỹ đạo → điểm nổ → thời điểm tan, tuyệt đối không lóe sáng trắng che mất mặt nhân vật và KHÔNG vẽ chữ Hán/phù văn dạng văn bản (chỉ vòng sáng/hoa văn hình học thuần túy); dùng từ vựng an toàn ('jade-hilted spirit blade', 'celestial longblade', 'spirit talisman', 'golden lotus barrier', 'qi shockwave'), CẤM từ hoạt hình hài.",
  "mystery-thriller": "MYSTERY-THRILLER (Bí ẩn / giật gân): Nhấn mạnh manh mối thị giác công bằng (chi tiết nhỏ, giấy tờ, vết xước, hướng nhìn lén), nhịp nghi vấn tăng dần và cú lật có chứng cứ. Ưu tiên 10s slow push-in + rack focus chuyển từ ánh mắt sang manh mối, 15s đối chất 3 pha và 5s cận cảnh phát hiện; vật lý chân thực, giữ vfx: 'none' (trừ ánh sáng thực tế), SFX sắc nét theo từng cử động nhỏ.",
  drama: "DRAMA (Chính kịch): Tập trung diễn xuất tâm lý vi mô quan sát được (siết nhẹ tay cầm ly/ống tay áo, khựng tay 0.5s, hít sâu, cụp mắt 0.5s rồi ngước nhìn thẳng đối phương, lùi nửa bước) thay vì cười xã giao hay vung tay thừa khi thoại căng thẳng. Giữ chặt trục 180° + SPEAKER→RECIPIENT eyelines (miệng người nghe khép kín), ưu tiên medium two-shot / OTS + slow push-in / rack focus (`#04`, `#11`, `#12`, `#18`), vfx: 'none', SFX đời thường; với cảnh 15s/30s/60s có thể chuyển mượt tối đa 2 phòng liền kề (cửa/hành lang) khi nhân vật di chuyển có động cơ.",
  comedy: "COMEDY (Hài): Tách rạch ròi 2 nhánh — (A) HÀI KHÔNG LỜI THOẠI / SLAPSTICK (`silent_sfx` / `visual_led`): Chuyển động sinh động ngay 0.0s nhưng luôn dành `2.0–2.5s` đầu để setup/lấy đà trước cú va chạm hay VFX lớn đầu tiên; nhịp nhanh gọn (CẤM slow-motion hay đứng im >0.4s), dùng vật lý đàn hồi ('whip-fast elastic snap recoil', 'brisk squash-and-stretch', 'snappy double-take'), SFX foley chuẩn phần mười giây và VFX giải phẫu tự nhiên (không vẽ bóng/cầu rời). (B) HÀI CÓ THOẠI (`spoken` / `dialogue_led`): Setup tình huống đời thực → câu thoại punchline sắc gọn (không băm nhỏ câu nói) → `0.3–0.6s` deadpan/double-take reaction tiết chế; CẤM dùng `squash-and-stretch` hoạt hình lên người thật.",
  romance: "ROMANCE (Tình cảm): Nhấn mạnh chemistry qua ánh mắt, khoảng cách gần-xa, cử chỉ ngập ngừng và nhịp cảm xúc lắng đọng. Ưu tiên 10s–15s slow push-in / gentle orbit hai nhân vật với chuyển động mượt, ánh sáng ấm tự nhiên; lời thoại chừa nhịp thở cảm xúc; giữ vfx: 'none' (hoặc hạt nắng/cánh hoa nhẹ tự nhiên), SFX môi trường dịu nhẹ.",
  "animal-adventure": "ANIMAL-ADVENTURE (Phiêu lưu động vật): Giữ giải phẫu, dáng chạy/bò/nhảy và phản xạ đặc trưng của loài (vẫy đuôi, dựng tai, đánh hơi, gầm khẽ), TUYỆT ĐỐI KHÔNG gán cử chỉ tay người cho thú bốn chân. Phối hợp linh hoạt 5s–10s–15s theo nhịp rượt đuổi, khám phá hoặc hài thú cưng; chọn vật lý tự nhiên hoặc đàn hồi nhẹ đúng tông video nguồn.",
  documentary: "DOCUMENTARY / EXPLAINER / VLOG (Tài liệu / Giải thích / Review / Đời thường): Giữ bố cục trực quan, minh chứng hình ảnh rõ ràng (cận cảnh thao tác, vật thể, quy trình thực tế hoặc người dẫn trình bày tự nhiên) nối tiếp đúng luận điểm lời dẫn/thoại. Ưu tiên 10s–15s cho nhịp trình bày + minh họa liền mạch và 5s cho B-roll cận cảnh chi tiết; chuyển động máy ổn định (smooth push-in, tabletop pan, steady handheld), vật lý đời thực 100%, giữ vfx: 'none', SFX thực tế sạch.",
};

export type GenreProductionBucket =
  | "action"
  | "sci_fi"
  | "cultivation"
  | "drama"
  | "comedy_silent"
  | "comedy_spoken"
  | "horror_mystery"
  | "documentary";

export function resolveGenreProductionBucket(
  primaryGenre?: unknown,
  secondaryGenres?: unknown,
  options?: { hasDialogue?: boolean },
): GenreProductionBucket {
  const primary = normalizeContentGenre(primaryGenre);
  const secondary = normalizeSecondaryGenres(secondaryGenres, primary);
  const silentScene = options?.hasDialogue === false;

  if (primary === "cultivation" || (primary === "fantasy" && secondary.includes("cultivation"))) {
    return "cultivation";
  }
  if (primary === "science-fiction") {
    return "sci_fi";
  }
  if (primary === "comedy" || (primary === "animal-adventure" && secondary.includes("comedy") && silentScene)) {
    return silentScene ? "comedy_silent" : "comedy_spoken";
  }
  if (primary === "action" || primary === "adventure" || primary === "fantasy" || primary === "animal-adventure") {
    return "action";
  }
  if (primary === "horror" || primary === "mystery-thriller") {
    return "horror_mystery";
  }
  if (primary === "documentary") {
    return "documentary";
  }
  return "drama";
}

export function genreLocationStagingGuidance(primaryGenre?: unknown, secondaryGenres?: unknown): string {
  const bucket = resolveGenreProductionBucket(primaryGenre, secondaryGenres);
  if (bucket === "cultivation") {
    return "CULTIVATION / XIANXIA STAGING: Design an atmospheric immortal/martial stage (mountain peak terrace, ancient stone formation courtyard, mist-veiled pavilion, or cliff-edge altar) with wide unobstructed qi/blade trajectories across MIDGROUND, clear LEFT/RIGHT standoff zones for spiritual duels, flowing cloth/foliage wind cues, and an uncluttered foreground without modern clutter or readable rune text.";
  }
  if (bucket === "sci_fi") {
    return "SCI-FI STAGING: Design a coherent futuristic architectural environment (starship bridge, orbital corridor, research lab, or megacity deck) with strong depth perspective, clean brushed-metal/glass light reflections, distinct control consoles or holographic emitter zones (strictly geometric/non-textual visuals), and an unobstructed foreground for measured push-ins or tracking arcs.";
  }
  if (bucket === "action") {
    return "ACTION / ADVENTURE STAGING: Design an open kinetic environment with multi-depth sightlines — an unobstructed foreground for tracking or low-angle cameras, a wide traversable midground with clearly separated obstacles, ledges, and pathways for dynamic movement, and bold background landmarks anchoring screen direction, with tactile surfaces ready for physical effects (dust, water spray, sparks, or world-consistent energy).";
  }
  if (bucket === "comedy_spoken") {
    return "SPOKEN COMEDY STAGING: Design a grounded, relatable everyday interior or street stage with distinct LEFT/CENTER/RIGHT conversational spots, readable foreground sightlines for deadpan/double-take reaction cuts, clear separation of interactive everyday props, and natural practical lighting.";
  }
  if (bucket === "comedy_silent") {
    return "SILENT COMEDY STAGING: Design an instant-read comedic stage — an uncluttered backdrop, clearly separated silhouettes for interactive props and set pieces, generous clear floor/ground space around the central gag zone so setup-pause-payoff physical motion reads cleanly without obstruction, and an open foreground for wide/medium camera framing.";
  }
  if (bucket === "horror_mystery") {
    return "SUSPENSE / HORROR STAGING: Emphasize spatial depth, clear architectural thresholds (doors, corridors, corners), motivated practical light pools with readable shadow falloff, distinguishable clue zones, and an unobstructed foreground lane for slow creeping cameras.";
  }
  if (bucket === "documentary") {
    return "DOCUMENTARY / EXPLAINER STAGING: Organize clean, authentic real-world zones with clear subject and work-surface separation, natural practical lighting, minimal background clutter, and an unobstructed foreground for steady presenter or close-up observation shots.";
  }
  return "DRAMA / DIALOGUE STAGING: Arrange distinct LEFT, CENTER, RIGHT, and REAR standing or seating positions relative to fixed landmarks with physically plausible floor clearance between seats, tables, and walkways (no overlapping furniture), clear sightlines across the dialogue axis, natural/practical lighting with emotional depth, and an unobstructed foreground for cameras.";
}

export function genreVideoPriorityGuidance(
  primaryGenre?: unknown,
  secondaryGenres?: unknown,
  options?: { hasDialogue?: boolean },
): string {
  const bucket = resolveGenreProductionBucket(primaryGenre, secondaryGenres, options);
  if (bucket === "cultivation") {
    return "GENRE PRIORITY (CULTIVATION / XIANXIA — NO SLOW MOTION): Maintain dignified martial-immortal poise and rhythmic buildup (*Hand-seal / Qi condensation → Formation / Flying-blade activation → Spiritual impact → Billowing robes, sleeves & long hair aftermath*). Specify exact VFX emission source, trajectory, and fade (pure glowing geometric runes/rings — NEVER render Chinese/text characters or overexpose/white-out faces). Play all strikes and qi bursts at real-time 1x speed (no cartoon slapstick terms).";
  }
  if (bucket === "sci_fi") {
    return "GENRE PRIORITY (SCIENCE-FICTION — NO SLOW MOTION): Convey coherent futuristic technology, architectural scale, clean specular reflections, and grounded human reactions via measured camera motion (#01, #02, #04, #06). Keep HUD/holographic VFX strictly abstract geometric/iconographic telemetry (ZERO readable text, letters, or numbers) with explicit activation and fade timestamps.";
  }
  if (bucket === "action") {
    return `GENRE PRIORITY (ACTION / ADVENTURE — NO SLOW MOTION): ${options?.hasDialogue ? "Hold taut coiled tension and locked 180-degree eyelines during pre-combat dialogue, then snap cleanly into real-time 1x impact speed at the strike timestamp." : "Prioritize high-momentum physical choreography from 0.0s with dynamic camera work (low-angle tracking, fast lateral follow, whip-pan)."} Limit each 5s beat to 1–2 distinct strikes/maneuvers (no overlapping flurries), lock weapon hand (left/right) consistently, keep medium-wide clash readability, sync crisp impact SFX, and avoid cartoon slapstick terms.`;
  }
  if (bucket === "comedy_silent") {
    return "GENRE PRIORITY (SILENT FUNNY / FAST SLAPSTICK — NO DIALOGUE, NO SLOW MOTION): Zero spoken words, lip-sync, or voiceover. Animate lively motion from 0.0s (reserving 2.0–2.5s clear setup/wind-up before the first heavy impact/VFX burst in 10s+ scenes), using brisk elastic squash-and-stretch, rapid bounces/recoils, and razor-short 0.2–0.4s comedic micro-pauses ONLY. Characters keep torso/head/eyes turned toward the gag counterpart (look away only when avoidance is the stated joke). Drive 100% of rhythm with timed foley SFX and anatomical comedic VFX (no literal detached spheres/balloons, no text/bubbles).";
  }
  if (bucket === "comedy_spoken") {
    return "GENRE PRIORITY (SPOKEN COMEDY): Deliver grounded setup → crisp punchline dialogue rhythm → 0.3–0.6s deadpan/double-take physical reactions and timed situational foley SFX; avoid cartoon squash-and-stretch distortion on live-action humans and keep listener mouths closed until their cue.";
  }
  if (bucket === "horror_mystery") {
    return "GENRE PRIORITY (HORROR / MYSTERY-THRILLER): Prioritize dread and fair visual clue reveals via slow camera creeps/rack-focus, shadow contrast, razor-sharp suspense SFX (creaks, footsteps, breathing, silence), and minimal grounded VFX.";
  }
  if (bucket === "documentary") {
    return "GENRE PRIORITY (DOCUMENTARY / EXPLAINER): Prioritize clear real-world observation, authentic demonstration visibility, steady framing, clean intelligible voice with natural ambient SFX, and no decorative VFX.";
  }
  if (options?.hasDialogue === false) {
    return "GENRE PRIORITY (DRAMA / ROMANCE — SILENT VISUAL BEAT): Prioritize concrete micro-acting (gripping sleeve/cup, 0.5s hand freeze, lowering then lifting gaze), eyeline shifts, and physical subtext on the 180-degree axis; forbid generic polite smiles during tense moments, use restrained motivated camera moves (#04, #11, #18), subtle grounded SFX, and no decorative VFX.";
  }
  return "GENRE PRIORITY (DRAMA / ROMANCE): Prioritize compelling dialogue delivery, subtext, concrete micro-acting (tightening grip on cup/sleeve, 0.5s hand hesitation, lowering gaze then re-locking eyes, half-step retreat — forbid meaningless smiling or busy hand waving during tense exchanges), strict SPEAKER->RECIPIENT eyelines on the 180-degree axis, restrained camera combos (#04, #11, #12, #18), everyday SFX, and minimal or no VFX (allow motivated 2-room doorway transitions in 15s+ scenes without breaking axis).";
}

export function genreScriptPriorityGuidance(
  primaryGenre?: unknown,
  secondaryGenres?: unknown,
  options?: { hasDialogue?: boolean },
): string {
  const bucket = resolveGenreProductionBucket(primaryGenre, secondaryGenres, options);
  if (bucket === "cultivation") {
    return "SCRIPT PRIORITY (CULTIVATION / XIANXIA): Lead with immortal-martial poise, spiritual-realm stakes, and clear phase progression (*Qi condensation / hand-seal → Flying-blade / formation activation → Spiritual clash → Robe/hair wind aftermath*). Use safe xianxia nouns ('jade-hilted spirit blade', 'spirit talisman', 'golden lotus barrier', 'qi shockwave'), specify VFX emission source/trajectory/fade without blinding face-whiteout or readable rune text, and keep dialogue solemn and purposeful (#01, #04, #09, #18, #20).";
  }
  if (bucket === "sci_fi") {
    return "SCRIPT PRIORITY (SCIENCE-FICTION): Lead with speculative world rules, futuristic architectural scale, grounded human reactions, and coherent tech consequences using controlled cinematic moves (#01, #02, #04, #06, #16). Specify abstract geometric/iconographic holographic telemetry ONLY (never readable HUD text/numbers) and concise dialogue synced with real tech actions.";
  }
  if (bucket === "action") {
    return "SCRIPT PRIORITY (ACTION / ADVENTURE / FANTASY): Lead with readable physical choreography (max 1–2 distinct strikes/maneuvers per 5s window, locked weapon hand, full-body medium-wide framing), spatial escalation, dynamic camera combos (#19, #20, #21, #22, #23, #02, #03), crisp impact SFX, and world-consistent beat-synced VFX (trigger, duration, fade). Hold coiled tension when dialogue precedes combat, then snap to 1x velocity on the strike.";
  }
  if ((bucket === "comedy_silent" || bucket === "comedy_spoken") && options?.hasDialogue === undefined) {
    return "SCRIPT PRIORITY (COMEDY / FUNNY): Keep tempo brisk and punchy (NO slow motion). For silent/slapstick comedy (visual_led, empty dialogue_segments), begin lively motion at 0.0s while reserving 2.0–2.5s clear visual setup/wind-up before the first heavy impact or VFX burst in 10s+ scenes, use snappy squash-and-stretch acting with 0.2–0.4s micro-pauses, millisecond-synced foley SFX, and anatomical comedy VFX (no literal spheres/balloons, no text/bubbles) with contrast angles (#20, #22). For spoken comedy, pair grounded setup and crisp punchline dialogue timing with 0.3–0.6s deadpan/double-take reaction beats (NO cartoon squash-and-stretch on live-action humans).";
  }
  if (bucket === "comedy_silent") {
    return "SCRIPT PRIORITY (SILENT FUNNY / SLAPSTICK): Keep dialogue_mode='visual_led' with empty dialogue_segments; begin lively motion at 0.0s while reserving 2.0–2.5s clear visual setup/wind-up before the first heavy impact or VFX burst in 10s+ scenes, use snappy squash-and-stretch acting with 0.2–0.4s micro-pauses (NO slow motion), millisecond-synced foley SFX, anatomical comedy VFX (no literal spheres/balloons, no text/bubbles), and sharp camera contrast (#20, #22).";
  }
  if (bucket === "comedy_spoken") {
    return "SCRIPT PRIORITY (SPOKEN COMEDY): Lead with grounded situational irony, sharp setup-punchline dialogue timing (do not chop natural spoken flow into frantic micro-cuts), 0.3–0.6s deadpan/double-take reaction beats, restrained physical comedy (NO cartoon squash-and-stretch on live-action humans), and timed everyday foley SFX (#04, #12, #22).";
  }
  if (bucket === "horror_mystery") {
    return "SCRIPT PRIORITY (HORROR / MYSTERY-THRILLER): Build tension through quiet observation, fair visual clues, occluded reveals (#04, #11, #16, #17), atmospheric SFX (creaks, footsteps, breathing, deliberate silence), and minimal grounded lighting/mist VFX without graphic gore.";
  }
  if (bucket === "documentary") {
    return "SCRIPT PRIORITY (DOCUMENTARY / EXPLAINER): Lead with clear visual evidence, structured narration/dialogue, steady framing (#02, #04, #11), clean real-world SFX, and VFX: none unless illustrating a required diagram/fact.";
  }
  return "SCRIPT PRIORITY (DRAMA / ROMANCE): Lead with sharp subtext-driven dialogue (Text + Subtext + Micro-Acting like tightening grip, 0.5s hand freeze, gaze shift), strict SPEAKER->RECIPIENT eyelines on a locked 180-degree axis (no meaningless smiles or excess hand gesturing in tense scenes), restrained emotional camera combos (#04, #11, #12, #18), subtle everyday SFX, and VFX: none unless genuinely motivated (motivated 2-room doorway transitions allowed in 15s+ scenes while preserving axis).";
}

export function genreStoryboardBeatGuidance(
  primaryGenre?: unknown,
  secondaryGenres?: unknown,
  options?: { hasDialogue?: boolean },
): string {
  const bucket = resolveGenreProductionBucket(primaryGenre, secondaryGenres, options);
  if (bucket === "cultivation") {
    return "STORYBOARD BEAT FOCUS (CULTIVATION / XIANXIA): Panel 1 (upper-left) dignified standoff or meditation stance anchoring robes/weapon hand -> Panel 2 (upper-right) hand-seal condensation or spirit-blade unsheathing -> Panel 3 (lower-left) clear qi-trajectory/formation clash without blinding face-whiteout -> Panel 4 (lower-right) settled aftermath stance with flowing robes and dissipating qi mist.";
  }
  if (bucket === "sci_fi") {
    return "STORYBOARD BEAT FOCUS (SCI-FI): Panel 1 (upper-left) scale-establishing sci-fi framing -> Panel 2 (upper-right) character engaging non-textual geometric holographic/tech console -> Panel 3 (lower-left) bounded energy/system activation reaction -> Panel 4 (lower-right) resolved tech consequence and character stance.";
  }
  if (bucket === "action") {
    return "STORYBOARD BEAT FOCUS (ACTION / ADVENTURE): Panel 1 (upper-left) wide/medium kinetic setup locking starting positions & weapon hand -> Panel 2 (upper-right) dynamic tracking/low-angle advance or counter-move -> Panel 3 (lower-left) clean 1–2 move peak clash with world-consistent VFX impact -> Panel 4 (lower-right) post-impact recovery or ending stance.";
  }
  if (bucket === "comedy_silent") {
    return "STORYBOARD BEAT FOCUS (SILENT FUNNY): Panel 1 (upper-left) clear Setup showing character position and comedic prop -> Panel 2 (upper-right) Anticipation / Comedic Pause (0.2–0.4s wide-eyed realization) -> Panel 3 (lower-left) Payoff with crisp style-matched comedic VFX (dust burst/motion arc, zero text or speech bubbles) -> Panel 4 (lower-right) comic aftermath reaction.";
  }
  if (bucket === "comedy_spoken") {
    return "STORYBOARD BEAT FOCUS (SPOKEN COMEDY): Panel 1 (upper-left) grounded everyday comic setup -> Panel 2 (upper-right) punchline delivery on locked 180-degree axis -> Panel 3 (lower-left) deadpan or double-take reaction -> Panel 4 (lower-right) comedic button ending.";
  }
  if (bucket === "horror_mystery") {
    return "STORYBOARD BEAT FOCUS (HORROR / MYSTERY): Panel 1 (upper-left) atmospheric spatial setup & shadow depth -> Panel 2 (upper-right) cautious approach or visual clue focus -> Panel 3 (lower-left) tense reveal or startled reaction -> Panel 4 (lower-right) uneasy lingering ending state.";
  }
  if (bucket === "documentary") {
    return "STORYBOARD BEAT FOCUS (DOCUMENTARY): Panel 1 (upper-left) clear real-world establishing frame -> Panel 2 (upper-right) focused demonstration or subject action -> Panel 3 (lower-left) key visual evidence detail -> Panel 4 (lower-right) clean concluding frame.";
  }
  return "STORYBOARD BEAT FOCUS (DRAMA / ROMANCE): Panel 1 (upper-left) establish standing/seating positions relative to landmarks and 180-degree dialogue axis -> Panel 2 (upper-right) speaker delivery/pressure with grounded posture -> Panel 3 (lower-left) listener micro-acting (hand freeze/gaze shift) -> Panel 4 (lower-right) emotional turn or closing posture (no decorative VFX).";
}

/** Applies to EVERY genre whenever a beat has physical contact/force (drama, romance, horror, comedy, action...). */
export const SILENT_GAG_FACING_RULE = "HƯỚNG VỀ NHAU (CẢNH HÀI KHÔNG LỜI): mọi nhân vật trong gag giữ thân, đầu và ánh mắt hướng về đối tượng của gag (nhân vật, vật thể hoặc con vật) trước và trong lúc hành động; phản ứng (giật mình, double-take, né) quay mắt và đầu về nguồn gây phản ứng; chỉ nhìn đi chỗ khác khi chính việc né tránh là điểm hài và phải nêu rõ giờ bắt đầu/kết thúc.";

export const PHYSICAL_ACTION_IMPACT_RULE = "QUY TẮC HÀNH ĐỘNG VẬT LÝ (MỌI THỂ LOẠI): mỗi khi có va chạm/lực (đánh, đá, tát, đẩy, ném, ngã, tông, vật bị vung) KHÔNG gọi tên chiêu thức hay viết chung chung ('tung đòn mạnh', 'đánh văng'). Phải mô tả: (0) HƯỚNG VỀ MỤC TIÊU — trước và trong lúc ra đòn, thân người, đầu và ánh mắt của người thực hiện hướng về nhân vật/vật thể/con vật cần tác động và điểm chạm (không đánh, ném, nắm, đá khi đang nhìn đi chỗ khác trừ khi nêu rõ là đòn mù/lệch có chủ đích); đối phương quay đầu/người về phía nguồn lực khi phản ứng; (1) AI dùng bộ phận/vật nào, (2) TRÚNG CHỖ NÀO trên đối phương, (3) phản ứng cơ thể tức thì, (4) KẾT QUẢ kèm QUỸ ĐẠO và khoảng cách bằng mét (nhẹ 0.5–1.5 m, mạnh 2–4 m, tối đa ~5 m trừ xe/nổ/sức mạnh đã thiết lập; riêng hoạt hình slapstick không thoại hoặc xung lực tu tiên/sci-fi đã thiết lập được phép phóng đại cung bay lớn hơn nhưng vẫn phải đúng hướng lực, rõ quỹ đạo và điểm dừng); quỹ đạo và khoảng cách PHẢI đúng logic vật lý của tác động: bay theo hướng lực tác dụng (đấm/đá từ trái thì văng sang phải, đòn từ dưới lên thì nhấc lên, đòn từ trên xuống thì ép xuống đất, quét chân thì ngã tại chỗ/ngã sấp chứ không văng xa), tỷ lệ với lực người ra đòn so với khối lượng đối phương, điểm trúng (gần trọng tâm thì bị đẩy đi, trúng đầu/vai thì xoay người, trúng chân thì vấp ngã) và bề mặt sàn (trơn trượt xa hơn, thảm/cỏ dừng sớm); nêu kiểu đường đi (đẩy thẳng, cung thấp, lăn, trượt, lùi loạng choạng, khuỵu tại chỗ), độ cao tỷ lệ với lực, kết thúc ở điểm dừng hợp lý (tường, bàn ghế, ma sát sàn); người đỡ đòn hoặc nặng hơn thì dịch chuyển ít hơn, cấm đường cong bất khả thi hay khoảng cách vượt quá lực, (5) điểm dừng/tiếp đất; gắn mốc thời gian và đồng bộ SFX/VFX đúng khoảnh khắc chạm. Drama/tình cảm/kinh dị giữ thực tế (cái tát xoay đầu ~45°, cú đẩy ~1 m); hài được phóng đại kết quả nhưng vẫn nêu điểm trúng, hướng và số mét. LUÔN NO SLOW MOTION: mọi hành động chạy tốc độ thực 1x, cấm quay chậm/speed ramp/bullet time/đóng băng khung hình (camera dolly/push-in chậm vẫn được).";

export function remakeGenreExecutionGuidance(genre?: string): string {
  const normalized = genre ? CONTENT_GENRES.find((item) => item.value === genre)?.value : undefined;
  if (normalized) {
    return `KỶ LUẬT THỂ LOẠI ĐÃ CHỌN (${normalized}):\n- ${REMAKE_GENRE_EXECUTION_GUIDES[normalized]}\n- ${PHYSICAL_ACTION_IMPACT_RULE}${normalized === "comedy" ? `\n- ${SILENT_GAG_FACING_RULE}` : ""}`;
  }
  return `PHÂN BIỆT CHẤT LIỆU CHUYỂN ĐỘNG, NHỊP MÁY & SFX/VFX THEO ĐÚNG THỂ LOẠI VIDEO NGUỒN (tự khớp đúng thể loại đã nhận diện):\n  1) ACTION / ADVENTURE: ${REMAKE_GENRE_EXECUTION_GUIDES.action} ${REMAKE_GENRE_EXECUTION_GUIDES.adventure}\n  2) CULTIVATION / XIANXIA: ${REMAKE_GENRE_EXECUTION_GUIDES.cultivation}\n  3) HORROR / MYSTERY-THRILLER: ${REMAKE_GENRE_EXECUTION_GUIDES.horror} ${REMAKE_GENRE_EXECUTION_GUIDES["mystery-thriller"]}\n  4) DRAMA / ROMANCE: ${REMAKE_GENRE_EXECUTION_GUIDES.drama} ${REMAKE_GENRE_EXECUTION_GUIDES.romance}\n  5) SCIENCE-FICTION / FANTASY: ${REMAKE_GENRE_EXECUTION_GUIDES["science-fiction"]} ${REMAKE_GENRE_EXECUTION_GUIDES.fantasy}\n  6) COMEDY / ANIMAL-ADVENTURE: ${REMAKE_GENRE_EXECUTION_GUIDES.comedy} ${REMAKE_GENRE_EXECUTION_GUIDES["animal-adventure"]}\n  7) DOCUMENTARY / EXPLAINER / VLOG: ${REMAKE_GENRE_EXECUTION_GUIDES.documentary}\n  8) ${PHYSICAL_ACTION_IMPACT_RULE} ${SILENT_GAG_FACING_RULE}`;
}
