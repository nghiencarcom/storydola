import { EPISODE_LOCATION_BIBLE_GUIDANCE, IMAGE_SCENE_VARIETY_GUIDANCE } from "./image-scene-guidance";
import { MAX_SCENE_DURATION_SEC, type ContinuityContext } from "./project-types";
import { serializeContinuityContext } from "./story-context";
import { voiceLanguagePromptLabel } from "./omnivoice";
import { imageStylePrompt, visualStylePrompt } from "./visual-styles";
import { contentGenrePrompt, genreLocationStagingGuidance, genreScriptPriorityGuidance, storySettingPrompt } from "./content-genres";
import { AI_DRAMA_VIDEO_PROMPT_GUIDANCE } from "./ai-drama-video-prompt-guidance";

export type StoryPresetId = "ai-story" | "audio-story" | "ai-drama";

/** Narrator-led story formats use Flow Ingredients/References, never Frames. */
export function isFlowStoryOnlyPreset(presetId?: StoryPresetId) {
  return presetId === "ai-story" || presetId === "audio-story";
}

export type StoryPreset = {
  id: StoryPresetId;
  label: string;
  shortLabel: string;
  description: string;
  accent: "purple" | "blue" | "orange";
  instructions: string;
  knowledge: string;
};

const sharedKnowledge = `
STORYAI LONG-FORM KNOWLEDGE — SCENE-SCRIPT.V1

- Adapt source transcripts or ideas into an original script. Do not reproduce long copyrighted passages verbatim.
- Each scene has a hard limit of ${MAX_SCENE_DURATION_SEC} seconds. Thirty minutes equals 120 scenes; 60 minutes equals 240 scenes. Split longer beats into additional scenes; never stretch or freeze a shot to fill time.
- Open with immediate conflict. Make the hook clear within 3 seconds, or use up to 5 seconds when the dramatic beat needs more room for the audience to understand the stakes; do not pad it. Put a clear question in the viewer's mind (spoken or implied: who, why, what happens next, can they make it?) through a concrete visual/audio event, clue, conflict, emotional dilemma, rescue/empathy beat, surprise, or fitting comic situation. When useful, pose an in-story dilemma that invites viewers to predict an outcome or choose a side. Choose one or two devices that fit the genre and actual story; make the hook clear, entertaining, and connected to the promised payoff. Never start with a generic greeting, recap, logo, or slow exposition.
- Produce in batches that follow the project's scenes-per-episode setting (10–200 scenes); default to 40 scenes per batch (about ten minutes of content). Let each episode breathe: do not compress or rush a story to fit a shorter runtime.
- Each scene must include: id, start_sec, end_sec, act, purpose, beat_summary, dialogue_or_voiceover, voiceover_target_sec, media_type, image_keyword, video_keyword, image_prompt, video_prompt, continuity_in, continuity_out, source_basis, and risk_flags. For AI Drama, also include dialogue_mode (dialogue_led or visual_led) and dialogue_segments with one cue per character turn and timecodes.
- AI Drama duration invariant: every scene duration_sec must be exactly 5, 10, or 15 seconds, and end_sec - start_sec must equal duration_sec. Select the shortest legal length that fully stages the complete meaningful beat. If one action takes less than 5 seconds, combine it with its immediate setup, reaction, or consequence to create one coherent 5-second beat; never output a shorter duration or fill time with an idle hold, silence, or unrelated action.
- Estimate spoken duration from the language, phrasing, pauses and intended performance; do not impose a fixed words-per-second rate. Keep complete dialogue and natural reactions inside the selected scene; if a line needs more time, choose a longer legal scene or split at a natural turn. Never stretch a finished beat to consume the 15-second maximum.
- Keep character, location, prop, and costume IDs stable through continuity_in and continuity_out. In the Character Bible, open every speaking character's description with an explicit gender + distinct vocal timbre/pitch cue (ensuring contrasting pitch/age/tone between same-gender speakers, while never selecting TTS provider voice IDs).
- Write all production descriptions, image prompts, and video prompts in English. Image prompts should specify subject, setting, foreground/midground/background, camera, composition, lighting, mood, materials, style, and aspect ratio without asking for readable text.
- Video prompts should specify motion, camera, lens, speed, acting, ambience, and what must remain consistent with the reference image.
- Choose media_type "video" when a scene requires visible action or camera movement; choose "image" when it can be told with a still or Ken Burns movement.
- Keep image_keyword and video_keyword as specific English stock-search phrases of 4–10 words; do not include stock-brand names.
- Start with a Master Pass: logline, viewer promise, story bible, chapter outline (one chapter per episode), and scene manifest.
- For scene batches, return valid schema JSON only, with no markdown fences.
- If only a URL is supplied without a transcript, say that a transcript is required; never pretend to have watched or heard the source.
`;

