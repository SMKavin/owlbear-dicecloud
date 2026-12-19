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
