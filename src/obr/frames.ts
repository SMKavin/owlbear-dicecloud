/**
 * Messages between this extension's own frames (the sheet popover/modal and
 * the background page). They share an origin, so a BroadcastChannel works.
 * Every tab of this browser hears it: right for a character's hit points,
 * which show on its tokens in every room. What's meant for the room the
 * player is looking at goes to that tab's background page alone.
 */
import { FRAME_CHANNEL } from "./ids";
import type { PlaceRequest } from "./placeToken";
import { background } from "./tab";

export type FrameMessage =
  | { type: "vitals"; characterId: string; name: string; hp?: number; maxHp?: number; tempHp?: number; ac?: number }
  | { type: "initiative"; characterId: string; total: number }
  | { type: "linked"; itemId: string; characterId: string }
  | ({ type: "place-token" } & PlaceRequest);

let channel: BroadcastChannel | undefined;

function getChannel(): BroadcastChannel | undefined {
  if (typeof BroadcastChannel === "undefined") return undefined;
  if (!channel) channel = new BroadcastChannel(FRAME_CHANNEL);
  return channel;
}

export function postFrameMessage(message: FrameMessage) {
  try {
    getChannel()?.postMessage(message);
  } catch (err) {
    console.warn("Couldn't message the background page", err);
  }
}

/** For the background page of the tab this page is in. */
export function tellBackground(message: FrameMessage) {
  const here = background();
  if (here) here.handle(JSON.stringify(message));
  else postFrameMessage(message);
}

export function onFrameMessage(listener: (message: FrameMessage) => void): () => void {
  const ch = getChannel();
  if (!ch) return () => undefined;
  const handler = (e: MessageEvent) => {
    if (e.data && typeof e.data === "object" && typeof e.data.type === "string") listener(e.data as FrameMessage);
  };
  ch.addEventListener("message", handler);
  return () => ch.removeEventListener("message", handler);
}
