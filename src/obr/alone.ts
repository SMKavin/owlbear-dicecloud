/**
 * One of this browser's tabs at a time changes a character, and one thing
 * after the other: they all keep it in the same storage. Don't call it from
 * inside itself for the same character: that would wait for ever.
 */
export function alone<T>(characterId: string, fn: () => Promise<T>): Promise<T> {
  const locks = (globalThis.navigator as Navigator & { locks?: LockManager })?.locks;
  return locks?.request ? (locks.request(`dicecloud-sheets-character:${characterId}`, fn) as Promise<T>) : fn();
}
