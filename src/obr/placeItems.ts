/**
 * Writing location keys on the map, for the Places page: a new number with
 * its text, a changed text, sharing the players' part. A key looks and is
 * kept exactly as Map Location Keys' own import would leave it, so both
 * extensions treat it alike.
 */
import OBR, { type Item, type Text, type TextStyle, type Vector2, buildText } from "@owlbear-rodeo/sdk";
import { MLK_KEY, readLocationKey } from "./locationKeys";

/** What a key says. */
export interface KeyContent {
  /** The number on the map. */
  name: string;
  /** For the DM (Markdown). */
  description: string;
  /** For the players, once it's shared. */
  playerInfo: string;
  shared: boolean;
}

/** Red with a white edge, big enough for a map: what Map Location Keys gives a key it adds. */
const STYLE: Partial<TextStyle> = { fillColor: "red", fontSize: 120, fontWeight: 700, strokeColor: "white", strokeWidth: 20 };

/** How the keys on this map look, so a new one looks the same. */
export function keyStyle(items: readonly Item[]): Partial<TextStyle> {
  const other = items.find((i): i is Text => i.type === "TEXT" && !!readLocationKey(i));
  return other?.text?.style ? { ...other.text.style } : STYLE;
}

/** About how much room a number takes: its place is the top left corner of its letters. */
export function keySize(name: string, style: Partial<TextStyle>): { width: number; height: number } {
  const size = style.fontSize ?? 120;
  return { width: Math.max(1, name.length) * size * 0.56 + (style.padding ?? 0) * 2, height: size * (style.lineHeight ?? 1.5) + (style.padding ?? 0) * 2 };
}

/** A key with its middle at `at`. Players don't see the number on the map while it's `hidden`. */
export function buildKey(key: KeyContent, at: Vector2, opts: { hidden: boolean; style?: Partial<TextStyle>; id?: string }): Text {
  const style = opts.style ?? STYLE;
  const { width, height } = keySize(key.name, style);
  const b = buildText()
    .richText([{ type: "paragraph", children: [{ text: key.name }] }])
    .position({ x: at.x - width / 2, y: at.y - height / 2 })
    .visible(!opts.hidden);
  if (opts.id) b.id(opts.id);
  const item = b.build();
  item.text.style = { ...item.text.style, ...style };
  item.metadata[MLK_KEY] = { locationKey: key.description, playerInfo: key.playerInfo, isPlayerVisible: key.shared };
  return item;
}

function setNumber(item: Item, name: string) {
  const text = (item as Text).text;
  if (!text) item.name = name;
  else if (text.type === "PLAIN") text.plainText = name;
  else text.richText = [{ type: "paragraph", children: [{ text: name }] }];
}

/** Write new texts into keys that are on the map. Where they are and how they look stays as it is. */
export async function changeKeys(changes: ReadonlyMap<string, Partial<KeyContent>>): Promise<void> {
  const ids = [...changes.keys()];
  for (let i = 0; i < ids.length; i += 10) {
    await OBR.scene.items.updateItems(ids.slice(i, i + 10), (drafts) => {
      for (const d of drafts) {
        const c = changes.get(d.id);
        const old = d.metadata[MLK_KEY];
        if (!c || !old || typeof old !== "object") continue;
        d.metadata[MLK_KEY] = {
          ...(old as Record<string, unknown>),
          ...(c.description !== undefined ? { locationKey: c.description } : {}),
          ...(c.playerInfo !== undefined ? { playerInfo: c.playerInfo } : {}),
          ...(c.shared !== undefined ? { isPlayerVisible: c.shared } : {}),
        };
        if (c.name !== undefined) setNumber(d, c.name);
      }
    });
  }
}
