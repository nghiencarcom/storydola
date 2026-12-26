import { EPISODE_LOCATION_BIBLE_GUIDANCE, IMAGE_SCENE_VARIETY_GUIDANCE } from "./image-scene-guidance";
import { VIDEO_REFERENCE_RULES } from "./video-prompt-policy";
import { AI_DRAMA_CAMERA_COMBO_GUIDANCE } from "./ai-drama-video-prompt-guidance";
import { genreScriptPriorityGuidance } from "./content-genres";

const AI_DRAMA_CAMERA_COMBO_GUIDANCE_LINES = AI_DRAMA_CAMERA_COMBO_GUIDANCE
  .split(/\r?\n/)
  .map((line) => line.trim())
  .filter(Boolean);

export const AI_DRAMA_SOURCE_SCRIPT_TEMPLATE = `PROJECT: [Project name]
VIDEO TITLE: [Short, curiosity-driven title]
TARGET DURATION: [Project duration in minutes]
VIDEO LANGUAGE: [Use the language selected in project settings]
USER IDEA: [One paragraph describing the premise and what makes this story compelling]

LOGLINE:
[Name the protagonist, their concrete goal, the main obstacle, and what they stand to lose.]

FULL STORY AND ENDING:
[Write the complete story from opening through escalation, climax, and ending. Explain the cause and effect between major turns. Make the ending feel earned; do not leave it as an outline of disconnected events.]

CHARACTER BIBLE:
- [Canonical character name, age]: [Role, goal, fear/flaw, relationship, fixed face/hair/build/clothing, and character arc.]
  description: [Start with explicit gender + distinct vocal timbre/pitch in English for every speaking character (e.g. "Female, sharp authoritative elderly alto voice." vs "Female, calm clear youthful voice.", "Male, warm steady mid-range voice." vs "Male, deep gruff baritone voice." — ensure contrasting tone/pitch between same-gender speakers), followed by stable visual identity and costume; include canonical apparent age; do not pick TTS voice IDs.]
  image_prompt: [English structured base appearance prompt only: SUBJECT (nationality/maturity), FACE (shape, features, skin tone, pores, slight asymmetry), HAIR (length, texture, part, flyaways), FIGURE (build & proportions), OUTFIT (cut, fabric, neckline, seams/fastenings, lower garment, footwear, accessories to include/omit), GARMENT DETAILS (opacity, weight, folds, modest full coverage), POSTURE (relaxed casting stance, visible hands), and CHARACTER EXCLUDE. The app adds the required 16:9 three-view casting contact sheet (LEFT head-and-shoulders, CENTER waist-up 3/4, RIGHT full-body front) on plain light-gray studio paper automatically. Do not put scene action, camera directions, sheet/grid instructions, or other characters here.]
- [Add one entry per recurring character. Keep names, ages, faces, hair, body shape, and costumes consistent.]

LOCATION BIBLE:
- [Canonical location name]: [Time period, spatial layout, fixed landmarks, materials, lighting/weather, recurring set props, and details that must remain consistent.]
  description: [Stable environment description in English.]
  image_prompt: [English single-frame environment prompt: setting, era/time/lighting, explicit spatial layout (LEFT/CENTER/RIGHT/REAR for interiors or FOREGROUND/MIDGROUND/BACKGROUND for exteriors), clear blocking floor/ground space and open foreground for cameras, distinguishable fixed landmarks and recurring props only. Empty of people/animals/characters (never mention off-screen characters); do not hardcode aspect ratio, grid/collage, or conflicting style rules like "no CGI".]
- [Add each recurring location; use its exact canonical name as location_name in every scene.]

CHAPTER PLAN (one chapter per project episode):
A01 · [Episode title]
Summary: [Beginning, escalation, turning point, and outcome of this episode.]
Opening hook: [Start the conflict immediately; make the hook clear within 3 seconds, or use up to 5 seconds if the dramatic beat needs more room. Do not pad it.]
Turn: [The discovery, decision, or reversal that changes the stakes.]
End hook: [An earned consequence that gives the next episode a clear starting point.]

A02 · [Next episode title]
Summary: [Continue from A01's ending; do not recap or reset the story.]
Opening hook: [Show the consequence of the previous episode's ending.]
Turn: [What changes the goal, relationship, information, or power?]
End hook: [A specific unresolved consequence that leads into A03.]

[Duplicate the A02 block for every remaining episode in this project.]

CONTINUITY RULES:
- ${IMAGE_SCENE_VARIETY_GUIDANCE}
- ${EPISODE_LOCATION_BIBLE_GUIDANCE}
- Preserve canonical names, ages, faces, costumes, relationships, locations, and prop ownership.
- Use only the names in this project's source and bibles; preserve their spelling exactly and never copy sample names into a new project.
- Connect every scene and episode by cause and effect; carry forward time, place, knowledge, and emotional state.
- Every scene must be a whole number of seconds from 5 to 15. Dialogue is optional: visual comedy, action-led and intentionally silent scenes need no speech or filler. For spoken scenes, do not impose a words-per-second cap or target word count. Let each complete line follow the character’s voice, intention, emotion, breath and performance. Keep cue times plausible within the scene; if a beat needs more time, choose a longer legal scene or split at a natural turn. Never truncate a natural line or add filler to satisfy a numerical target. For dialogue_led, silence limits are mandatory: EACH continuous gap must be <=4s, and TOTAL silence must be <=5s per 10s scene or <=6.5s per 15s scene. Count leading, inter-cue and trailing gaps using the union of valid scene-relative cue intervals; exceeding either limit rejects import. Across adjacent dialogue_led scenes, previous trailing silence + any timeline gap + next leading silence must also be <=3s; visual_led/intentional silence breaks this check. Cue start_sec/end_sec are relative to the scene, not the episode timeline. Missing or invalid cues cannot establish speech coverage. visual_led and intentionally silent scenes are exempt from silence checks; mark intentional silence as dialogue_mode visual_led with empty dialogue fields. Keep scene-relative cues when speech exists, allocating turns naturally without mandatory speech density. Split exchanges into 2–4 timed turns when appropriate. Intentional visual-led or silent scenes are exempt and must not receive filler dialogue; leave dialogue_or_voiceover empty, dialogue_segments empty, and voiceover_target_sec at 0. Never put instructions in dialogue fields.
- Each image_prompt + blocking defines the scene's opening staging (canonical character names, exact standing/seating positions anchored to fixed landmarks in the location, composition, required props, lighting, project style and aspect ratio) so the app can compose a 2×2 four-beat scene storyboard directly from the Character and Location references; the separate bibles define stable appearance and set design.
- When a character reference image is attached, use it as the sole visual identity source; specific age and facial-appearance descriptions are forbidden; general reference-binding/preservation rules are allowed in scene prompts. Frame-specific expression and acting are allowed. If no character image is attached, follow the canonical Character Bible/profile and do not invent or change age or identity. Preserve established age and identity in the Character Bible and character reference prompt.
- Establish fixed left/right positions, landmarks, eyelines, and the 180-degree axis only from the source, location bible, prior scene, opening frame, or explicit blocking. Preserve the established axis through dialogue coverage; cross it only with a motivated visible move/reblocking that re-establishes screen direction. Do not invent fixed set details or exclusions such as “NO doors visible.”
- Each video_prompt continues naturally from its exact initial image for the chosen duration of 5–15 whole seconds. No fixed opening hold, equal time grid, periodic camera change or maximum shot length. A continuous shot is allowed. Describe action, reaction, necessary camera path, SFX and VFX; use precise event timestamps only when synchronization matters. Preserve required effects and their timing. Exact dialogue belongs only in dialogue_segments.
- Choose one named primary camera combo that fits the scene's beat and blocking; put its name plus the actual start framing, camera path/direction/speed, subject tracking, and end framing in camera_movement. Use the JSON sample's camera_combo_guidance as a menu, never a checklist. A secondary move is optional only when a real beat change motivates it and duration allows.
- Prioritize combos #2, #3, #4, #6, #11, #12, #16, #18, #20, and #22 when their movement fits the story; use the other listed combos as fallbacks, not as required coverage.
- Every episode must begin in medias res with immediate conflict; make the hook clear within 3 seconds, or use up to 5 seconds when the dramatic beat needs more room. Do not pad it. Include a meaningful turning point and an earned ending hook. Start each next episode with the consequence of the prior end hook; avoid generic intros and recaps.
- Keep production descriptions and prompts in English. Write dialogue in the selected project video language.`;

