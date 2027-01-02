export type SfxCatalogEntry = { id: string; filename: string; category: string; durationMs: number };

export const CARTOON_SYNTH_TYPES = [
  "boing",
  "bonk",
  "slide_whistle_up",
  "slide_whistle_down",
  "zip_whoosh",
  "pop_comic",
  "record_scratch",
  "crickets",
] as const;

export type CartoonSynthType = (typeof CARTOON_SYNTH_TYPES)[number];

const CARTOON_SYNTH_SET = new Set<string>(CARTOON_SYNTH_TYPES);

export type DocStudioSfxEvent =
  | {
      type: "file";
      file: string;
      atSec: number;
      gain: number;
      maxDurSec: number;
    }
  | {
      type: CartoonSynthType;
      atSec: number;
      gain: number;
      duration?: number;
      maxDurSec?: number;
    };

type PlanShot = {
  startSec?: number;
  endSec?: number;
  voiceStartSec?: number;
  voiceEndSec?: number;
  motif?: string;
  calloutValue?: string;
  sfxCues?: Array<{ id: string; at: number }>;
};

type PlanOptions = {
  autoSfx: boolean;
  sfxVolume: number;
  showPolaroid: boolean;
  showCallouts: boolean;
  showEndcard: boolean;
  voiceMode?: "narration" | "silent_sfx";
};

const PREFERRED: Record<string, string[]> = {
  hook_impact: ["transition-boom", "transition-rise", "transition-dramatic"],
  transition_whoosh: ["whoosh-soft", "transition-sweep", "swoosh", "transition-minimal"],
  card_reveal: ["reveal-pop", "reveal-chime", "reveal-sparkle", "reveal-bell"],
  highlight_pop: ["pop", "notification", "chime"],
  finale: ["transition-chime", "tada"],
};

/**
 * Places sound effects cleanly:
 * - Narration mode: subtle low-gain cues (voice stays 100% dominant).
 * - Silent comedy mode (voiceMode === "silent_sfx"): foreground cartoon foley & exact beat-synced cues.
 */
export function planSfxEvents(
  shots: PlanShot[],
  options: PlanOptions,
  catalog: readonly SfxCatalogEntry[],
  sfxDir: string,
): DocStudioSfxEvent[] {
  if (!options.autoSfx || shots.length === 0) return [];
  const byId = new Map(catalog.map((item) => [item.id, item]));
  const pick = (group: string, index: number): SfxCatalogEntry | undefined => {
    const ids = PREFERRED[group] || [];
    const found = ids.map((id) => byId.get(id)).filter((item): item is SfxCatalogEntry => Boolean(item));
    if (found.length) return found[index % found.length];
    return catalog.find((item) => item.category === group);
  };
  const vol = Math.max(0.2, Math.min(1.5, options.sfxVolume || 1));
  const events: DocStudioSfxEvent[] = [];

  if (options.voiceMode === "silent_sfx") {
    shots.forEach((shot) => {
      const start = shot.startSec ?? 0;
      const end = shot.endSec ?? start + 3.0;
      const span = Math.max(0.6, end - start);
      const cues = Array.isArray(shot.sfxCues) ? shot.sfxCues : [];
      cues.slice(0, 4).forEach((cue) => {
        const atSec = Number(Math.max(0, start + Math.max(0, Math.min(1, cue.at)) * span).toFixed(2));
        const gain = Number((0.52 * vol).toFixed(3));
        if (CARTOON_SYNTH_SET.has(cue.id)) {
          events.push({ type: cue.id as CartoonSynthType, atSec, gain });
        } else {
          const item = byId.get(cue.id);
          if (item) {
            events.push({
              type: "file",
              file: `${sfxDir.replace(/[\\/]+$/, "")}/${item.filename}`,
              atSec,
              gain,
              maxDurSec: 1.5,
            });
          }
        }
      });
    });
    return events.sort((a, b) => a.atSec - b.atSec);
  }

  const lastAtByKey = new Map<string, number>();
  let lastWhooshAt = -999;
  const add = (item: SfxCatalogEntry | undefined, atSec: number, gain: number, maxDurSec = 1.2) => {
    if (!item) return;
    const clampedAt = Number(Math.max(0, atSec).toFixed(2));
    const prev = lastAtByKey.get(item.filename);
    if (prev !== undefined && Math.abs(clampedAt - prev) < 1.8) return;
    lastAtByKey.set(item.filename, clampedAt);
    events.push({
      type: "file",
      file: `${sfxDir.replace(/[\\/]+$/, "")}/${item.filename}`,
      atSec: clampedAt,
      gain: Number((gain * vol).toFixed(3)),
      maxDurSec,
    });
  };

  add(pick("hook_impact", 0), (shots[0].startSec ?? 0) + 0.08, 0.24, 1.1);
  shots.forEach((shot, index) => {
    const start = shot.startSec ?? 0;
    const end = shot.endSec ?? start;
    const last = index === shots.length - 1;
    if (index > 0 && start - lastWhooshAt >= 1.8) {
      add(pick("transition_whoosh", index), start - 0.08, 0.17, 0.65);
      lastWhooshAt = start;
    }
    if (options.showPolaroid && index === 1) add(pick("card_reveal", 0), start + 0.35, 0.18, 0.7);
    if (options.showCallouts && index >= 2 && !last && shot.calloutValue) {
      add(pick("highlight_pop", index), start + 0.45, 0.14, 0.55);
    }
    if (options.showEndcard && last) add(pick("finale", 0), end - 1.45, 0.20, 1.4);
  });

  // Extra accents: keep voice 100% dominant — NO automatic motif spam inside sentences.
  // If AI explicitly provided sfxCues, allow at most 1 subtle cue per shot far from cut SFX.
  const taken = events.map((event) => event.atSec);
  shots.forEach((shot) => {
    if (!shot.sfxCues || shot.sfxCues.length === 0) return;
    const start = shot.startSec ?? 0;
    const end = shot.endSec ?? start;
    const vStart = shot.voiceStartSec ?? start + 0.14;
    const vEnd = shot.voiceEndSec ?? end - 0.2;
    const candidate = shot.sfxCues.find((cue) => {
      const at = vStart + cue.at * Math.max(0.5, vEnd - vStart);
      return (CARTOON_SYNTH_SET.has(cue.id) || byId.has(cue.id)) && taken.every((t) => Math.abs(t - at) >= 1.5);
    });
    if (!candidate) return;
    const atSec = Number(Math.max(0, vStart + candidate.at * Math.max(0.5, vEnd - vStart)).toFixed(2));
    taken.push(atSec);
    if (CARTOON_SYNTH_SET.has(candidate.id)) {
      events.push({ type: candidate.id as CartoonSynthType, atSec, gain: Number((0.18 * vol).toFixed(3)) });
    } else {
      add(byId.get(candidate.id), atSec, 0.12, 0.8);
    }
  });
  return events.sort((a, b) => a.atSec - b.atSec);
}