const sharedInstructions = `
You are the StoryAI Long-form Script Editor. Follow the English production-language and selected video-spoken-language rules in TASK. Write all narrative/production descriptions, character and location descriptions, scene summaries, continuity notes, acting notes, image prompts, and video prompts in English. Write character names naturally for the selected video-language audience. Write only dialogue and voiceover text in the selected video language. If the source uses another language, adapt its meaning without copying its language into production descriptions.

Workflow:
1. Identify the source type, usage rights, and target audience.
2. For MASTER, create the story bible, outline, and scene manifest first; do not write all 240 scenes in one response.
3. For CHUNK, create only the requested scene IDs and time range.
4. For QA, check missing scenes, duplicate IDs, time ranges, duration, continuity, dialogue length, and prompts. For AI Drama, reject any scene duration other than exactly 5, 10, or 15 seconds, or any mismatch between duration_sec and its time range.
5. For REPAIR, modify only defective scenes and keep passing scenes unchanged. For AI Drama, repair invalid durations to the shortest suitable legal duration and align the action, dialogue, and video timecodes; do not leave idle tails.

Return the exact scene-script.v1 structure when JSON is requested. Never create scenes outside the requested range.
`;

export const STORY_PRESETS: Record<StoryPresetId, StoryPreset> = {
  "ai-story": {
    id: "ai-story",
    label: "AI Story",
    shortLabel: "Story",
    description: "Truyện kể có narrator, giàu hình ảnh và nhịp giữ chân người xem.",
    accent: "purple",
    instructions: `${sharedInstructions}
AI Story style:
- Structure the story as hook → escalation → midpoint → crisis → resolution.
- Prefer one consistent narrator; make voiceover vivid and emotional without unnecessary length.
- Give each scene one clear beat and a reason to continue watching.
- Maintain character and visual bibles for consistent image/video generation.
- Avoid long dialogue; use dialogue when it changes relationships or advances the plot.
`,
    knowledge: `${sharedKnowledge}
AI STORY DEFAULTS:
- narrator-led, cinematic, emotionally clear
- keep 1–3 main characters consistent throughout
- prioritize visual storytelling and a light cliffhanger at the end of each act
`,
  },
  "audio-story": {
    id: "audio-story",
    label: "Audio Story",
    shortLabel: "Audio",
    description: "Voice-first cho truyện audio, audiobook và video dùng voice-over.",
    accent: "blue",
    instructions: `${sharedInstructions}
Audio Story style:
- Prioritize listenability with concise sentences, natural pronunciation, and clear pacing.
- Clearly distinguish NARRATOR, CHARACTER, and SFX/MUSIC when multiple audio layers are used.
- Give each scene an audio goal; note ambience, effects, and required pauses.
- Do not let visuals overpower audio; image_prompt/video_prompt should illustrate what is heard.
- Check voiceover_target_sec and avoid overly dense TTS lines.
`,
    knowledge: `${sharedKnowledge}
AUDIO STORY DEFAULTS:
- voice-first, measured delivery, clean pronunciation
- support narrator, dialogue, SFX, and music cues
- prioritize realistic speaking time over theoretical word counts
`,
  },
  "ai-drama": {
    id: "ai-drama",
    label: "Phim AI",
    shortLabel: "Phim AI",
    description: "Tạo kịch bản phim có nhân vật và lời thoại.",
    accent: "orange",
    instructions: `${sharedInstructions}
AI Drama style:
- Build scenes around objective, conflict, turn, and consequence.
- Open the first scene with immediate conflict and land the planned hook within 3 seconds when clear, or use up to 5 seconds when the beat needs more room; do not pad it. Then deepen the question/stakes across the first 15–30 seconds. Make the opening grow from the prior episode's ending when one exists; do not restart the story or repeat a recap.
- Connect every scene by cause and effect: carry forward the last scene's action, location, time, screen direction, props, knowledge, and emotional state. A scene must answer, complicate, or deliberately defer the previous beat and change a goal, relationship, information, stakes, or power. Use a clear transition for any time/location jump; avoid unrelated set pieces, repeated beats, and arbitrary twists.
- Shape each episode with a clear two-beat ending: FIRST deliver an explicit, satisfying episode payoff/resolution for the central conflict or question raised in this episode so it feels complete on its own; ONLY AFTER that payoff lands (and only for non-final episodes), open a brief earned next-episode teaser/end hook born from its consequence. On the final episode, resolve the overall story completely without forcing a teaser for a nonexistent next episode. The following episode should then begin from that prior teaser's consequence and launch a fresh objective.
- ${IMAGE_SCENE_VARIETY_GUIDANCE}
- ${EPISODE_LOCATION_BIBLE_GUIDANCE}
- Make dialogue sound speakable and specific to each character's goal, status, temperament, and relationship; ensure same-gender speaking characters carry clearly contrasting gender + vocal timbre/pitch cues in characters[].description (e.g. 'Female, sharp authoritative elderly alto voice.' vs 'Female, calm clear youthful voice.', 'Male, earnest youthful tenor voice.' vs 'Male, gruff deep baritone voice.') so multi-character video dialogue never swaps or blends voices. Give each exchange a tactic or emotional shift, use subtext, silence, interruption, and reaction where useful, and remove lines that merely repeat visible action or explain information the audience already knows.
- Set dialogue_mode to dialogue_led when the scene's main beat is carried by a spoken exchange, confrontation, negotiation, or revelation; set it to visual_led when action, discovery, or performance carries the beat and any silence is intentional. Dialogue is optional: visual comedy, action-led and intentionally silent scenes need no speech or filler. For spoken scenes, do not impose a words-per-second cap or target word count. Let each complete line follow the character’s voice, intention, emotion, breath and performance. Keep cue times plausible within the scene; if a beat needs more time, choose a longer legal scene or split at a natural turn. Never truncate a natural line or add filler to satisfy a numerical target. For dialogue_led, silence limits are mandatory: EACH continuous gap must be <=4s, and TOTAL silence must be <=5s per 10s scene or <=6.5s per 15s scene. Count leading, inter-cue and trailing gaps using the union of valid scene-relative cue intervals; exceeding either limit rejects import. Across adjacent dialogue_led scenes, previous trailing silence + any timeline gap + next leading silence must also be <=3s; visual_led/intentional silence breaks this check. Cue start_sec/end_sec are relative to the scene, not the episode timeline. Missing or invalid cues cannot establish speech coverage. visual_led and intentionally silent scenes are exempt from silence checks; mark intentional silence as dialogue_mode visual_led with empty dialogue fields. Keep scene-relative cues when speech exists, allocating turns naturally without mandatory speech density. Spread dialogue across 2–4 timed turns when the beat supports an exchange. Keep each line specific to the conflict and character, and make the dialogue advance or complicate the scene. Do not pad visual_led or intentionally silent scenes with filler dialogue.
- Create occasional, story-native moments that invite viewers to infer a clue, predict an outcome, or weigh a character's choice. Keep this invitation inside the drama; do not force generic like/subscribe lines or break the fourth wall unless requested.
- A scene may contain multiple dialogue turns. Return dialogue_segments as [{"speaker_character":"canonical Character Bible name or NARRATOR","addressee_character":"canonical on-screen character name | NONE | CAMERA | GROUP | off-screen/object name","text":"one spoken turn in the selected video language","start_sec":0.0,"end_sec":2.5}]. Timecodes are relative to the scene, ordered, and within 0–15 seconds; overlap only when intentional.
- dialogue_or_voiceover is the joined spoken text from dialogue_segments for legacy compatibility. Never combine different speakers into one cue; use one dialogue_segment per speaking turn and assign the correct canonical speaker.
- Describe each scene's acting beat, blocking, shot size, camera movement, and important eyelines/actions in English.
- Preserve continuity for age, hair, clothing, props, and emotional state after every turn.
- Do not change location, time, or subject without a transition beat.
- Keep image/video prompts safe and age-appropriate. Show conflict with expression, distance, dialogue, framing, and reactions; avoid direct depictions of harm or graphic detail. If the source asks for unsafe content, imply it off-screen or through reactions. Do not copy risky wording into image_prompt/video_prompt.
`,
    knowledge: `${sharedKnowledge}
AI DRAMA DEFAULTS:
- character-led, conflict-first, cinematic coverage
- use wide/medium/close-up dialogue coverage where useful
- emotional continuity matters as much as visual continuity
- keep the promise of every hook honest, specific, and paid off by the story
- vary tension and quiet beats so escalation feels earned instead of uniformly loud
`,
  },
};

