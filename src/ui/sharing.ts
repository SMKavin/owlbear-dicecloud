/** Share a spell, action, feature or item description to the table log. */
import type { DCProp } from "../dicecloud/types";
import { propTitle } from "../dicecloud/normalize";
import type { RollCard, Visibility } from "../engine/rollCard";
import { newCardId } from "../engine/rollCard";
import { ordinal } from "../engine/format";
import type { PlayerInfo } from "../obr/env";
import type { CharacterStore } from "../sheet/store";
import { ACTION_TYPE_LABELS, SPELL_SCHOOLS, spellComponents } from "../sheet/model";

function text(field: DCProp["summary"]): string {
  if (!field) return "";
  return String(field.value ?? field.text ?? "").trim();
}

/** A short line describing what the property is, e.g. "1st-level evocation spell". */
export function describeProp(prop: DCProp): string {
  switch (prop.type) {
    case "spell": {
      const level = Number(prop.level) || 0;
      const school = SPELL_SCHOOLS[prop.school ?? ""] ?? prop.school ?? "";
      return level === 0 ? `${school ? capitalizeFirst(school) + " cantrip" : "Cantrip"}` : `${ordinal(level)}-level ${school ? school + " " : ""}spell`;
    }
    case "action":
      return ACTION_TYPE_LABELS[prop.actionType ?? ""]?.replace(/s$/, "") ?? "Action";
    case "item":
      return prop.equipped ? "Equipped item" : "Item";
    case "feature":
      return "Feature";
    case "note":
      return "Note";
    case "buff":
      return "Effect";
    default:
      return "";
  }
}

function capitalizeFirst(s: string) {
  return s ? s[0].toUpperCase() + s.slice(1) : s;
}

export function buildShareCard(
  store: CharacterStore,
  prop: DCProp,
  player: PlayerInfo,
  visibility: Visibility,
): RollCard | undefined {
  const sheet = store.sheet;
  if (!sheet) return undefined;
  const parts: string[] = [];
  if (prop.type === "spell") {
    const facts = [
      prop.castingTime ? `**Casting time:** ${prop.castingTime}` : "",
      prop.range ? `**Range:** ${prop.range}` : "",
      spellComponents(prop) ? `**Components:** ${spellComponents(prop)}${prop.material ? ` (${prop.material})` : ""}` : "",
      prop.duration ? `**Duration:** ${prop.concentration ? "Concentration, " : ""}${prop.duration}` : "",
    ].filter(Boolean);
    if (facts.length) parts.push(facts.join("  \n"));
  }
  const summary = text(prop.summary);
  const description = text(prop.description);
  if (summary) parts.push(summary);
  if (description && description !== summary) parts.push(description);
  if (!parts.length) parts.push("_No description in DiceCloud._");
  return {
    v: 1,
    id: newCardId(),
    time: Date.now(),
    kind: "share",
    title: propTitle(prop),
    subtitle: describeProp(prop) || undefined,
    character: { id: store.id, name: sheet.name, color: sheet.color },
    player: { id: player.id, name: player.name, color: player.color },
    visibility,
    entries: [{ kind: "note", text: parts.join("\n\n") }],
  };
}
