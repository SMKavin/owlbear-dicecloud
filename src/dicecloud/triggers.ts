import type { DCProp } from "./types";

/**
 * Triggers, the way DiceCloud 2.0 matches them.
 *
 * Newer DiceCloud servers store the triggers that fire on each property in
 * `triggerIds`. dicecloud.com (2.0.55) doesn't: it finds them while the
 * action runs, by event, property type, timing and tags. Characters from such
 * a server get the same links worked out here, so "Rage" applies its buff
 * through the "Rage Trigger" just like it does in DiceCloud.
 */

/** The tags DiceCloud matches triggers and buff removers against. */
export function effectivePropTags(prop: DCProp): string[] {
  const tags = Array.isArray(prop.tags) ? [...prop.tags] : [];
  // A tag for the property type, with healing kept apart from damage
  if (prop.type === "damage" && prop.damageType === "healing") tags.push("#healing");
  else tags.push(`#${prop.type}`);
  for (const key of ["variableName", "damageType", "skillType", "actionType", "attributeType", "reset"] as const) {
    const value = (prop as any)[key];
    if (typeof value === "string" && value) tags.push(value);
  }
  return tags;
}

interface ExtraTags {
  operation?: string;
  tags?: string[];
}

/** Whether a trigger's tags pick out this property (DiceCloud's triggerMatchTags). */
export function triggerMatchTags(trigger: DCProp, prop: DCProp): boolean {
  const propTags = effectivePropTags(prop);
  const hasAll = (tags: string[] | undefined) => !tags?.length || tags.every((t) => propTags.includes(t));
  let matched = hasAll(trigger.targetTags as string[] | undefined);
  for (const extra of (trigger.extraTags as ExtraTags[] | undefined) ?? []) {
    if (extra?.operation === "OR") {
      if (matched) break;
      if (hasAll(extra.tags)) matched = true;
    } else if (extra?.operation === "NOT") {
      if (extra.tags?.length && extra.tags.some((t) => propTags.includes(t))) {
        matched = false;
        break;
      }
    }
  }
  return matched;
}

/** "before" or "after" (DiceCloud's default). */
export function triggerTiming(trigger: DCProp): "before" | "after" {
  return trigger.timing === "before" ? "before" : "after";
}

/**
 * Fill in `triggerIds` for characters whose server doesn't store them. Leaves
 * characters that already have them alone. `props` must be in sheet order,
 * which is the order DiceCloud fires triggers in.
 */
export function linkTriggers(props: DCProp[]) {
  if (props.some((p) => p.triggerIds)) return;
  const triggers = props.filter(
    (p) => p.type === "trigger" && p.event === "doActionProperty" && typeof p.actionPropertyType === "string",
  );
  if (!triggers.length) return;
  for (const prop of props) {
    for (const trigger of triggers) {
      if (trigger.actionPropertyType !== prop.type || trigger._id === prop._id) continue;
      if (!triggerMatchTags(trigger, prop)) continue;
      const ids = (prop.triggerIds ??= {});
      (ids[triggerTiming(trigger)] ??= []).push(trigger._id);
    }
  }
}

/** Triggers that fire on a sheet event, such as rolling a check, in sheet order. */
export function eventTriggers(props: DCProp[], event: string, timing: "before" | "after"): DCProp[] {
  return props.filter((p) => p.type === "trigger" && p.event === event && triggerTiming(p) === timing);
}
