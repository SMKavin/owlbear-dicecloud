/** "+3", "−2" (with a real minus sign); spaced → "+ 3". */
export function signed(n: number | undefined, spaced = false): string {
  const value = Number(n) || 0;
  if (value >= 0) return spaced ? `+ ${value}` : `+${value}`;
  return spaced ? `− ${Math.abs(value)}` : `−${Math.abs(value)}`;
}

export function ordinal(n: number): string {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

export function capitalize(text: string): string {
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : text;
}

/** Round away float noise such as 2.3000000000000003. */
export function tidyNumber(n: number | undefined, digits = 2): string {
  if (n === undefined || !Number.isFinite(n)) return "";
  const rounded = Math.round(n * 10 ** digits) / 10 ** digits;
  return `${rounded}`;
}

/** "Goblin" → "Goblins", "Harpy" → "Harpies", "Wolf" → "Wolves": enough for creature names. */
export function plural(name: string): string {
  const n = name.trim();
  if (/man$/i.test(n) && !/(?:hu|sha|cai|talis|ger|ro)man$/i.test(n)) return n.replace(/man$/i, (m) => (m[0] === "M" ? "Men" : "men"));
  if (/(?:wolf|elf|dwarf|thief|calf|half)$/i.test(n)) return n.replace(/i?ef$|f$/i, (m) => (m.length > 1 ? "ieves" : "ves"));
  if (/[^aeiou\s]y$/i.test(n)) return n.replace(/y$/i, "ies");
  if (/(?:s|x|z|ch|sh)$/i.test(n)) return `${n}es`;
  return `${n}s`;
}

/** "Web, Mage Armor and Shield". */
export const inWords = (names: readonly string[]): string => (names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : (names[0] ?? ""));

/** Lines one after the other, each with its full stop. */
export const sentences = (lines: readonly string[]): string => lines.map((l) => (/[.!?]$/.test(l) ? l : `${l}.`)).join(" ");
