/** Runtime compatibility for the old injected opening hold, without retiming story events. */
export function naturalizeLegacyOpeningHold(prompt: string) {
  return prompt
    .replace(/Hold the exact opening image and all visible positions for the first 0\.5 seconds\.\s*Then\s*/gi, "")
    .replace(/hold the exact opening frame for 0\.5 seconds, then\s*/gi, "")
    .replace(/hold the over-shoulder opening for 0\.5 seconds, then\s*/gi, "")
    .replace(/Preserve the exact opening image and all visible character positions for 0\.0[–-]0\.5s, then\s*/gi, "")
    .trim();
}

/** Reject explicit appearance prose rather than silently deleting story/acting text.
 * Generation instructions cover the general rule; this guard catches common legacy forms.
 */
export function requireReferenceIdentityOnly(prompt: string, referencedNames: string[]) {
  if (!referencedNames.length) return prompt;
  const age = /\b\d{1,3}[ -]?(?:years?[ -]old|year[ -]old)\b|\b(?:aged|age)\s*[:=]?\s*\d{1,3}\b|\b\d{1,3}\s*tuổi\b|\b(?:young|old|middle-aged|elderly|teenaged|teenage)\s+(?:woman|man|girl|boy|character)\b|(?:người phụ nữ|người đàn ông|cô gái|chàng trai)\s+(?:trẻ|già|trung niên|lớn tuổi)/iu;
  const facial = /\b(?:facial structure|facial features|face shape|eye color|eye colour|skin tone)\s*[:=]|\b(?:oval|round|square|heart-shaped|wrinkled|youthful|angular)\s+face\b|\b(?:blue|brown|green|hazel|almond-shaped)\s+eyes\b|\b(?:high|prominent)\s+cheekbones\b|(?:khuôn mặt|gương mặt)\s+(?:tròn|trái xoan|vuông|góc cạnh|nhăn nheo)|(?:mắt\s+(?:nâu|xanh|đen)|mũi\s+(?:cao|thấp|tẹt))/iu;
  if (age.test(prompt) || facial.test(prompt)) {
    throw new Error(`Prompt có mô tả tuổi/ngoại hình khuôn mặt trong khi đã gắn ảnh nhân vật (${referencedNames.join(", ")}). Hãy bỏ mô tả ngoại hình; giữ nguyên hành động, biểu cảm và hướng nhìn.`);
  }
  return prompt;
}

export const NATURAL_VIDEO_EXECUTION = "EXECUTION: Run all action, dialogue, camera, SFX and VFX cues from 0.0s (no opening hold or forced equal cuts). Stage all character movement (stepping, walking, turning, running, prop interaction) and camera transitions within this consistent 3D set — no flashback, time jump, teleporting, extra speaker, or moving fixed furniture. Use clean straight hard cuts on motivated angle/beat changes (cut on action or dialogue turn; no fades, dissolves, wipes, or morph transitions; keep continuous shots unbroken when scripted). Preserve geography, 180-degree axis, eyelines, identities, and prop ownership. Complete each traversal/landing before starting the next reaction beat; keep fixed rigs planted, solid containers/walls impermeable (peek or exit only through open apertures), dismounted characters off vehicles, and clear temporary body/VFX marks on schedule. Speak each cue once with exact wording/pronouns (no overlaps/repeats/added replies); scripted SFX and ambience only, no unrequested music or dead tail. TEXT-FREE VIDEO: Spoken dialogue is audio only — never burn subtitles, captions, speaker names, timestamps, comic bubbles, or UI text.";

export const SILENT_VIDEO_EXECUTION = "EXECUTION (SILENT SCENE — NO SPEECH): Start visual action and camera movement at 0.0s at the scene's scripted tempo (no mandatory opening freeze, no dead tail). Stage all character movement and camera transitions within this consistent 3D set — no flashback, teleporting, extra characters, or relocating fixed landmarks. Use clean straight hard cuts on motivated angle/beat changes (cut on action; no fades, dissolves, wipes, or morph transitions; keep continuous shots unbroken when scripted). Preserve geography, 180-degree axis, identities, and prop ownership. Characters face their gag counterpart (character, object or animal): torso, head and eyes turned toward it before and during each action, and reactions turn eyes/head to the source; look away only when avoiding it is the stated joke. Complete each traversal/landing before starting the next reaction beat; keep fixed rigs planted, solid containers/walls impermeable (peek or exit only through open apertures), dismounted characters off vehicles, and clear temporary body/VFX marks on schedule. Scripted foley SFX, ambience, and VFX only; zero spoken dialogue, zero lip-sync, zero music unless scripted. TEXT-FREE VIDEO: Never render subtitles, captions, comic speech bubbles, sound-effect lettering, timestamps, or UI text.";

export function videoExecutionDirective(silentMode: boolean, multiLocation = false): string {
  const base = silentMode ? SILENT_VIDEO_EXECUTION : NATURAL_VIDEO_EXECUTION;
  if (!multiLocation) return base;
  return base.replace(
    "within this consistent 3D set",
    "within each active 3D location (switch environments ONLY at the scripted transition/hard-cut beats in MULTI-LOCATION SCHEDULE; never blend two locations into one hybrid background)",
  );
}

/** General reference locks are allowed; concrete age/facial descriptions are not. */
export const VIDEO_REFERENCE_RULES = "REFERENCE RULES: The current scene image binds opening composition, people, positions, setting, props, lighting and palette; do not reset or replace it. Character images bind face, apparent age, skin tone, hair, proportions and costume (or species anatomy, fur/scales, markings and reference-shown outfit/gear for animal/creature characters, or chassis/materials for robot/construct characters; never add unrequested human clothes to unclad animals); no de-aging, recasting, identity swaps, merging, duplication or morphing. Ignore reference-sheet poses/backgrounds. Location images bind layout, landmarks, materials and spatial relationships; render one natural camera view, not a contact sheet. The scene prompt controls subsequent action, reactions and camera; preserve cause-and-effect and prop ownership. Motion may begin immediately.";
