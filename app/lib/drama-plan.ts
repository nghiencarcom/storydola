import { EPISODE_LOCATION_BIBLE_GUIDANCE, IMAGE_SCENE_VARIETY_GUIDANCE } from "./image-scene-guidance";
import type { DramaProjectPlan, ProjectCharacter, ProjectLocation, ProjectProp, PropCategory } from "./project-types";
import { characterReferencePrompt, locationReferencePrompt, propReferencePrompt } from "./ai-drama-reference-prompts";
import { sanitizeDramaVisualPrompt } from "./visual-prompt-safety";
import { AI_DRAMA_DIALOGUE_TIMING_GUIDANCE } from "./ai-drama-video-prompt-guidance";

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function line(value: unknown, max = 1200) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

export function normalizeDramaPlan(
  value: unknown,
  expectedEpisodes: number,
  options?: { imageStyle?: string },
): DramaProjectPlan {
  const input = record(value);
  const characters = Array.isArray(input.characters) ? input.characters.map((value) => {
    const item = record(value);
    const name = line(item.name, 80);
    const description = line(item.description, 1200);
    return {
      name,
      description,
      imagePrompt: characterReferencePrompt(
        name,
        sanitizeDramaVisualPrompt((typeof item.imagePrompt === "string" ? item.imagePrompt.trim() : "") || description),
        undefined,
        { imageStyle: options?.imageStyle },
      ),
    };
  }).filter((item) => item.name).slice(0, 44) : [];
  const locations = Array.isArray(input.locations) ? input.locations.map((value) => {
    const item = record(value);
    const name = line(item.name, 100);
    const description = line(item.description, 1200);
    return { name, description, imagePrompt: locationReferencePrompt(name, sanitizeDramaVisualPrompt((typeof item.imagePrompt === "string" ? item.imagePrompt.trim() : "") || description)) };
  }).filter((item) => item.name).slice(0, 48) : [];
  const validPropCategories = new Set<PropCategory>(["handheld", "wearable", "weapon", "vehicle", "evidence", "creature_gear", "other"]);
  const props = Array.isArray(input.props) ? input.props.map((value) => {
    const item = record(value);
    const name = line(item.name, 100);
    const description = line(item.description, 1200);
    const rawCat = line(item.category, 40).toLowerCase().replace(/[\s-]+/g, "_");
    const category = validPropCategories.has(rawCat as PropCategory) ? rawCat as PropCategory : undefined;
    const scaleNote = line(item.scaleNote ?? item.scale_note, 300) || undefined;
    const rawPrompt = (typeof item.imagePrompt === "string" ? item.imagePrompt.trim() : "") || (typeof item.image_prompt === "string" ? item.image_prompt.trim() : "") || description;
    return {
      name,
      ...(category ? { category } : {}),
      ...(scaleNote ? { scaleNote } : {}),
      description,
      imagePrompt: propReferencePrompt(name, sanitizeDramaVisualPrompt(rawPrompt), undefined, { imageStyle: options?.imageStyle, category, scaleNote }),
    };
  }).filter((item) => item.name).slice(0, 32) : [];
  const episodes = Array.isArray(input.episodes) ? input.episodes.map((value) => {
    const item = record(value);
    const episodePayoff = line(item.episodePayoff ?? item.payoff ?? item.resolution, 1000);
    return {
      title: line(item.title, 160),
      summary: line(item.summary, 3000),
      openingHook: line(item.openingHook, 1000),
      turningPoint: line(item.turningPoint, 1000),
      ...(episodePayoff ? { episodePayoff } : {}),
      endHook: line(item.endHook, 1000),
    };
  }) : [];
  if (!line(input.videoTitle, 220) || !characters.length || !locations.length || episodes.length !== expectedEpisodes || episodes.some((item) => !item.title || !item.summary)) {
    throw new Error(`AI chưa trả đủ title video, nhân vật, bối cảnh hoặc ${expectedEpisodes} tập/chương. Hãy tạo lại kịch bản.`);
  }
  return {
    videoTitle: line(input.videoTitle, 220),
    logline: line(input.logline, 1200),
    synopsis: line(input.synopsis, 12000),
    characters,
    locations,
    ...(props.length ? { props } : {}),
    episodes,
    continuityRules: line(input.continuityRules, 5000),
  };
}

