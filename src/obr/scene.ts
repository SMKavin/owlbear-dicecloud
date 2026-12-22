/** Following the open scene: it can be closed, or changed for another, at any moment. */
import OBR from "@owlbear-rodeo/sdk";

/**
 * Calls `open` each time a scene opens, and what `open` returned when that
 * scene closes. `closed` is called whenever there's no scene, at first too.
 * `open` may take its time: `current()` says whether its scene is still the
 * open one. Returns a function that stops all of it.
 */
export function watchScene(
  open: (current: () => boolean) => Promise<(() => void) | void> | (() => void) | void,
  closed?: () => void,
): () => void {
  let turn = 0;
  let told = false;
  let stop: (() => void) | undefined;
  const change = (ready: boolean) => {
    told = true;
    const mine = ++turn;
    const current = () => turn === mine;
    stop?.();
    stop = undefined;
    if (!ready) {
      closed?.();
      return;
    }
    void (async () => {
      const end = (await open(current)) || undefined;
      if (current()) stop = end;
      else end?.();
    })().catch((err) => console.warn("Couldn't follow the scene", err));
  };
  // Listening before asking: a scene that opens in between isn't missed
  const off = OBR.scene.onReadyChange(change);
  void OBR.scene
    .isReady()
    .catch(() => false)
    .then((ready) => {
      if (!told) change(ready);
    });
  return () => {
    told = true;
    turn += 1;
    off();
    stop?.();
    stop = undefined;
  };
}
