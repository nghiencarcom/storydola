import { createHash } from "node:crypto";
import { isTemplateEntityName, normalizeEntityName } from "./entity-name";
import { propReferencePrompt } from "./ai-drama-reference-prompts";
import type { ProjectProp, PropCategory } from "./project-types";

type RecordValue = Record<string, unknown>;
const record = (v: unknown): RecordValue => v && typeof v === "object" && !Array.isArray(v) ? v as RecordValue : {};
const text = (v: unknown) => typeof v === "string" ? v.trim() : "";

const VALID_PROP_CATEGORIES = new Set<PropCategory>([
  "handheld",
  "wearable",
  "weapon",
  "vehicle",
  "evidence",
  "creature_gear",
  "other",
]);

function normalizeCategory(value: unknown): PropCategory | undefined {
  const raw = text(value).toLowerCase().replace(/[\s-]+/g, "_");
  if (VALID_PROP_CATEGORIES.has(raw as PropCategory)) return raw as PropCategory;
  return undefined;
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (typeof item === "string") return item.trim() ? [item.trim()] : [];
    if (item && typeof item === "object" && !Array.isArray(item)) {
      const rec = item as RecordValue;
      const name = text(rec.name ?? rec.canonical_name ?? rec.prop_name ?? rec.propName);
      return name ? [name] : [];
    }
    return [];
  });
}

function parseAliases(value: unknown): string[] | undefined {
  if (Array.isArray(value)) {
    const cleaned = [...new Set(value.map((item) => text(item)).filter(Boolean))].slice(0, 20);
    return cleaned.length ? cleaned : undefined;
  }
  if (typeof value === "string" && value.trim()) {
    const cleaned = [...new Set(value.split(/[,;\n]+/).map((item) => item.trim()).filter(Boolean))].slice(0, 20);
    return cleaned.length ? cleaned : undefined;
  }
  return undefined;
}

/**
 * Reconcile episode props with the project Prop Bible.
 * - Matches existing props by canonical name or aliases (never overwrites existing images/canon).
 * - Only auto-creates a new ProjectProp when declared in top-level prop_bible/propBible
 *   with a description or image_prompt (avoids polluting the library with generic background items).
 * - Assigns scene.prop_ids, scene.prop_names, scene.image_reference_prop_ids, scene.video_reference_prop_ids.
 */
export function reconcileEpisodeProps(existing: ProjectProp[], payload: RecordValue, timestamp: string) {
  const props = [...existing];
  const scenes = Array.isArray(payload.scenes) ? payload.scenes.map((v) => ({ ...record(v) })) : [];
  const rawDefinitions = Array.isArray(payload.prop_bible)
    ? payload.prop_bible
    : Array.isArray(payload.propBible)
      ? payload.propBible
      : [];
  const definitions = rawDefinitions.map(record);
  const addedIds: string[] = [];
  const usedIds = new Set<string>();

  const matches = (prop: ProjectProp, name: string) => {
    const target = normalizeEntityName(name);
    if (!target) return false;
    return [prop.name, ...(prop.aliases || [])].some((candidate) => normalizeEntityName(candidate) === target);
  };

  const resolveOrAddProp = (name: string, priorId: string): ProjectProp | undefined => {
    if (priorId) {
      const byId = props.find((item) => item.id === priorId);
      if (byId) return byId;
    }
    if (!name || isTemplateEntityName(name)) return undefined;
    const found = props.find((item) => matches(item, name));
    if (found) return found;

    const definition = definitions.find((item) => {
      const defName = text(item.name ?? item.canonical_name ?? item.prop_name ?? item.propName);
      if (normalizeEntityName(defName) === normalizeEntityName(name)) return true;
      const defAliases = parseAliases(item.aliases) || [];
      return defAliases.some((alias) => normalizeEntityName(alias) === normalizeEntityName(name));
    });
    if (!definition) return undefined;

    const description = text(definition.description);
    const base = text(definition.image_prompt ?? definition.imagePrompt) || description;
    if (!base) return undefined;

    const category = normalizeCategory(definition.category);
    const scaleNote = text(definition.scale_note ?? definition.scaleNote).slice(0, 300) || undefined;
    const aliases = parseAliases(definition.aliases);
    const propName = text(definition.name ?? definition.canonical_name) || name;
    const newProp: ProjectProp = {
      id: `prop-${createHash("sha256").update(normalizeEntityName(propName)).digest("hex").slice(0, 14)}`,
      name: propName,
      ...(aliases ? { aliases } : {}),
      ...(category ? { category } : {}),
      ...(scaleNote ? { scaleNote } : {}),
      description: description || base,
      imagePrompt: propReferencePrompt(propName, base, undefined, { category, scaleNote }),
      referenceImagePath: "",
      referenceImageName: "",
      referenceImageMimeType: "",
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    props.push(newProp);
    addedIds.push(newProp.id);
    return newProp;
  };

  // Pre-seed any hero props explicitly declared in prop_bible even if scene matching uses aliases.
  for (const definition of definitions) {
    const defName = text(definition.name ?? definition.canonical_name ?? definition.prop_name ?? definition.propName);
    if (defName && !isTemplateEntityName(defName)) {
      resolveOrAddProp(defName, "");
    }
  }

  for (const scene of scenes) {
    const rawPriorIds = Array.isArray(scene.prop_ids)
      ? scene.prop_ids
      : Array.isArray(scene.propIds)
        ? scene.propIds
        : [];
    const priorIds = rawPriorIds.map((item) => text(item)).filter(Boolean);
    const candidateNames = [
      ...stringList(scene.prop_names),
      ...stringList(scene.propNames),
      ...stringList(scene.important_props),
      ...stringList(scene.importantProps),
      ...stringList(scene.props),
    ];
    const resolvedProps: ProjectProp[] = [];
    for (const id of priorIds) {
      const prop = resolveOrAddProp("", id);
      if (prop && !resolvedProps.some((item) => item.id === prop.id)) resolvedProps.push(prop);
    }
    for (const name of [...new Set(candidateNames)]) {
      const prop = resolveOrAddProp(name, "");
      if (prop && !resolvedProps.some((item) => item.id === prop.id)) resolvedProps.push(prop);
    }
    if (!resolvedProps.length) continue;

    for (const prop of resolvedProps) usedIds.add(prop.id);
    const propIds = resolvedProps.map((prop) => prop.id);
    const propNames = resolvedProps.map((prop) => prop.name);
    scene.prop_ids = propIds;
    scene.prop_names = propNames;
    scene.image_reference_prop_ids = propIds;
    scene.video_reference_prop_ids = propIds;
    delete scene.propIds;
    delete scene.propNames;
    delete scene.imageReferencePropIds;
    delete scene.videoReferencePropIds;
  }

  return { props, scenes, addedIds, usedIds: [...usedIds] };
}