/** Included inside every copied episode JSON, so generation does not depend on chat history. */
export const EPISODE_PROMPT_GUIDANCE = {
  scene_duration: "Choose any whole number of seconds from 5 to 15 per scene according to complete action, speech and reaction. The editable skeleton's 15s values are placeholders, not a required duration. After choosing durations, recalculate start_sec/end_sec consecutively from the episode timeline start; end_sec-start_sec must equal duration_sec. Dialogue and event times are scene-relative.",
  natural_timing: "Use irregular, scene-motivated timing, not equal divisions or a preset 2.5s/3s grid. Vary beat lengths and count with action, dialogue, comic setup/payoff and emotional reactions; do not randomize timestamps arbitrarily. A single continuous shot may span the entire 5–15s clip. Motion may begin immediately; no mandatory opening hold, periodic cut/reframe or maximum shot length. Use exact event times only when synchronization matters. If time ranges are used, make them follow the real events, remain within duration_sec and preserve meaningful progression through the end; a range boundary is not automatically a cut. Do not copy the same timing pattern across scenes.",
  visual_variety: IMAGE_SCENE_VARIETY_GUIDANCE,
  episode_locations: EPISODE_LOCATION_BIBLE_GUIDANCE,
  scene_image_prompt: "Describe the scene's visual staging and 0s opening state (canonical names, exact standing/seating positions anchored to fixed landmarks in the location, visible action/expression/blocking, composition, required props, lighting and project style/aspect ratio); the app automatically composes a 2×2 four-beat scene storyboard from the Character + Location references + blocking + video_prompt. With character references, do not describe concrete age or facial traits; expressions and gaze are allowed. Preserve general reference-binding rules. Without an image, follow canonical profiles without invention.",
  character_image_prompt: "For creating the character reference itself only: English structured base appearance (SUBJECT, FACE, HAIR, FIGURE, OUTFIT, GARMENT DETAILS, POSTURE, CHARACTER EXCLUDE); the app appends the 16:9 three-view casting contact sheet (LEFT front head-and-shoulders, CENTER waist-up 3/4, RIGHT full-body front on plain light-gray studio backdrop) adapted to the project IMAGE STYLE. Once this reference is attached to a scene, do not restate concrete age/facial traits in scene prompts.",
  location_image_prompt: "English single-frame environment prompt: setting, time/weather/lighting, explicit spatial zones (LEFT/CENTER/RIGHT/REAR for interiors or FOREGROUND/MIDGROUND/BACKGROUND for exteriors), clear usable blocking space and open foreground for cameras, distinguishable landmarks, doors/windows, materials, and recurring props only. Empty of people/animals/characters (never mention off-screen people); do not hardcode aspect ratio, 4-angle grid, or conflicting 'no CGI' rules — the app adapts rendering medium and aspect ratio to project settings.",
  video_prompt: "Write a precise, shootable English prompt in compact POSITIVE visual prose (5–15s ~80–220 words; 60s ~400–620 words / ~2,800–4,500 chars — avoid negative parentheticals like 'zero hedges' or 'no tunnel' that cause models to hallucinate negated objects), enforcing all 13 video-model precision rules: (1) anchor opening state and transitions using location_name = 0.0s opening set and location_names in first-visit order with mutually exclusive landmarks; (2) single trackable hero prop with explicit physical origin (carried, landmark-sourced, or native terrain) and explicit post-drop/consume clearance ('mouth/hands empty afterward'); (3) feasible anchored rig/bridge mechanics max 2–3 sub-steps per beat (twin fixed upright posts planted 1 m apart for horizontal band slingshots—both posts stay planted on launch in clear lateral side-profile left-to-right; bridge planks resting solidly on both rims; explicit door swing direction); (4) pursuer off-screen or >6 m out of reach during setup, finishing the full obstacle landing on the far side BEFORE opening any post-landing taunt/wave in the next beat; (5) lock corridor/obstacle-parting camera axis straight down the opened lane with actors inside it; (6) Wide / Medium-Wide framing for full-body travel, leaps, and lurking background threats, reserving front 3/4 close-ups briefly for facial reactions before cutting wide; (7) preserve relative character scale/weight on mounts, bind carried + carrier characters as one unified subject phrase ('holding Bramble overhead as one unit'), explicitly state 'on foot' in beats after any dismount, avoid 3+ mid-air stacks, and keep crowd zones distinct; (8) keep closed containers/pouches/walls impermeable (peek/exit ONLY through explicitly parted apertures); (9) use an opaque smoke/flash/splash envelope for visual state transformations (A -> B); (10) strict chronological order (Setup -> Trigger -> Release -> Flight -> Impact -> Reaction -> Result) with 3-point projectile causality and beat-matched SFX/VFX; (11) reserve 2.0–3.0s opening visual setup in 10s+ scenes while keeping motion live from 0.0s, use clean hard cuts on action/turns (no fades/dissolves/wipes/morphs), cross a physical shoreline/treeline/ridge/doorway boundary with clean ground transitions between contrasting biomes, allow motivated A -> B -> A returns on schedule, and stick strictly to landmarks shown in the references; (12) separate prey and pursuer after temporary hazard truces, keep listener/silent mouths closed, localize body marks to small exact spots (not across the whole body), and state exact timestamps when marks clear to clean fur/skin. Keep exact spoken words only in dialogue_segments; do not repeat static reference rules or genre menus into video_prompt.",
  action_and_visibility: "State who does what, to which object/person, what becomes perceptible, and the resulting reaction. Important actions must be visible in the chosen framing. If an insert excludes a character/object needed for the next action, specify a feasible reframe or motivated hard cut (no fades, dissolves, wipes, or morph transitions) before that action is shown. Do not invent action to decorate the scene.",
  camera_precision: "Choose a camera plan that serves the scene; use camera_combo_guidance as a menu, never a checklist. Specify actual start framing, path/direction/speed, tracked subject, focus target and end framing. Choose one concrete target, not 'prop or face' or 'specified framing'. Keep camera_movement and video_prompt consistent. Preserve established geography/eyelines and dialogue axis; do not combine opposing movements or force a change at a time interval. Static framing is allowed when motivated.",
  prop_continuity: "Use blocking and continuity_in/out to identify explicit prop origin (carried, landmark-sourced, or native terrain—never pre-spawned artificially), sole hero-prop ownership, hand/contact/3-point projectile transfer, post-drop/consume clearance ('mouth/hands empty afterward'), dismounted 'on foot / zero vehicle' persistence, anchored rig/bridge supports, unified carrier-passenger phrasing, impermeable containers/apertures, and the exact ending state. Objects do not change owner or position without visible causal action. Carry knowledge, emotion, location and time into the next scene. Copy story-critical prop/rig/end-state constraints into video_prompt, not only metadata.",
  sound_and_vfx: "State continuous ambience once. Sync each necessary SFX/VFX to its visible trigger, with event time, duration/fade and placement where needed. Preserve explicitly required VFX; never blanket-replace them with none. If no effect is required, say none once. Effects must fit the selected world/rendering and keep essential acting/props readable. No invented speech, laugh track, comic stings, score, UI or decorative effects.",
  reference_rules: VIDEO_REFERENCE_RULES,
  reference_usage: "The API maps actual uploaded images in order. Use canonical names in scene prose; never invent Image numbers, attachments or characters. With attached character images, concrete ages/facial features are forbidden, while the general REFERENCE RULES above must remain. Do not copy reference-sheet pose/background into scenes. Respect location landmarks/materials and the initial scene state.",
  genre_and_performance: "Follow the project genre/tone and source, not the sample scene. Action/Adventure/Fantasy: real-time 1x physical choreography (max 1–2 crisp strikes per 5s beat, locked weapon hand, medium-wide clash framing; hold coiled tension during pre-combat dialogue then snap to 1x strike velocity), dynamic camera (#19-#23, #02, #03), crisp impact SFX, and beat-synced VFX; no cartoon slapstick terms. Science-Fiction: coherent tech rules, futuristic scale, measured camera moves (#01, #02, #04, #06), and strictly abstract geometric HUD/hologram telemetry (ZERO readable text/numbers). Cultivation / Xianxia: dignified martial-immortal progression (*Qi/hand-seal -> Formation/Spirit-blade -> Clash -> Billowing robes/hair*), safe nouns ('jade-hilted spirit blade', 'spirit talisman', 'golden lotus barrier', 'qi shockwave'), pure geometric runes without Chinese/rune text or blinding face-whiteout. Drama/Romance: subtext-driven dialogue, SPEAKER->RECIPIENT eyelines, concrete micro-acting (tighten grip, 0.5s hand freeze, gaze shift — forbid meaningless smiles or busy hands during tense talk), restrained cameras (#04, #11, #12, #18), minimal/no VFX (motivated 2-room doorway moves allowed in 15s+ scenes). Spoken Comedy: grounded setup -> punchline dialogue -> 0.3–0.6s deadpan/double-take reaction (NO cartoon squash-and-stretch on live-action humans). Silent Funny / Visual Comedy (no dialogue): visual_led with empty dialogue_segments, 2.0–2.5s clear setup before first big payoff in 10s+ scenes, brisk slapstick SFX & anatomical comedy VFX (no literal spheres/balloons, no text/bubbles), single hero prop, distinct location landmarks. Horror/Mystery-Thriller: controlled creeps, shadow contrast, fair visual clues, suspense SFX. Animal-Adventure: species-aware behavior. Documentary/Explainer: clear real-world evidence & steady framing.",
  dialogue_length_and_rhythm: "Write complete, natural spoken turns in the selected video language as TTS-READY SPOKEN TEXT so video models speak cleanly without misreads or repetition: (1) spell out numbers, times, percentages, currencies, and decimals as natural spoken words in the selected language (e.g., Vietnamese: 'mười lăm giờ ba mươi', 'năm mươi phần trăm', 'một trăm nghìn đồng' instead of '15:30', '50%', '100.000đ'); (2) avoid hard-to-pronounce acronyms (CEO, CCTV, VIP, DNA, USB) and use natural spoken words instead; (3) never pack more than 18 words into a single dialogue cue (non-CJK — split into 2 shorter turns or tighten wording); (4) never put stage directions or special symbols inside dialogue text (no '(cười)', '[thở dài]', '*khóc*', em-dashes '—', or nested quotes) — use only commas and single periods (end questions/exclamations with a period; avoid ellipses) and keep natural apostrophes in contractions (don't, I'm). Align cue times to plausible delivery and keep them within the chosen legal scene duration. Prioritize natural phrasing first: when a natural line needs more breathing room, expand its cue window [start_sec, end_sec] (or choose a longer 10s/15s scene or split turns) so spoken speed stays at or below the language's max aloud ceiling (e.g., <=3.8 words/s for Vietnamese, <=3.5 words/s for English, <=4.5 chars/s for CJK) rather than cramming words into a short cue. TIMING: cue window = natural speaking time + 0.2–0.4 s (never stretch cues to fill the scene); the first cue starts at 0.2 s or later (never 0.0 s); last cue ends at least 0.5 s before the scene ends; keep the closing line short; sparse dialogue → shorter scene or visual_led.",
  dialogue_as_action_and_subtext: "Dialogue is action, not a recap for the audience. Do not let characters narrate events or explain facts everyone present already knows (exposition dump). Shape each important line on three levels: Text (what is said aloud), Subtext (fear, suspicion or calculation underneath), and Action (what the speaker is doing to the other person: attack, probe, defend, evade, deceive or apply emotional pressure). Make speech advance or complicate the conflict while visuals carry observable events.",
  character_voice_signatures: "In character_bible[].description, start EVERY speaking character with an explicit gender + distinct vocal timbre/pitch clause (e.g. 'Female, sharp authoritative elderly alto voice.' vs 'Female, calm clear youthful voice.'; 'Male, earnest youthful tenor voice.' vs 'Male, deep gruff baritone voice.') — especially ensure clearly contrasting pitch/age/tone between same-gender speakers (mother-in-law vs daughter-in-law, brothers, rivals) so video models separate voices reliably without selecting TTS voice IDs. Give each character a distinct vocabulary, rhythm and tactic. When these roles appear: a mother-in-law speaks through insinuation, moral pressure, authority and wounded pride; a daughter-in-law is precise, evidence-led and coolly direct; a husband avoids commitment, hesitates and tries to smooth things over; a business-minded character or younger sister is practical, quick to spot leverage and focused on outcomes. Adapt these signatures to the actual characters and source; do not flatten everyone into the same voice.",
  micro_retention: "Start the episode in medias res with immediate conflict; make the hook clear within 3 seconds, or use up to 5 seconds when the dramatic beat needs more room. Do not pad it; no greeting, recap or static scenic lead-in. Keep every 10-second scene active with at least one clear Reveal (new clue/message/object changes what we know), Escalate (pressure rises or a boundary is crossed), or Turn (an unexpected response reverses who has leverage). Ground each beat in the source and show its consequence.",
  episode_cliffhangers: "Use a TWO-BEAT EPISODE ENDING: (A) Episode Payoff FIRST — resolve or pay off this episode's main goal, mystery, or conflict cleanly so viewers get real closure before moving on; (B) Next-Episode Teaser SECOND — only after the payoff lands (and never on the final episode of a series), trigger one earned cliffhanger from its consequence: (1) Knowledge Gap — a shocking new secret appears after the episode's question is answered; (2) Ultimatum — a new deadline/consequence emerges from the result; (3) Sudden Intrusion — a new person/event arrives right after the verdict; (4) Unanswered Accusation — a sharp follow-up question shifts stakes to the next episode. Never skip the payoff or cut a sentence mid-line.",
  quality_dos_donts_cheat_sheet: `| Hạng mục | ✅ NÊN | ❌ TRÁNH |
|---|---|---|
| Độ dài lượt thoại | Viết trọn ý theo giọng nhân vật, dụng ý, cảm xúc và nhịp diễn; mỗi lượt thoại không nhồi quá 18 từ (tách 2 lượt ngắn hoặc viết cô đọng ngay từ đầu). | Nhồi câu dài > 18 từ trong 1 lượt thoại làm model video đọc lặp hoặc nuốt chữ. |
| Lời thoại chuẩn TTS | Viết số, giờ, %, tiền tệ thành chữ đọc tự nhiên đúng ngôn ngữ; dùng từ nói thay từ viết tắt (CEO, CCTV, VIP, DNA, USB); chỉ dùng dấu phẩy và dấu chấm. | Để nguyên 15:30, 50%, 100.000đ, từ viết tắt khó đọc, ghi chú (cười)/[thở dài]/*khóc*, gạch ngang — hay ngoặc kép lồng nhau trong thoại. |
| Bản chất thoại | Mỗi câu quan trọng có Text, Subtext và Action: thăm dò, tấn công, phòng thủ, né tránh hoặc gây áp lực. | Kể lại sự vụ hay giải thích điều khán giả đã biết. |
| Nhịp cảnh 10s | Có ít nhất một Reveal, Escalate hoặc Turn làm đổi thông tin, áp lực hoặc thế chủ động. | Để cảnh bằng phẳng, không có hệ quả hay thay đổi. |
| Mở & kết tập | Va chạm bắt đầu ngay (hook rõ 3–5s đầu); cuối tập PHẢI chốt kết quả/payoff của tập rồi mới mở teaser sang tập sau (tập cuối kết trọn vẹn). | Cắt ngang lưng chừng khi tập chưa ra kết quả, hoặc dạo cảnh tĩnh/recap đầu tập. |
| JSON cue | Mỗi lượt nói có cue riêng, đúng speaker và thứ tự; dialogue_or_voiceover khớp nội dung cue nối lại. start_sec/end_sec tính từ đầu cảnh. | Gộp nhiều speaker vào một cue hoặc dùng timecode ngoài cảnh. |
| TTS & khoảng nghỉ | Với dialogue_led, mỗi khoảng nghỉ liên tục (đầu, giữa, cuối) ≤4s; tổng nghỉ ≤5s/10s và ≤6.5s/15s. Cảnh 5s chỉ giới hạn từng khoảng nghỉ. | Nhầm giới hạn một khoảng nghỉ với tổng nghỉ; tính cue theo timeline toàn tập. |
| Đầu/cuối & khung cue | Cue đầu bắt đầu từ ≥0.2s (mọi cảnh 5–15s, không ở 0.0s); cue cuối kết thúc trước hết cảnh ≥0.5s (mọi độ dài cảnh); câu cuối ngắn (≤~12 từ); ưu tiên câu tự nhiên trước, nếu câu dài thì nới khung cue để giữ <= ngưỡng đọc tối đa (<=3.8 chữ/s tiếng Việt, <=3.5 từ/s tiếng Anh, <=4.5 Trung/Nhật/Hàn); khung cue = thời gian đọc tự nhiên + 0.2–0.4s, không kéo cue cho đầy cảnh; thoại thưa thì chọn cảnh ngắn hơn hoặc visual_led. | Kéo giãn cue để lấp cảnh làm model video đọc chậm, lặp từ hoặc lặp cả câu, hoặc nhồi quá nhanh vượt ngưỡng đọc. |
| Nối cảnh thoại | Giữa hai cảnh dialogue_led liền nhau, đuôi cảnh trước + khoảng trống timeline + đầu cảnh sau ≤3s. | Để khoảng lặng nối cảnh vượt ngưỡng. |
| Cảnh im lặng | Dùng visual_led với dialogue_or_voiceover rỗng và dialogue_segments rỗng; giữ khoảng lặng/diễn xuất có chủ đích. | Gắn dialogue_led cho cảnh im lặng hoặc thêm thoại lấp chỗ trống. |`,
  dialogue: "Dialogue is optional: visual comedy, action-led and intentionally silent scenes need no speech or filler. For spoken scenes, do not impose a words-per-second cap or target word count. Let each complete line follow the character’s voice, intention, emotion, breath and performance. Keep cue times plausible within the scene; if a beat needs more time, choose a longer legal scene or split at a natural turn. Never truncate a natural line or add filler to satisfy a numerical target. For dialogue_led, silence limits are mandatory: EACH continuous gap must be <=4s, and TOTAL silence must be <=5s per 10s scene or <=6.5s per 15s scene. Count leading, inter-cue and trailing gaps using the union of valid scene-relative cue intervals; exceeding either limit rejects import. Across adjacent dialogue_led scenes, previous trailing silence + any timeline gap + next leading silence must also be <=3s; visual_led/intentional silence breaks this check. Cue start_sec/end_sec are relative to the scene, not the episode timeline. Missing or invalid cues cannot establish speech coverage. visual_led and intentionally silent scenes are exempt from silence checks; mark intentional silence as dialogue_mode visual_led with empty dialogue fields. Keep scene-relative cues when speech exists, allocating turns naturally without mandatory speech density. Exact utterances and speaker names belong in dialogue_segments. Silent scenes use empty dialogue fields and voiceover_target_sec=0.",
  prompt_budget: "For compact 5k video models, keep the final composed API prompt below 5000 characters; on long-prompt models (Seedance 10k, Flow/Muse 12k, MaxH3/NovAI/PixVerse v7 20k) stay well within the active model ceiling. Keep detailed chronological scene beats while avoiding duplicate static instructions or generic genre menus.",
  final_check: "Before returning JSON, check: follow the quality_dos_donts_cheat_sheet; keep action visible; use one unambiguous camera/focus plan; avoid contradictory movement; preserve causal prop ownership and precise end state; keep one authoritative dialogue timeline; check that spoken lines feel complete and playable without a word-count or speaking-rate target; enforce dialogue_led continuous gaps <=4s and total silence <=5s/10s or <=6.5s/15s; exempt visual_led/silent scenes; retain effects and reference rules; avoid concrete age/facial descriptions with references and fixed time grids/forced opening holds. Replace instructional placeholders with source-grounded content, preserve canonical names and IDs, and return valid scene-script.v1 JSON.",
};