export function dramaPlanSourceText(
  plan: DramaProjectPlan,
  input: {
    projectTitle: string;
    brief: string;
    durationMinutes: number;
    chunkSize: number;
    language?: string;
    totalScenes?: number;
    episodeRanges?: Array<{ sceneStart: number; sceneEnd: number }>;
  },
) {
  const totalScenes = input.totalScenes ?? Math.ceil((input.durationMinutes * 60) / 15);
  return [
    `PROJECT: ${input.projectTitle}`,
    `VIDEO TITLE: ${plan.videoTitle}`,
    `TARGET DURATION: ${input.durationMinutes} minutes`,
    `VIDEO LANGUAGE: ${input.language || "Use the language selected in project settings"}`,
    `USER IDEA: ${input.brief}`,
    `LOGLINE: ${plan.logline}`,
    `FULL STORY AND ENDING: ${plan.synopsis}`,
    "CHARACTER BIBLE (canonical names, visual identity, and gender + distinct vocal timbre cues for video dialogue; TTS voice IDs are assigned by the application, never by AI):",
    ...plan.characters.map((item) => `- ${item.name}: ${item.description}\n  Character image prompt: ${item.imagePrompt}`),
    "LOCATION BIBLE:",
    ...plan.locations.map((item) => `- ${item.name}: ${item.description}\n  Location image prompt: ${item.imagePrompt}`),
    ...(plan.props?.length
      ? [
        "PROP BIBLE (canonical recurring hero props — reference by exact name in prop_names / important_props; declare any genuinely new hero prop in top-level prop_bible):",
        ...plan.props.map((item) => `- ${item.name}${item.category ? ` [${item.category}]` : ""}${item.scaleNote ? ` (scale: ${item.scaleNote})` : ""}: ${item.description}\n  Prop image prompt: ${item.imagePrompt}`),
      ]
      : []),
    "CHAPTER PLAN (each chapter maps to one project chunk; keep its scene range and causal continuity):",
    ...plan.episodes.map((item, index) => {
      const range = input.episodeRanges?.[index];
      const sceneStart = range ? range.sceneStart : index * input.chunkSize + 1;
      const sceneEnd = range ? range.sceneEnd : Math.min(totalScenes, sceneStart + input.chunkSize - 1);
      return `A${String(index + 1).padStart(2, "0")} · ${item.title} · S${String(sceneStart).padStart(3, "0")}–S${String(sceneEnd).padStart(3, "0")}\n  ${item.summary}\n  Opening hook: ${item.openingHook}\n  Turn: ${item.turningPoint}${item.episodePayoff ? `\n  Episode payoff: ${item.episodePayoff}` : ""}\n  End hook: ${item.endHook}`;
    }),
    AI_DRAMA_DIALOGUE_TIMING_GUIDANCE,
    "TTS-READY SPOKEN DIALOGUE: Write every line in dialogue_segments directly speakable in the selected video language — spell out numbers, times, percentages, currencies, and decimals as natural words (never raw 15:30, 50%, 100.000đ), avoid hard-to-pronounce acronyms (CEO, CCTV, VIP, DNA, USB), keep each cue <= 18 words (non-CJK; split into 2 shorter cues or tighten wording from the start), and never put stage directions or special symbols ((laughs), [sighs], *crying*, em-dashes, nested quotes) inside dialogue text. Use only commas, single periods (questions/exclamations end with a period; no ellipses), and natural contraction apostrophes (don't, I'm).",
    `CONTINUITY RULES: ${plan.continuityRules}`,
    IMAGE_SCENE_VARIETY_GUIDANCE,
    EPISODE_LOCATION_BIBLE_GUIDANCE,
    "For each scene, duration_sec must be an integer from 5 to 15, and end_sec - start_sec must match. Choose the shortest legal duration that stages the complete dramatic beat. If the core action takes under 5 seconds, combine it with its immediate setup, reaction, or consequence into one coherent 5-second beat; never use a shorter duration or pad with a frozen frame, empty silence, slow motion, or unrelated filler. Make the video prompt describe purposeful action throughout the full scene. Supply a precise visual image prompt, dialogue_mode (dialogue_led or visual_led), and separate timed dialogue_segments per speaker. Dialogue is optional: visual comedy, action-led and intentionally silent scenes need no speech or filler. For spoken scenes, do not impose a words-per-second cap or target word count. Let each complete line follow the character’s voice, intention, emotion, breath and performance. Keep cue times plausible within the scene; if a beat needs more time, choose a longer legal scene or split at a natural turn. Never truncate a natural line or add filler to satisfy a numerical target. For dialogue_led, silence limits are mandatory: EACH continuous gap must be <=4s, and TOTAL silence must be <=5s per 10s scene or <=6.5s per 15s scene. Count leading, inter-cue and trailing gaps using the union of valid scene-relative cue intervals; exceeding either limit rejects import. Across adjacent dialogue_led scenes, previous trailing silence + any timeline gap + next leading silence must also be <=3s; visual_led/intentional silence breaks this check. Cue start_sec/end_sec are relative to the scene, not the episode timeline. Missing or invalid cues cannot establish speech coverage. visual_led and intentionally silent scenes are exempt from silence checks; mark intentional silence as dialogue_mode visual_led with empty dialogue fields. Keep scene-relative cues when speech exists, allocating turns naturally without mandatory speech density. Split exchanges into 2–4 timed turns when the beat supports it. visual_led or intentionally silent scenes are exempt and must not receive filler dialogue. Open each episode with immediate conflict; make the hook clear within 3 seconds, or use up to 5 seconds when the beat needs more room. Do not pad it. Deliver a concrete, satisfying Episode Payoff/Resolution for the episode's central conflict FIRST, and ONLY AFTER that payoff lands introduce a brief earned next-episode teaser/end hook for non-final episodes (close the final episode cleanly without a fake cliffhanger). Keep distinct gender + vocal timbre/pitch cues in each speaking character's description; do not select TTS voice IDs.",
  ].join("\n\n");
}

