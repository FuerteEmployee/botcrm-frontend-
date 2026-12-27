import { toISTDateKey } from "@/lib/utils";
import type { Leave, LeaveBalancePeriod } from "@/services/leave-service";

/**
 * Which of an employee's own leave requests a chosen month, time period, type
 * and status show. Pure, so it can be tested without a browser.
 *
 * Everything compares IST day keys ('YYYY-MM-DD') as text and never builds a
 * Date from one: a phone on another timezone would otherwise put a leave on
 * the 1st into the month before.
 */

/** Inclusive on both ends. null means "no limit on this side". */
export interface DayRange {
  from: string | null;
  to: string | null;
}

export type LeavePeriod = "month" | "three_months" | "year" | "all" | "custom";
export type LeaveStatusFilter = "all" | Leave["status"];

export const ALL_TYPES = "all";
/** Requests whose leave type the admin has since deleted. */
export const NO_TYPE = "none";

const SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const LONG = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];
const pad = (n: number) => String(n).padStart(2, "0");

/** 'YYYY-MM' of a day key. */
export const monthOf = (dayKey: string) => dayKey.slice(0, 7);

/** 'YYYY-MM' moved by n months. */
export function addMonths(month: string, n: number): string {
  const [y, m] = month.split("-").map(Number);
  const index = y * 12 + (m - 1) + n;
  return `${Math.floor(index / 12)}-${pad((index % 12) + 1)}`;
}

export function monthRange(month: string): { from: string; to: string } {
  const [y, m] = month.split("-").map(Number);
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${pad(lastDay)}` };
}

/** "December 2026" */
export function monthLabel(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return `${LONG[m - 1]} ${y}`;
}

const parts = (key: string) => {
  const [y, m, d] = key.split("-").map(Number);
  return { y, day: `${d} ${SHORT[m - 1]}` };
};

/** "1 Oct – 31 Dec 2026", "1 Apr 2026 – 31 Mar 2027", "From 1 Oct 2026", "All dates". */
export function rangeLabel({ from, to }: DayRange): string {
  if (from && to) {
    const a = parts(from);
    const b = parts(to);
    if (from === to) return `${a.day} ${a.y}`;
    return a.y === b.y ? `${a.day} – ${b.day} ${b.y}` : `${a.day} ${a.y} – ${b.day} ${b.y}`;
  }
  if (from) return `From ${parts(from).day} ${parts(from).y}`;
  if (to) return `Up to ${parts(to).day} ${parts(to).y}`;
  return "All dates";
}

/**
 * The days a time period covers.
 *
 * "This year" is the company's own leave year when it has one (the same dates
 * the balance cards above the list are counted over), otherwise January to
 * December.
 */
export function rangeForPeriod(
  period: LeavePeriod,
  ctx: { month: string; today: string; custom: DayRange; leaveYear?: LeaveBalancePeriod | null },
): DayRange {
  switch (period) {
    case "month":
      return monthRange(ctx.month);
    case "three_months": {
      const thisMonth = monthOf(ctx.today);
      return { from: monthRange(addMonths(thisMonth, -2)).from, to: monthRange(thisMonth).to };
    }
    case "year": {
      const own = ctx.leaveYear;
      if (own && own.type !== "lifetime" && own.start && own.end) return { from: own.start, to: own.end };
      const year = ctx.today.slice(0, 4);
      return { from: `${year}-01-01`, to: `${year}-12-31` };
    }
    case "custom":
      return ctx.custom;
    default:
      return { from: null, to: null };
  }
}

export const startKey = (leave: Pick<Leave, "startDate">) => toISTDateKey(leave.startDate);
export const endKey = (leave: Pick<Leave, "endDate">) => toISTDateKey(leave.endDate);

/** True when at least one day of the leave falls in the range, so a leave from
 *  30 Nov to 2 Dec is listed under both months. */
export function leaveInRange(leave: Pick<Leave, "startDate" | "endDate">, range: DayRange): boolean {
  return (!range.to || startKey(leave) <= range.to) && (!range.from || endKey(leave) >= range.from);
}

export const typeKeyOf = (leave: Pick<Leave, "leaveTypeId">) => leave.leaveTypeId?._id ?? NO_TYPE;

/** Anything that is not a decision is still waiting, as the status pill says. */
export const statusOf = (leave: Pick<Leave, "status">): Leave["status"] =>
  leave.status === "approved" || leave.status === "rejected" ? leave.status : "pending";

export interface LeaveFilterResult {
  /** Latest leave date first; the later request first when two start together. */
  visible: Leave[];
  /** Counted after the period and type, so each number is exactly the rows its button shows. */
  counts: Record<LeaveStatusFilter, number>;
  /** Waiting for approval, of the chosen type, but outside the chosen period. */
  pendingOutside: number;
}

export function filterLeaves(
  leaves: Leave[],
  { range, typeId, status }: { range: DayRange; typeId: string; status: LeaveStatusFilter },
): LeaveFilterResult {
  const ofType = leaves.filter((l) => typeId === ALL_TYPES || typeKeyOf(l) === typeId);
  const inRange = ofType.filter((l) => leaveInRange(l, range));
  const counts: LeaveFilterResult["counts"] = { all: inRange.length, pending: 0, approved: 0, rejected: 0 };
  for (const l of inRange) counts[statusOf(l)] += 1;
  const visible = inRange
    .filter((l) => status === "all" || statusOf(l) === status)
    .sort((a, b) => startKey(b).localeCompare(startKey(a)) || String(b.createdAt).localeCompare(String(a.createdAt)));
  const pendingAll = ofType.filter((l) => statusOf(l) === "pending").length;
  return { visible, counts, pendingOutside: pendingAll - counts.pending };
}
