// Shared formatting helpers for the super-admin panel.

/**
 * A value the server starred out because the company admin hid it from this
 * sub-admin (backend utils/confidential.js). Any string with a "*" counts,
 * so a sum the page built by adding two masked values ("************") is
 * still recognised and never shown as a number.
 */
export function isMasked(v: unknown): boolean {
  return typeof v === "string" && v.includes("*");
}

/** How a hidden amount reads on screen. */
export const MASKED_MONEY = "₹ ******";
/** How a hidden bank or ID detail reads on screen. */
export const MASKED_TEXT = "******";

/**
 * Compact INR formatting using Indian lakh/crore scale.
 * Keeps one decimal so values aren't misleadingly rounded
 * (e.g. ₹1,500 → "₹1.5k", not "₹2k"). Trailing ".0" is stripped.
 */
export function formatINR(amount: number | string | null | undefined): string {
  if (isMasked(amount)) return MASKED_MONEY;
  const n = Number(amount) || 0;
  const sign = n < 0 ? "-" : "";
  const abs = Math.abs(n);
  if (abs >= 10000000) return `${sign}₹${(abs / 10000000).toFixed(1).replace(/\.0$/, "")}Cr`;
  if (abs >= 100000) return `${sign}₹${(abs / 100000).toFixed(1).replace(/\.0$/, "")}L`;
  if (abs >= 1000) return `${sign}₹${(abs / 1000).toFixed(1).replace(/\.0$/, "")}k`;
  return `${sign}₹${abs.toLocaleString("en-IN")}`;
}

/** Full INR amount with grouping, e.g. ₹1,23,456. */
export function formatINRFull(amount: number | string | null | undefined): string {
  if (isMasked(amount)) return MASKED_MONEY;
  return `₹${(Number(amount) || 0).toLocaleString("en-IN")}`;
}