function sourceSection(sourceText: string, marker: string, nextMarker: string) {
  const start = sourceText.indexOf(marker);
  if (start < 0) return "";
  const contentStart = start + marker.length;
  const end = nextMarker ? sourceText.indexOf(nextMarker, contentStart) : -1;
  return sourceText.slice(contentStart, end >= 0 ? end : undefined).trim();
}

/**
 * Keep long AI Drama scene-generation requests focused on the target episode.
 * The full source still remains stored in the project; this is only the
 * per-chunk context sent to the script model.
 */
export function buildDramaChunkSourceText({
  sourceText,
  plan,
  chunkIndex,
  characters,
  locations,
  props,
}: {
  sourceText: string;
  plan: DramaProjectPlan;
  chunkIndex: number;
  characters?: ProjectCharacter[];
  locations?: ProjectLocation[];
  props?: ProjectProp[];
}) {
  const userIdea = sourceSection(sourceText, "USER IDEA:", "\n\nLOGLINE:");
  const sourceLogline = sourceSection(sourceText, "LOGLINE:", "\n\nFULL STORY AND ENDING:");
  const sourceSynopsis = sourceSection(sourceText, "FULL STORY AND ENDING:", "\n\nCHARACTER BIBLE");
  const sourceChapterPlan = sourceSection(sourceText, "CHAPTER PLAN (each chapter maps to one project chunk; keep its scene range and causal continuity):", "\n\nCONTINUITY RULES:");
  const sourceContinuityRules = sourceSection(sourceText, "CONTINUITY RULES:", "");
  const episode = plan.episodes[chunkIndex];
  const chapterPattern = /(?:^|\n\n)(A\d{2} · [^\n]+)(?:\n([\s\S]*?))?(?=\n\nA\d{2} · |$)/g;
  const chapterEntries = [...sourceChapterPlan.matchAll(chapterPattern)];
  const selectedChapter = chapterEntries[chunkIndex];
  const chapterHeaders = chapterEntries.map((match) => match[1]).filter(Boolean);
  const chapterBody = selectedChapter?.[2] || "";
  const chapterField = (label: string) => chapterBody.match(new RegExp(`^\\s*${label}:\\s*(.+)$`, "m"))?.[1]?.trim() || "";
  const selectedEpisode = {
    title: selectedChapter?.[1]?.split(" · ").slice(1, 2).join(" · ") || episode?.title || `Episode ${chunkIndex + 1}`,
    summary: chapterBody.split(/\n\s*Opening hook:/)[0]?.trim() || episode?.summary || "",
    openingHook: chapterField("Opening hook") || episode?.openingHook || "",
    turningPoint: chapterField("Turn") || episode?.turningPoint || "",
    episodePayoff: chapterField("Episode payoff") || episode?.episodePayoff || "",
    endHook: chapterField("End hook") || episode?.endHook || "",
  };
  const previousEpisode = plan.episodes[chunkIndex - 1];
  const nextEpisode = plan.episodes[chunkIndex + 1];
  const isFinalEpisode = plan.episodes.length > 0 && chunkIndex >= plan.episodes.length - 1;
  const characterProfiles = characters?.length ? characters : plan.characters;
  const locationProfiles = locations?.length ? locations : plan.locations;
  const propProfiles = props?.length ? props : (plan.props || []);

  return [
    `PROJECT: ${plan.videoTitle}`,
    userIdea ? `USER IDEA: ${userIdea.slice(0, 4000)}` : "",
    `LOGLINE: ${(sourceLogline || plan.logline).slice(0, 1600)}`,
    `FULL STORY AND ENDING: ${(sourceSynopsis || plan.synopsis).slice(0, 6500)}`,
    `CHARACTER BIBLE:\n${characterProfiles.map((item) => `- ${item.name}: ${item.description}`).join("\n")}`,
    `LOCATION BIBLE:\n${locationProfiles.map((item) => `- ${item.name}: ${item.description}`).join("\n")}`,
    propProfiles.length
      ? `PROP BIBLE (canonical hero props — list appearing props in scene.prop_names and declare genuinely new recurring props in top-level prop_bible as {name, category, scale_note, description, image_prompt}):\n${propProfiles.map((item) => `- ${item.name}${item.category ? ` [${item.category}]` : ""}${item.scaleNote ? ` (scale: ${item.scaleNote})` : ""}: ${item.description}`).join("\n")}`
      : "",
    chapterHeaders.length ? `ALL CHAPTERS (titles only):\n${chapterHeaders.map((item, index) => `${index < chunkIndex ? "PAST" : index === chunkIndex ? "CURRENT" : "UPCOMING"} · ${item}`).join("\n")}` : "",
    previousEpisode ? `IMMEDIATE PREVIOUS CHAPTER — CAUSAL HAND-OFF (use generated continuity context as the source of truth when available):\nTitle: ${previousEpisode.title}\nSummary: ${previousEpisode.summary.slice(0, 1400)}\nEnding hook: ${previousEpisode.endHook}\nStart this chapter with the consequence or complication of that ending. Do not recap or reset.` : "",
    `CURRENT CHAPTER A${String(chunkIndex + 1).padStart(2, "0")} · ${selectedEpisode.title}\n${selectedEpisode.summary}\nOpening hook: ${selectedEpisode.openingHook}\nTurning point: ${selectedEpisode.turningPoint}${selectedEpisode.episodePayoff ? `\nEpisode payoff: ${selectedEpisode.episodePayoff}` : ""}\nEnd hook: ${selectedEpisode.endHook}`,
    nextEpisode ? `NEXT CHAPTER SEED (do NOT skip or withhold this chapter's Episode Payoff; resolve this chapter first, then plant this teaser ONLY at the very end):\nTitle: ${nextEpisode.title}\nSummary: ${nextEpisode.summary.slice(0, 1000)}\nOpening hook: ${nextEpisode.openingHook}` : "",
    IMAGE_SCENE_VARIETY_GUIDANCE,
    EPISODE_LOCATION_BIBLE_GUIDANCE,
    isFinalEpisode
      ? "DRAMA CRAFT (FINAL EPISODE): Connect adjacent scenes by cause and effect; carry action, location/time, props, character knowledge, and emotional state forward. Make each scene change a goal, relationship, information, stakes, or power. Keep dialogue natural, specific to the speaker, concise, and driven by subtext; remove redundant recap and exposition. Deliver complete series resolution and payoff for the central question/conflict; do NOT open a teaser or forced cliffhanger for a nonexistent next episode."
      : "DRAMA CRAFT (TWO-BEAT EPISODE ENDING): Connect adjacent scenes by cause and effect; carry action, location/time, props, character knowledge, and emotional state forward. Make each scene change a goal, relationship, information, stakes, or power. Keep dialogue natural, specific to the speaker, concise, and driven by subtext; remove redundant recap and exposition. TWO-BEAT ENDING RULE (MANDATORY): (1) First deliver a concrete, satisfying Episode Payoff / Resolution answering this episode's main goal, mystery, or conflict so viewers get clear closure; (2) ONLY AFTER that payoff lands, close with a brief earned Next-Episode Teaser / End Hook arising naturally from its consequence.",
    isFinalEpisode
      ? "DIALOGUE PACING: Mark a scene dialogue_led only when spoken exchange carries its dramatic beat; mark action/discovery/performance-led scenes visual_led. Dialogue is optional: visual comedy, action-led and intentionally silent scenes need no speech or filler. For spoken scenes, do not impose a words-per-second cap or target word count. Let each complete line follow the character’s voice, intention, emotion, breath and performance. Keep cue times plausible within the scene; if a beat needs more time, choose a longer legal scene or split at a natural turn. Never truncate a natural line or add filler to satisfy a numerical target. For dialogue_led, silence limits are mandatory: EACH continuous gap must be <=4s, and TOTAL silence must be <=5s per 10s scene or <=6.5s per 15s scene. Count leading, inter-cue and trailing gaps using the union of valid scene-relative cue intervals; exceeding either limit rejects import. Across adjacent dialogue_led scenes, previous trailing silence + any timeline gap + next leading silence must also be <=3s; visual_led/intentional silence breaks this check. Cue start_sec/end_sec are relative to the scene, not the episode timeline. Missing or invalid cues cannot establish speech coverage. visual_led and intentionally silent scenes are exempt from silence checks; mark intentional silence as dialogue_mode visual_led with empty dialogue fields. Keep scene-relative cues when speech exists, allocating turns naturally without mandatory speech density. Use 2–4 timed turns where appropriate; keep lines story-specific and leave natural reaction pauses. Silent or visual_led scenes are exempt; do not add filler. Open immediately; let the hook land within 3 seconds when clear, or use up to 5 seconds if the dramatic beat needs more room. Do not pad it. Close the final episode cleanly with full resolution and emotional payoff."
      : "DIALOGUE PACING: Mark a scene dialogue_led only when spoken exchange carries its dramatic beat; mark action/discovery/performance-led scenes visual_led. Dialogue is optional: visual comedy, action-led and intentionally silent scenes need no speech or filler. For spoken scenes, do not impose a words-per-second cap or target word count. Let each complete line follow the character’s voice, intention, emotion, breath and performance. Keep cue times plausible within the scene; if a beat needs more time, choose a longer legal scene or split at a natural turn. Never truncate a natural line or add filler to satisfy a numerical target. For dialogue_led, silence limits are mandatory: EACH continuous gap must be <=4s, and TOTAL silence must be <=5s per 10s scene or <=6.5s per 15s scene. Count leading, inter-cue and trailing gaps using the union of valid scene-relative cue intervals; exceeding either limit rejects import. Across adjacent dialogue_led scenes, previous trailing silence + any timeline gap + next leading silence must also be <=3s; visual_led/intentional silence breaks this check. Cue start_sec/end_sec are relative to the scene, not the episode timeline. Missing or invalid cues cannot establish speech coverage. visual_led and intentionally silent scenes are exempt from silence checks; mark intentional silence as dialogue_mode visual_led with empty dialogue fields. Keep scene-relative cues when speech exists, allocating turns naturally without mandatory speech density. Use 2–4 timed turns where appropriate; keep lines story-specific and leave natural reaction pauses. Silent or visual_led scenes are exempt; do not add filler. Open immediately; let the hook land within 3 seconds when clear, or use up to 5 seconds if the dramatic beat needs more room. Do not pad it. Resolve this episode's main beat with a concrete Episode Payoff first, then pass an earned Next-Episode Teaser / End Hook into the next episode.",
    AI_DRAMA_DIALOGUE_TIMING_GUIDANCE,
    "TTS-READY SPOKEN DIALOGUE: Write every line in dialogue_segments directly speakable in the selected video language — spell out numbers, times, percentages, currencies, and decimals as natural words (never raw 15:30, 50%, 100.000đ), avoid hard-to-pronounce acronyms (CEO, CCTV, VIP, DNA, USB), keep each cue <= 18 words (non-CJK; split into 2 shorter cues or tighten wording from the start), and never put stage directions or special symbols ((laughs), [sighs], *crying*, em-dashes, nested quotes) inside dialogue text. Use only commas, single periods (questions/exclamations end with a period; no ellipses), and natural contraction apostrophes (don't, I'm).",
    `CONTINUITY RULES: ${sourceContinuityRules || plan.continuityRules}`,
  ].filter(Boolean).join("\n\n");
}