// The new-project page and episode modal use the same instruction-only skeleton.
// Function declarations are hoisted; shared guidance above is initialized first.
export const AI_DRAMA_JSON_TEMPLATE = createEpisodeScriptTemplate("A01", 1, 1);

/** Build an editable scene-script.v1 skeleton for one existing project episode. */
export function createEpisodeScriptTemplate(chunkId: string, sceneStart: number, sceneEnd: number, timelineStartSec = 0, projectContext: {
  contentGenre?: string; secondaryGenres?: string[]; visualStyle?: string; imageStyle?: string; language?: string;
  existing_locations?: Array<{ name: string; description: string }>;
  existing_props?: Array<{ name: string; category?: string; scaleNote?: string; description: string }>;
  is_final_episode?: boolean;
} = {}) {
  const normalizedChunkId = chunkId.trim().toUpperCase();
  const isFinalEpisode = projectContext.is_final_episode === true;
  const naturalVideoPrompt = (purpose: string) =>
    `ACTION: [${purpose}; who acts on what, what becomes visible, then the observable reaction in strict chronological order (Approach/Setup -> Trigger -> Impact -> Reaction -> Result), reserving a clear opening visual setup before the first major impact/VFX burst]. TIMING: [natural irregular event timing driven by this scene; no equal grid or mandatory 0.5s hold; use timestamps only when needed]. CAMERA: [start shot/angle, feasible path/speed, one precise focus target and ending composition; keep each important action visible; front 3/4 for key facial payoffs; wide two-shot for background threats; continuous shot allowed]. SFX: [sync cues to actual contact/trigger inside its beat window; ambience once]. VFX: [keep required effect, anatomical comedy swells without literal spheres/balloons and explicitly state when temporary body marks/swells clear cleanly, pure geometric tech/cultivation overlays without text, trigger/time/duration/fade/placement; none once if absent]. PROP/END STATE: [single hero prop ownership, pursuit separation consistent with character intent so prey never casually rides pursuer, explicit pursuer spacing on trap setups, affirmative visual prose without negative parentheticals, clean location transitions crossing physical shoreline/treeline/ridge boundaries across contrasting biomes, corridor camera axis lock when parting obstacles, settled landing before post-crossing reactions/taunts, feasible planted twin-post rigs framed in lateral side-profile and anchored bridges, unified carrier-passenger phrasing, localized body marks that clear cleanly, explicit prop origin and post-drop/consume clearance, opaque state-change envelopes, impermeable containers with parted-aperture exits only, on-foot persistence after dismounts, closed silent/listener mouths, motivated returns when scripted, and exact ending positions/state for the next scene]. Follow prompt_guidance; the API adds dialogue, references, execution and project style separately.`;
  const openingVideoPrompt = naturalVideoPrompt("show the episode hook and its consequence");
  const ongoingVideoPrompt = naturalVideoPrompt("continue the previous state, advance the goal and show the consequence");
  const payoffVideoPrompt = naturalVideoPrompt("deliver a clear, satisfying payoff/resolution for this episode's main goal or conflict before any next-episode teaser");
  const endingVideoPrompt = naturalVideoPrompt(
    isFinalEpisode
      ? "deliver the complete finale resolution and emotional payoff cleanly without a forced cliffhanger"
      : "after this episode's payoff lands, show an earned consequence/teaser leading into the next episode",
  );
  const singleSceneVideoPrompt = naturalVideoPrompt(
    isFinalEpisode
      ? "open with a source-grounded hook, deliver the complete payoff/resolution, and end on an earned finale note"
      : "open with a source-grounded hook, deliver a clear episode payoff/resolution, and end on an earned turn leading into the next episode",
  );
  const sceneCount = Math.max(1, sceneEnd - sceneStart + 1);
  const hasSeparatePayoffBeat = sceneCount >= 3;
  const scenes = Array.from({ length: sceneCount }, (_, index) => {
    const sceneNumber = sceneStart + index;
    const timelineStart = timelineStartSec + index * 15;
    const timelineEnd = timelineStart + 15;
    const sceneId = `S${String(sceneNumber).padStart(3, "0")}`;
    const isOpening = index === 0;
    const isPayoffBeat = hasSeparatePayoffBeat && index === sceneCount - 2;
    const isEnding = index === sceneCount - 1;
    return {
      id: sceneId,
      start_sec: timelineStart,
      end_sec: timelineEnd,
      duration_sec: 15,
      act: isOpening
        ? "Opening hook"
        : isPayoffBeat
          ? "Episode payoff / resolution"
          : isEnding
            ? (isFinalEpisode ? "Series finale payoff" : "Episode payoff & next-episode teaser")
            : "[Phát triển / bước ngoặt / cao trào]",
      purpose: isOpening
        ? "[Va chạm bắt đầu ngay; hook rõ trong 3 giây hoặc dùng tới 5 giây nếu cần để người xem hiểu điều đang cược. Không chào hỏi/recap hay kéo dài cho đủ mốc.]"
        : isPayoffBeat
          ? "[Chốt kết quả rõ ràng (payoff/giải quyết) cho mục tiêu hoặc xung đột chính của tập này trước khi mở sang tập tiếp theo.]"
          : isEnding
            ? (isFinalEpisode
              ? "[Khép trọn vẹn toàn bộ câu chuyện và hệ quả cảm xúc cuối phim; không mở teaser thừa.]"
              : "[Sau khi kết quả của tập đã chốt xong, mở nhịp teaser/hệ quả mới đủ tò mò để dẫn sang tập sau.]")
            : "[Mục tiêu kịch tính của cảnh và điều thay đổi sau cảnh]",
      beat_summary: isOpening
        ? "[Mở thẳng vào hook của tập; nêu hành động/manh mối và câu hỏi khán giả sẽ muốn được giải đáp.]"
        : isPayoffBeat
          ? "[Mô tả kết quả cụ thể của tập: thắng/thua, lật bài hoặc giải quyết nút thắt chính để khán giả thấy trọn vẹn.]"
          : isEnding
            ? (isFinalEpisode
              ? "[Mô tả kết cục cuối cùng của toàn phim và dư âm nhân vật.]"
              : "[Chốt lại dư âm kết quả của tập (nếu chưa xong ở cảnh trước) rồi mới hé lộ end hook/teaser nối sang tập sau.]")
            : "[Mô tả hành động, phản ứng và kết quả theo quan hệ nhân quả]",
      dialogue_mode: "visual_led",
      dialogue_or_voiceover: "",
      dialogue_segments: [],
      voiceover_target_sec: 0,
      media_type: "video",
      characters: [],
      location_name: "",
      location_description: "",
      image_keyword: "[Từ khóa hình ảnh chính]",
      video_keyword: "[Từ khóa hành động/chuyển động chính]",
      image_prompt: "[English: describe the scene's visual setup & 0s opening state — canonical character names, exact standing/seating positions anchored to fixed landmarks in the location (LEFT/CENTER/RIGHT), frame-specific action/expression/blocking, shot size/angle, foreground/midground/background, required props, project style, and selected aspect ratio. The app composes a 2×2 four-beat scene storyboard from Character + Location references + blocking + video_prompt. Let Character/Location Bibles define stable appearance and set design.]",
      video_prompt: sceneCount === 1
        ? singleSceneVideoPrompt
        : isOpening
          ? openingVideoPrompt
          : isPayoffBeat
            ? payoffVideoPrompt
            : isEnding
              ? endingVideoPrompt
              : ongoingVideoPrompt,
      acting_beat: "[Observable acting/reaction and emotional progression grounded in this scene; no invented performance or appearance details]",
      blocking: "[Vị trí xuất phát & tư thế của từng nhân vật gắn với landmark cố định (LEFT/CENTER/RIGHT), khoảng trống di chuyển, hướng nhìn SPEAKER→RECIPIENT và quyền sở hữu đạo cụ ban đầu]",
      shot_size: "[Cỡ cảnh]",
      camera_movement: "[Choose a motivated plan from camera_combo_guidance; give actual start framing, path/direction/speed, tracked subject, one concrete focus target and end framing; static or continuous shot allowed; no periodic changes]",
      eye_line_action: "[Hướng nhìn và thời điểm đổi hướng nhìn]",
      continuity_in: "[Trạng thái nối tiếp từ cảnh trước: nhân vật, địa điểm, cảm xúc và đạo cụ]",
      continuity_out: "[Trạng thái để cảnh sau tiếp tục tự nhiên]",
      source_basis: `${normalizedChunkId} · [Đoạn kịch bản nguồn làm căn cứ cho cảnh này]`,
      risk_flags: [],
    };
  });

  return JSON.stringify({
    schema: "scene-script.v1",
    chunk_id: normalizedChunkId,
    episode_title: "[Tên tập ngắn, gợi tò mò và gắn với nội dung thật]",
    project_context: {
      ...projectContext,
      ...(projectContext.contentGenre ? { genre_priority: genreScriptPriorityGuidance(projectContext.contentGenre, projectContext.secondaryGenres) } : {}),
      timeline_start_sec: timelineStartSec,
    },
    prompt_guidance: EPISODE_PROMPT_GUIDANCE,
    camera_combo_guidance: AI_DRAMA_CAMERA_COMBO_GUIDANCE_LINES,
    character_bible: [],
    location_bible: [],
    prop_bible: [],
    episode_hooks: {
      opening_hook: "[Va chạm bắt đầu ngay; hook rõ trong 3 giây hoặc dùng tới 5 giây nếu cần. Bắt đầu bằng hành động/manh mối/xung đột/câu hỏi phù hợp; không recap hay kéo dài cho đủ mốc.]",
      turning_point: "[Bước ngoặt làm đổi mục tiêu, thông tin hoặc thế chủ động.]",
      episode_payoff: "[Kết quả / giải quyết rõ ràng cho xung đột hoặc câu hỏi chính của tập này trước khi mở sang tập sau.]",
      end_hook: isFinalEpisode
        ? "[Tập cuối kết trọn vẹn toàn phim; không mở teaser thừa cho tập không tồn tại.]"
        : "[Chỉ gieo sau khi episode_payoff đã chốt: phát hiện/hệ quả mới mở sang tập sau.]",
    },
    chunk_summary: "[Tóm tắt tập: mở đầu, diễn biến, bước ngoặt và kết quả; nối tiếp tập trước]",
    continuity_state: {
      story_so_far: "[Tóm tắt sự kiện đã xảy ra, không recap trong tập sau]",
      active_characters: [],
      active_locations: [],
      important_props: [],
      open_threads: [],
      next_chunk_plan: "[Cảnh đầu tập tiếp nối trực tiếp hệ quả này]",
    },
    scenes,
  }, null, 2);
}
