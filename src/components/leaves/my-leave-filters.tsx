import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn, toISTDateKey } from "@/lib/utils";
import {
  ALL_TYPES, NO_TYPE, addMonths, endKey, filterLeaves, monthLabel, monthOf, monthRange, rangeForPeriod, rangeLabel,
  startKey, typeKeyOf, type DayRange, type LeavePeriod, type LeaveStatusFilter,
} from "@/lib/leave-filter";
import type { Leave, LeaveBalancePeriod } from "@/services/leave-service";
import type { LeaveType } from "@/services/leave-type-service";

const NO_DATES: DayRange = { from: null, to: null };

/**
 * State behind the employee's own leave list: one month at a time by default
 * (this month), or a longer time period, narrowed by type and status.
 *
 * Nothing is remembered between visits. Home used to restore the last month
 * someone had looked at, and they then took old numbers for today's.
 */
export function useMyLeaveFilters(leaves: Leave[], leaveTypes: LeaveType[], leaveYear: LeaveBalancePeriod | null) {
  const [period, setPeriodState] = useState<LeavePeriod>("month");
  // null is "whatever month it is now", so an app left open over the end of a
  // month moves on by itself.
  const [pickedMonth, setPickedMonth] = useState<string | null>(null);
  const [custom, setCustom] = useState<DayRange>(NO_DATES);
  const [status, setStatus] = useState<LeaveStatusFilter>("all");
  const [pickedType, setPickedType] = useState<string>(ALL_TYPES);

  const today = toISTDateKey(new Date());
  const thisMonth = monthOf(today);
  const month = pickedMonth ?? thisMonth;

  // The company's types, plus any on an old request that no longer exists.
  const typeOptions = useMemo(() => {
    const names = new Map(leaveTypes.map((t) => [t._id, t.leaveName]));
    for (const l of leaves) {
      const key = typeKeyOf(l);
      if (!names.has(key)) names.set(key, key === NO_TYPE ? "Other" : l.leaveTypeId.leaveName);
    }
    return [...names].map(([id, name]) => ({ id, name }));
  }, [leaveTypes, leaves]);
  // A type the admin deletes while it is selected must not leave an empty list.
  const typeId = pickedType === ALL_TYPES || typeOptions.some((t) => t.id === pickedType) ? pickedType : ALL_TYPES;

  const range = rangeForPeriod(period, { month, today, custom, leaveYear });
  const { from, to } = range;
  const result = useMemo(
    () => filterLeaves(leaves, { range: { from, to }, typeId, status }),
    [leaves, from, to, typeId, status],
  );

  // A year either way (the server takes leave dates no further out than that),
  // and always as far as the person's own requests go.
  const months = leaves.flatMap((l) => [monthOf(startKey(l)), monthOf(endKey(l))]);
  const firstMonth = [addMonths(thisMonth, -12), ...months].sort()[0];
  const lastMonth = [addMonths(thisMonth, 12), ...months].sort().reverse()[0];

  const setPeriod = (next: LeavePeriod) => {
    // Choosing dates starts from the days already on screen, not two empty boxes.
    if (next === "custom") setCustom(from || to ? { from, to } : monthRange(thisMonth));
    setPeriodState(next);
  };
  const reset = () => {
    setPeriodState("month");
    setPickedMonth(null);
    setStatus("all");
    setPickedType(ALL_TYPES);
  };

  return {
    ...result,
    period, setPeriod,
    month,
    canGoBack: month > firstMonth,
    canGoForward: month < lastMonth,
    moveMonth: (n: number) => {
      const next = addMonths(month, n);
      setPickedMonth(next === thisMonth ? null : next);
    },
    custom,
    // The other end follows, so the first day can never be after the last one.
    setFrom: (v: string) => setCustom((c) => ({ from: v || null, to: v && c.to && c.to < v ? v : c.to })),
    setTo: (v: string) => setCustom((c) => ({ to: v || null, from: v && c.from && c.from > v ? v : c.from })),
    status, setStatus,
    typeId, setTypeId: setPickedType, typeOptions,
    yearName: leaveYear?.type === "financial_year" ? "This financial year" : "This year",
    /** "December 2026" or "1 Oct – 31 Dec 2026". */
    label: period === "month" ? monthLabel(month) : rangeLabel(range),
    isDefault: period === "month" && month === thisMonth && status === "all" && typeId === ALL_TYPES,
    reset,
    showAll: () => { reset(); setPeriodState("all"); },
    showPending: () => { setPeriodState("all"); setStatus("pending"); },
    /** After sending a request: open the month it is in, or it would seem lost. */
    showDay: (dayKey: string) => {
      reset();
      setPickedMonth(monthOf(dayKey) === thisMonth ? null : monthOf(dayKey));
    },
  };
}

export type MyLeaveFiltersState = ReturnType<typeof useMyLeaveFilters>;

const STATUS_BUTTONS: { key: LeaveStatusFilter; label: string; number: string }[] = [
  { key: "all", label: "All", number: "text-slate-800 dark:text-slate-100" },
  { key: "pending", label: "Pending", number: "text-amber-700 dark:text-amber-300" },
  { key: "approved", label: "Approved", number: "text-emerald-700 dark:text-emerald-300" },
  { key: "rejected", label: "Rejected", number: "text-rose-700 dark:text-rose-300" },
];

