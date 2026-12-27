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

/** Where a number has to stand for its middle to be at `at`: an item's place is the top left corner of its letters. */
export function middleAt(name: string, at: Vector2, style: Partial<TextStyle>): Vector2 {
  const size = style.fontSize ?? 120;
  const padding = style.padding ?? 0;
  return { x: at.x - (Math.max(1, name.length) * size * 0.56) / 2 - padding, y: at.y - (size * (style.lineHeight ?? 1.5)) / 2 - padding };
}

/** Players don't see the number on the map while it's `hidden`. */
export function buildKey(key: KeyContent, position: Vector2, opts: { hidden: boolean; style?: Partial<TextStyle>; id?: string }): Text {
  const style = opts.style ?? STYLE;
  const b = buildText()
    .richText([{ type: "paragraph", children: [{ text: key.name }] }])
    .position(position)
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

/** Put keys on the map whose place is known. Owlbear refuses very large changes, so ten at a time. */
export async function addKeys(list: readonly { key: KeyContent; position: Vector2; hidden: boolean }[]): Promise<void> {
  const style = keyStyle(await OBR.scene.items.getItems((i) => i.type === "TEXT"));
  const items = list.map((k) => buildKey(k.key, k.position, { hidden: k.hidden, style }));
  for (let i = 0; i < items.length; i += 10) await OBR.scene.items.addItems(items.slice(i, i + 10));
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
