export type SfxCatalogEntry = { id: string; filename: string; category: string; durationMs: number };

export type DocStudioSfxEvent = {
  type: "file";
  file: string;
  atSec: number;
  gain: number;
  maxDurSec: number;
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

/** Accent sounds that follow what the 2D artwork does inside each motif. */
const MOTIF_ACCENTS: Record<string, Array<{ id: string; at: number }>> = {
  timeline: [0.06, 0.13, 0.2, 0.27, 0.34].map((at, i) => ({ id: ["reveal-tick", "reveal-click", "reveal-blip"][i % 3], at })),
  city: [0.06, 0.13, 0.2, 0.27, 0.34].map((at, i) => ({ id: ["reveal-tick", "reveal-blip", "reveal-click"][i % 3], at })),
  cosmos: [{ id: "reveal-sparkle", at: 0.14 }, { id: "reveal-bubble", at: 0.48 }, { id: "reveal-ping", at: 0.78 }],
  science: [{ id: "reveal-ping", at: 0.16 }, { id: "reveal-bubble", at: 0.45 }, { id: "reveal-sparkle", at: 0.74 }],
  nature: [{ id: "reveal-drop", at: 0.2 }, { id: "reveal-chime", at: 0.5 }, { id: "reveal-bubble", at: 0.78 }],
  heritage: [{ id: "reveal-chime", at: 0.2 }, { id: "reveal-drop", at: 0.52 }, { id: "reveal-bell", at: 0.8 }],
  celebration: [{ id: "tada", at: 0.18 }, { id: "reveal-sparkle", at: 0.5 }, { id: "reveal-pop", at: 0.75 }],
};
type PlanOptions = {
  autoSfx: boolean;
  sfxVolume: number;
  showPolaroid: boolean;
  showCallouts: boolean;
  showEndcard: boolean;
};

const PREFERRED: Record<string, string[]> = {
  hook_impact: ["transition-boom", "transition-rise", "transition-dramatic"],
  transition_whoosh: ["whoosh-soft", "transition-sweep", "swoosh", "transition-minimal"],
  card_reveal: ["reveal-pop", "reveal-chime", "reveal-sparkle", "reveal-bell"],
  highlight_pop: ["pop", "notification", "chime"],
  finale: ["transition-chime", "tada"],
};

/**
 * Places library sound effects on the same moments the stage animates:
 * opening hit, a whoosh on every cut, photo-card reveal, callout pops and the end card.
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
      return byId.has(cue.id) && taken.every((t) => Math.abs(t - at) >= 1.5);
    });
    if (!candidate) return;
    const atSec = vStart + candidate.at * Math.max(0.5, vEnd - vStart);
    taken.push(atSec);
    add(byId.get(candidate.id), atSec, 0.12, 0.8);
  });
  return events.sort((a, b) => a.atSec - b.atSec);
}