const fieldLabel = "text-[13px] font-semibold text-slate-600 dark:text-slate-300";
const fieldBox = "h-12 rounded-xl border-slate-200 bg-white px-3 text-[15px] dark:border-slate-800 dark:bg-slate-900";
const arrow =
  "grid h-11 w-11 shrink-0 cursor-pointer place-items-center rounded-xl text-[#501537] transition-all hover:bg-[#501537]/5 " +
  "disabled:cursor-not-allowed disabled:opacity-30 dark:text-[#C0467F] dark:hover:bg-[#7B2453]/10";

export function MyLeaveFilters({ filters: f }: { filters: MyLeaveFiltersState }) {
  return (
    <div className="space-y-3 text-left">
      {/* Same month bar as Home. For a longer period it says which days are
          covered instead, without arrows. */}
      <div className="flex min-h-[60px] items-center justify-between gap-2 rounded-2xl border border-slate-100/50 bg-white px-3 py-2 shadow-xs dark:border-slate-800/20 dark:bg-slate-900">
        {f.period === "month" && (
          <button type="button" aria-label="Previous month" disabled={!f.canGoBack} onClick={() => f.moveMonth(-1)} className={arrow}>
            <ChevronLeft className="h-5 w-5 stroke-[3px]" />
          </button>
        )}
        <h4 data-leave-period aria-live="polite" className="min-w-0 flex-1 text-center text-base font-bold text-slate-800 dark:text-white">
          {f.label}
        </h4>
        {f.period === "month" && (
          <button type="button" aria-label="Next month" disabled={!f.canGoForward} onClick={() => f.moveMonth(1)} className={arrow}>
            <ChevronRight className="h-5 w-5 stroke-[3px]" />
          </button>
        )}
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div className="min-w-0 space-y-1.5">
          <Label htmlFor="leave-filter-period" className={fieldLabel}>Time period</Label>
          <Select value={f.period} onValueChange={(v) => f.setPeriod(v as LeavePeriod)}>
            <SelectTrigger id="leave-filter-period" className={fieldBox}><SelectValue /></SelectTrigger>
            <SelectContent className="rounded-xl">
              <SelectItem value="month" className="py-3 text-base">One month</SelectItem>
              <SelectItem value="three_months" className="py-3 text-base">Last 3 months</SelectItem>
              <SelectItem value="year" className="py-3 text-base">{f.yearName}</SelectItem>
              <SelectItem value="all" className="py-3 text-base">All time</SelectItem>
              <SelectItem value="custom" className="py-3 text-base">Choose dates</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="min-w-0 space-y-1.5">
          <Label htmlFor="leave-filter-type" className={fieldLabel}>Leave type</Label>
          <Select value={f.typeId} onValueChange={f.setTypeId}>
            <SelectTrigger id="leave-filter-type" className={fieldBox}><SelectValue /></SelectTrigger>
            <SelectContent className="max-w-[calc(100vw-1.5rem)] rounded-xl">
              <SelectItem value={ALL_TYPES} className="py-3 text-base">All types</SelectItem>
              {f.typeOptions.map((t) => (
                <SelectItem key={t.id} value={t.id} className="py-3 text-base">{t.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {f.period === "custom" && (
        <div className="grid grid-cols-2 gap-3">
          <div className="min-w-0 space-y-1.5">
            <Label htmlFor="leave-filter-from" className={fieldLabel}>From</Label>
            <Input
              id="leave-filter-from" type="date" value={f.custom.from ?? ""} onChange={(e) => f.setFrom(e.target.value)}
              className={cn(fieldBox, "dark:[color-scheme:dark]")}
            />
          </div>
          <div className="min-w-0 space-y-1.5">
            <Label htmlFor="leave-filter-to" className={fieldLabel}>To</Label>
            <Input
              id="leave-filter-to" type="date" value={f.custom.to ?? ""} onChange={(e) => f.setTo(e.target.value)}
              className={cn(fieldBox, "dark:[color-scheme:dark]")}
            />
          </div>
        </div>
      )}

      <div role="group" aria-label="Show requests by status" className="grid grid-cols-4 gap-2">
        {STATUS_BUTTONS.map((s) => {
          const on = f.status === s.key;
          return (
            <button
              key={s.key}
              type="button"
              aria-pressed={on}
              onClick={() => f.setStatus(s.key)}
              className={cn(
                "flex min-h-[58px] min-w-0 cursor-pointer flex-col items-center justify-center rounded-xl border px-1 py-1.5 transition-colors",
                on
                  ? "border-primary bg-primary/5 ring-1 ring-primary dark:bg-primary/15"
                  : "border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900",
              )}
            >
              <span className={cn("text-lg font-bold leading-tight", s.number)}>{f.counts[s.key]}</span>
              <span className={cn("text-xs font-semibold", on ? "text-slate-800 dark:text-white" : "text-slate-600 dark:text-slate-300")}>{s.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
