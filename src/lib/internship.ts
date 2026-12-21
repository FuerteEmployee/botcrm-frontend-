// Interns: a fixed-length placement, with a stipend or unpaid (salary 0).
// Mirrors backend utils/internship.js: the end date is the LAST day, an IST
// 'YYYY-MM-DD'; "ending soon" is the last 14 days. The account is never
// switched off by itself: these labels are how the admin is told.

export const ENDING_SOON_DAYS = 14;

/** Today as an IST 'YYYY-MM-DD'. */
export function istTodayKey(): string {
  return new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
}

const keyMs = (k: string) => Date.parse(`${k}T00:00:00Z`);

/** 'YYYY-MM-DD' plus whole months, clamped to the month's last day, minus one day (so 3 months from 1 Jan ends 31 Mar). */
export function addMonthsKey(startKey: string, months: number): string {
  const [y, m, d] = startKey.split("-").map(Number);
  const target = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  const end = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth(), Math.min(d, last)) - 24 * 3600e3);
  return end.toISOString().slice(0, 10);
}

export function formatDayKey(key: string): string {
  return new Date(`${key}T12:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

export interface InternshipInfo {
  endKey: string | null;
  daysLeft: number | null;
  ended: boolean;
  endingSoon: boolean;
  /** Short label for badges: "Intern", "Ends in 3 days", "Ended 2 days ago". */
  badge: string;
  /** Sentence for the profile. */
  sentence: string;
  tone: "info" | "warning" | "danger";
}

export function internshipInfo(e: { isIntern?: boolean; internshipEndDate?: string | null } | null | undefined, todayKey = istTodayKey()): InternshipInfo | null {
  if (!e?.isIntern) return null;
  const endKey = e.internshipEndDate && /^\d{4}-\d{2}-\d{2}$/.test(e.internshipEndDate) ? e.internshipEndDate : null;
  if (!endKey) {
    return { endKey: null, daysLeft: null, ended: false, endingSoon: false, badge: "Intern", sentence: "Intern. No end date is set.", tone: "warning" };
  }
  const daysLeft = Math.round((keyMs(endKey) - keyMs(todayKey)) / (24 * 3600e3));
  const ended = daysLeft < 0;
  const endingSoon = !ended && daysLeft <= ENDING_SOON_DAYS;
  const when = formatDayKey(endKey);
  if (ended) {
    const ago = -daysLeft;
    return { endKey, daysLeft, ended, endingSoon, tone: "danger",
      badge: `Internship ended ${ago === 1 ? "yesterday" : `${ago} days ago`}`,
      sentence: `The internship ended on ${when}. Extend it, make them a permanent employee, or switch them off.` };
  }
  if (endingSoon) {
    return { endKey, daysLeft, ended, endingSoon, tone: "warning",
      badge: daysLeft === 0 ? "Internship ends today" : `Internship ends in ${daysLeft} day${daysLeft === 1 ? "" : "s"}`,
      sentence: `Intern until ${when} (${daysLeft === 0 ? "today is the last day" : `${daysLeft} day${daysLeft === 1 ? "" : "s"} left`}).` };
  }
  return { endKey, daysLeft, ended, endingSoon, tone: "info", badge: `Intern till ${when}`, sentence: `Intern until ${when}.` };
}

export const INTERN_TONE: Record<InternshipInfo["tone"], string> = {
  info: "bg-sky-500/10 text-sky-700 border-sky-500/20 dark:text-sky-300",
  warning: "bg-amber-500/15 text-amber-800 border-amber-500/30 dark:text-amber-300",
  danger: "bg-destructive/10 text-destructive border-destructive/30",
};