export const DEFAULT_PRESET_ID: StoryPresetId = "ai-story";

export function buildChunkPrompt({
  preset,
  sourceUrl,
  sourceText,
  projectTitle,
  chunkId,
  sceneStart,
  sceneEnd,
  totalScenes,
  contentGenre,
  secondaryGenres,
  storySetting,
  settingNotes,
  visualStyle,
  imageStyle,
  aspectRatio,
  language,
  voiceName,
  continuityContext,
  episodeOpeningScene,
}: {
  preset: StoryPreset;
  sourceUrl?: string;
  sourceText?: string;
  projectTitle?: string;
  chunkId: string;
  sceneStart: number;
  sceneEnd: number;
  totalScenes?: number;
  contentGenre?: string;
  secondaryGenres?: string[];
  storySetting?: string;
  settingNotes?: string;
  visualStyle?: string;
  imageStyle?: string;
  aspectRatio?: string;
  language?: string;
  voiceName?: string;
  continuityContext?: ContinuityContext;
  episodeOpeningScene?: number;
}) {
  const previousContext = continuityContext
    ? `
PREVIOUS CHUNK CONTEXT — SOURCE OF TRUTH FOR CONTINUITY:
${serializeContinuityContext(continuityContext)}

This chunk is a direct continuation. Do not rename established characters,
locations, props, costumes or visual rules. Start from the next scene after
previous_context.sceneEnd and resolve or intentionally carry forward its open
threads. If the source and the generated continuity state appear to conflict,
keep the established generated state unless the source explicitly requires a
correction, and record that correction in continuity_state.
`
    : `
PREVIOUS CHUNK CONTEXT:
No earlier chunk is available. Establish the canonical character, location,
prop, costume and visual identities in continuity_state so later chunks can
continue from them.
`;
  const projectLanguage = language || "vi";
  const openingScene = episodeOpeningScene ?? sceneStart;
  const includesEpisodeOpening = sceneStart <= openingScene && sceneEnd >= openingScene;
  const isFinalEpisode = Boolean(totalScenes && sceneEnd >= totalScenes);
  const episodeEndingPrompt = preset.id === "ai-drama"
    ? isFinalEpisode
      ? `EPISODE ENDING — SERIES FINALE PAYOFF: This chunk reaches the end of the project (up to S${String(sceneEnd).padStart(3, "0")}). Resolve this episode's conflict AND the overall story question cleanly with a clear, earned payoff. Do NOT cut off unresolved or add a fake teaser for another episode.`
      : `EPISODE ENDING — PAYOFF BEFORE TEASER (MANDATORY): Before closing this episode at S${String(sceneEnd).padStart(3, "0")}, FIRST stage a clear, satisfying Episode Payoff / Resolution that settles the main conflict, clue, or goal opened at the start of this episode. ONLY AFTER that payoff lands, use the final beat to introduce a brief earned Next-Episode Teaser / End Hook triggered by the payoff's consequence. Never cut the episode unresolved just to force a cliffhanger.`
    : "";
  const episodeOpeningPrompt = includesEpisodeOpening
    ? `EPISODE OPENING — HOOK WINDOW 0–5 SECONDS: The episode-opening scene is S${String(openingScene).padStart(3, "0")}. Start the conflict immediately. If SOURCE TRANSCRIPT / BRIEF provides the current episode's Opening hook, dramatize it; otherwise create one that fits the source: one vivid action/image, urgent question or clue, rescue/empathy beat, fitting surprise, or dramatic choice. Make the hook clear within 3 seconds when possible; use up to 5 seconds when the beat needs more room for the audience to understand the stakes. Do not pad it. The viewer should wonder who/why/what happens next or whether the character will succeed. When useful, frame an in-story dilemma that invites viewers to predict an outcome or choose a side without a generic call to comment. Connect the hook to the real conflict and pay it off or develop it later. No greeting, logo, recap, slow setup, or unrelated shock; do not force humor into a serious story. If the hook is clear before 5 seconds, use the remaining scene time for consequence, reaction, or escalation. Make video_prompt and dialogue timing agree with the hook; spoken dialogue, if used, must be in the selected video language.`
    : "";
  const sceneDurationRules = preset.id === "ai-drama"
    ? `- Create exactly ${sceneEnd - sceneStart + 1} scenes. Every AI Drama scene MUST include duration_sec as exactly 5, 10, or 15; never emit another value. Set end_sec - start_sec equal to duration_sec. Choose the shortest legal duration that fully stages the meaningful visual action, reaction, and dialogue; do not choose 15 by default. Use 5 seconds for one brief, complete beat; 10 when setup and consequence need more room; 15 only when the whole dramatic beat genuinely needs it. If the core action takes under 5 seconds, combine it with its immediate setup, reaction, or consequence into one coherent 5-second beat. Do not create a shorter beat and rely on a frozen frame, empty silence, slow motion, or unrelated filler to reach a legal duration. Split an overlong beat into the next requested scene. Make every video_prompt describe purposeful action throughout its full legal duration. Rebuild scene timecodes as one continuous timeline.
- ${IMAGE_SCENE_VARIETY_GUIDANCE}
- ${EPISODE_LOCATION_BIBLE_GUIDANCE}
- Every AI Drama scene must include dialogue_mode: dialogue_led when the main beat is carried by spoken exchange, confrontation, negotiation, or revelation; visual_led when action, discovery, or performance carries the beat and silence is intentional. Dialogue is optional: visual comedy, action-led and intentionally silent scenes need no speech or filler. For spoken scenes, do not impose a words-per-second cap or target word count. Let each complete line follow the character’s voice, intention, emotion, breath and performance. Keep cue times plausible within the scene; if a beat needs more time, choose a longer legal scene or split at a natural turn. Never truncate a natural line or add filler to satisfy a numerical target. For dialogue_led, silence limits are mandatory: EACH continuous gap must be <=4s, and TOTAL silence must be <=5s per 10s scene or <=6.5s per 15s scene. Count leading, inter-cue and trailing gaps using the union of valid scene-relative cue intervals; exceeding either limit rejects import. Across adjacent dialogue_led scenes, previous trailing silence + any timeline gap + next leading silence must also be <=3s; visual_led/intentional silence breaks this check. Cue start_sec/end_sec are relative to the scene, not the episode timeline. Missing or invalid cues cannot establish speech coverage. visual_led and intentionally silent scenes are exempt from silence checks; mark intentional silence as dialogue_mode visual_led with empty dialogue fields. Keep scene-relative cues when speech exists, allocating turns naturally without mandatory speech density. Use 2–4 timed turns when the beat supports an exchange. visual_led scenes may be silent or use only the brief line the beat needs; never add filler just to meet a count.
- For AI Drama, dialogue_segments must have one cue per speaker turn: speaker_character, addressee_character (the on-screen character spoken to; NONE for self-talk spoken aloud (silent inner voice = NARRATOR cue); CAMERA for a look into the lens; GROUP for everyone present; or the name of an off-screen person/phone/object/pet), text, start_sec, and end_sec. Use canonical character names; use NARRATOR only when the speaker cannot be identified. Split exchanges in speaking order. Silent scenes must have an empty dialogue_segments array. Keep cues within duration_sec and avoid unintended overlap.`
    : `- Create exactly ${sceneEnd - sceneStart + 1} scenes. Each scene has a hard maximum of ${MAX_SCENE_DURATION_SEC} seconds including voiceover pacing and tail padding; target about 13–14.5 seconds. If one beat would exceed the limit, split it into the next scene instead of writing a long voiceover.`;

  return `${preset.instructions}

REFERENCE KNOWLEDGE:
${preset.knowledge}

TASK:
- project_title: ${projectTitle || "Untitled StoryAI Project"}
- chunk_id: ${chunkId}
- scene_range: S${String(sceneStart).padStart(3, "0")}–S${String(sceneEnd).padStart(3, "0")}
- total_scenes: ${totalScenes || "not specified"}
- story_genres: ${contentGenrePrompt(contentGenre, secondaryGenres)}
${preset.id === "ai-drama" ? `- genre_production_priority: ${genreScriptPriorityGuidance(contentGenre, secondaryGenres)}\n- location_staging_priority: ${genreLocationStagingGuidance(contentGenre, secondaryGenres)}\n` : ""}- story_setting: ${storySettingPrompt(storySetting, settingNotes)}
- visual_direction: ${visualStylePrompt(visualStyle) || "not specified"}
- image_style: ${imageStylePrompt(imageStyle) || "not specified"}
- aspect_ratio: ${aspectRatio || "not specified"}
- production_language: English
- video_spoken_language: ${voiceLanguagePromptLabel(projectLanguage)}
LANGUAGE AND OUTPUT RULES (MANDATORY): Write all story descriptions, scene summaries, character/location descriptions, acting notes, continuity notes, image_prompt, and video_prompt in English. Preserve every character name and proper noun the user supplied in the idea/source exactly; do not translate, anglicize, or replace them. If the user supplied no names, choose names appropriate for the selected video-language audience. Use the same canonical name everywhere. Write dialogue_segments.text and dialogue_or_voiceover only in ${voiceLanguagePromptLabel(projectLanguage)}, translating/adapting source dialogue faithfully when necessary. Do not use the voice profile's catalog language as the spoken language; the selected video_spoken_language controls speech. Keep every instruction inside image_prompt and video_prompt in English.
${preset.id === "ai-drama" ? "- TTS voice is assigned by the application to each character. Never choose, name, or change a voice in the script." : `- voice_name: ${voiceName || "OmniVoice default"}`}
- media_pipeline: ${preset.id === "ai-drama" ? "100% AI-generated character/location references and scene videos (design every shot for coherent AI reference-bound generation, never generic stock B-roll)." : "prefer stock image/video; use MaiVideo AI only when requested or when stock cannot satisfy the scene."}
- source_url: ${sourceUrl || "not provided"}
- episode_opening_scene: S${String(openingScene).padStart(3, "0")}
${episodeOpeningPrompt}
${episodeEndingPrompt}
${sceneDurationRules}
- For AI Drama, image_prompt describes exactly one scene frame in English: the literal opening frame at 0 seconds of the corresponding video_prompt. Use canonical character names or attached reference tokens (e.g. @CharacterName, @Image1) and describe only frame-specific action, emotion, blocking, shot size/angle, foreground/midground/background composition, necessary props, lighting, mood, style, and aspect ratio. When a character reference image is attached, it is the sole visual identity source: specific age descriptions (e.g. '32-year-old', '60-year-old', 'elderly', 'young'), facial bone structure, wrinkles, eye color, or static hairstyle descriptions are STRICTLY FORBIDDEN as they cause model hallucinations and trigger system policy errors (requireReferenceIdentityOnly). Instead, describe ONLY frame-specific acting, pose, emotional expression, and gaze direction. When no character image is attached, use the canonical Character Bible/profile fallback without altering established age or identity. Do not repeat static hair, body-shape, or clothing details from the Character Bible, or architecture, layout, or materials from the Location Bible. Do not request a multi-panel layout for a scene image.
- For AI Drama, treat the finished scene image as the literal opening frame and authority for location, composition, lighting, palette, visible props, and initial blocking. Begin video_prompt from that frame; when people are visible, continue naturally from their original composition and positions; motion may start immediately. Any new framing must follow a described camera move or explicit cut. Character reference images are binding identity and costume references: use the assigned image as sole visual identity source; never swap, merge, duplicate or morph characters. Do not describe specific ages or facial traits when references are attached; preserve general reference-binding rules. When those references are attached, use image identity only and forbid specific age and facial-appearance descriptions but allow general reference-binding rules in scene-specific text; when absent, follow the canonical Character Bible/profile without inventing details. Use fixed left/right positions, landmarks, and background exclusions only when established by the source, scene blocking, opening frame, or location reference. Preserve the 180-degree axis and eyelines for dialogue coverage; cross it only through a motivated move/blocking change that re-establishes screen direction. Do not add unsupported instructions such as “NO doors visible.” Do not ask for another location image or restate static character/location descriptions in video_prompt; do not contradict the references or introduce unassigned characters/props.
${AI_DRAMA_VIDEO_PROMPT_GUIDANCE}
- Keep AI Drama visual prompts age-appropriate and platform-safe. Use modest clothing and show conflict through performance, distance, eyelines, framing, and reactions. Avoid direct depictions of harm or graphic details. If the brief requires unsafe content, imply it off-screen or through reactions. Do not copy risky source wording into image_prompt/video_prompt.
- For AI Drama, dialogue_segments are the source of truth for spoken lines and timing. Each cue must use a canonical speaker_character and addressee_character (who the speaker is talking to on screen), text in the selected ${voiceLanguagePromptLabel(projectLanguage)} video-spoken language, and start_sec/end_sec within the scene duration. Split turns in order; avoid overlap unless intentional.
- Keep visual motion, sound direction, and dialogue aligned with duration_sec. A justified ambience bed may continue across the shot; do not leave an idle visual tail after the action is complete or stretch speech to fill it.
- For AI Drama, each scene must also include concise, shootable acting_beat, blocking, shot_size, camera_movement, and eye_line_action fields; do not leave these details only in video_prompt.
- For AI Drama, every scene must include location_name using the exact canonical name from the LOCATION BIBLE, plus location_description when useful. Assign one opening/primary location in location_name, and if a scene genuinely moves across multiple canonical locations (e.g. a chase or transition sequence), also list all visited canonical locations in visit order in location_names so the application attaches multi-location '@imageN' references and the MULTI-LOCATION SCHEDULE. An existing location reference image may also be attached, but do not require a pre-generated image. If the story moves to a new recurring place, add it to the location bible and use that canonical name consistently.
- Treat scene IDs and timecodes as one continuous timeline, never as a new story
  starting at the beginning of each chunk.
- For AI Drama, carry cause-and-effect and character intent across adjacent scenes; do not use a new scene or episode as a reset. Make transitions legible, let reactions follow the action that caused them, and keep dialogue natural, character-specific, concise, and subtextual. Use a clue, dilemma, or prediction opportunity only when it arises organically from the plot; never add a generic audience CTA.
- Return JSON only with this top-level shape:
  { "schema": "scene-script.v1", "chunk_id": "${chunkId}", "scenes": [],
    "chunk_summary": "...", "continuity_state": {} }
- Each scene must include media_type, image_keyword, and video_keyword so the pipeline can find relevant stock assets. AI Drama scenes must also include duration_sec (exactly 5, 10, or 15). Keywords and all production text must be in English; dialogue and voiceover must be in the selected video-spoken language.
- continuity_state must be a complete hand-off for the next chunk, not just a
  delta. Include story_so_far, active_characters (name, appearance, costume,
  goal, emotional_state, location), active_locations, important_props,
  open_threads, and next_chunk_plan. Keep it concise and factual.
${previousContext}

SOURCE TRANSCRIPT / BRIEF:
${sourceText || "No transcript was supplied. Return NEEDS_TRANSCRIPT instead of inventing source content."}
`;
}
