// One employee's month, laid out for checking before payroll.
//
// Every calendar day is listed -- worked, weekly off, holiday, leave, absent --
// with what was stored, what today's rules say, who closed or changed it and
// why a half day is a half day. Requests raised that month, the decisions on
// them and the salary sit underneath, so an admin can check one person and
// then do their salary without opening four other pages.
//
// Data: GET /attendance/employee-month (backend attendance_audit_controller).

import { useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import {
  AlertTriangle, CalendarDays, CheckCircle2, ChevronLeft, ChevronRight, ClipboardList,
  History, IndianRupee, Loader2, Pencil,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { statusClass, statusLabel } from "@/lib/attendance-status";
import { formatINRFull, isMasked } from "@/lib/format";
import { usePermission } from "@/hooks/use-permission";
import { requestErrorMessage } from "@/services/request-error";
import {
  useEmployeeMonth, type DayFlag, type EmployeeMonth, type EmployeeMonthDay,
} from "@/services/attendance-service";
import { AttendanceDaySheet, fmtClock, fmtDay } from "@/components/attendance/attendance-day-sheet";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

const hm = (ms?: number | null) => {
  if (ms == null || !Number.isFinite(ms)) return "—";
  const m = Math.max(0, Math.floor(ms / 60000));
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
};
const days = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
const payWord = (w: number | null) => (w === 1 ? "full day" : w === 0.5 ? "half day" : w === 0 ? "no pay" : "—");

/** Plain words for each fact, with the tone it is shown in. */
const FLAG_META: Partial<Record<DayFlag, { label: string; hint: string; tone: string }>> = {
  rules_differ: { label: "Check pay", hint: "The stored grade pays differently from what the rules give today.", tone: "bg-destructive/10 text-destructive border-destructive/20" },
  auto_exit: { label: "Auto punch-out", hint: "Closed automatically when the phone showed they had left the office.", tone: "bg-rose-500/10 text-rose-600 border-rose-500/20" },
  closed_at_shift_end: { label: "Forgot punch-out", hint: "No punch-out was recorded; the system closed the day at shift end.", tone: "bg-warning/15 text-warning-foreground border-warning/30" },
  admin_edit: { label: "Changed by admin", hint: "A punch time was entered or changed by an admin.", tone: "bg-slate-500/10 text-slate-700 dark:text-slate-300 border-slate-500/20" },
  corrected: { label: "Corrected by request", hint: "Changed after a forgot-to-punch request was approved.", tone: "bg-sky-500/10 text-sky-700 dark:text-sky-300 border-sky-500/20" },
  open: { label: "Not punched out", hint: "The day is still open.", tone: "bg-warning/15 text-warning-foreground border-warning/30" },
  needs_review: { label: "Needs review", hint: "The day could not be graded and waits for a person.", tone: "bg-muted text-muted-foreground border-border" },
  duplicate: { label: "2 rows", hint: "This day has more than one attendance row.", tone: "bg-destructive/10 text-destructive border-destructive/20" },
  request: { label: "Request raised", hint: "A forgot-to-punch request was raised for this day.", tone: "bg-primary/10 text-primary border-primary/20" },
  worked_on_off_day: { label: "Worked on off day", hint: "Punched in on a weekly off or a holiday.", tone: "bg-info/15 text-info border-info/30" },
  late: { label: "Late", hint: "Arrived after the shift's grace time.", tone: "bg-warning/10 text-warning-foreground border-warning/20" },
  wfh: { label: "WFH", hint: "Worked from home.", tone: "bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 border-indigo-500/20" },
  machine: { label: "Machine / face", hint: "At least one punch came from the fingerprint machine or the face kiosk.", tone: "bg-muted text-muted-foreground border-border" },
  sent_late: { label: "Machine sent late", hint: "The machine was offline and sent the punch later.", tone: "bg-sky-500/10 text-sky-700 dark:text-sky-300 border-sky-500/20" },
};
const FLAG_ORDER: DayFlag[] = ["rules_differ", "duplicate", "open", "needs_review", "auto_exit", "closed_at_shift_end", "admin_edit", "corrected", "request", "worked_on_off_day", "late", "wfh", "sent_late", "machine"];
/** Facts that need a person to look before pay. */
const LOOK_FLAGS: DayFlag[] = ["rules_differ", "duplicate", "open", "needs_review", "auto_exit", "closed_at_shift_end", "admin_edit", "corrected", "request"];

type Filter = "all" | "look" | "half" | "absent" | "auto_exit" | "closed_at_shift_end" | "admin_edit" | "corrected" | "rules_differ" | "off";

function needsLook(d: EmployeeMonthDay) {
  return d.flags.some((f) => LOOK_FLAGS.includes(f)) || (d.kind === "absent" && d.leave?.status === "pending");
}

function matches(d: EmployeeMonthDay, f: Filter) {
  switch (f) {
    case "all": return true;
    case "look": return needsLook(d);
    case "half": return d.record?.status === "half-day";
    case "absent": return d.kind === "absent";
    case "off": return d.kind === "weekly_off" || d.kind === "holiday" || d.kind === "leave";
    default: return d.flags.includes(f);
  }
}

/** The badge for the day itself: the stored grade, or what kind of day it is. */
function DayBadge({ d }: { d: EmployeeMonthDay }) {
  const base = "inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-bold whitespace-nowrap";
  if (d.kind === "worked" && d.record) {
    const open = d.flags.includes("open");
    return <span className={cn(base, open ? "bg-blue-500/10 text-blue-600" : statusClass(d.record.status), "capitalize")}>{open ? "On duty" : statusLabel(d.record.status)}</span>;
  }
  if (d.kind === "weekly_off") return <span className={cn(base, "bg-slate-500/10 text-slate-600 dark:text-slate-300")}>Weekly off</span>;
  if (d.kind === "holiday") return <span className={cn(base, "bg-violet-500/10 text-violet-600 dark:text-violet-300")}>Holiday</span>;
  if (d.kind === "leave") return <span className={cn(base, "bg-teal-500/10 text-teal-700 dark:text-teal-300")}>Leave{d.leave?.portion && d.leave.portion !== "full" ? " (half)" : ""}</span>;
  if (d.kind === "absent") return <span className={cn(base, "bg-destructive/10 text-destructive")}>Absent</span>;
  if (d.kind === "not_joined") return <span className={cn(base, "bg-muted text-muted-foreground")}>Before joining</span>;
  if (d.kind === "today") return <span className={cn(base, "bg-muted text-muted-foreground")}>Today · no punch yet</span>;
  return <span className={cn(base, "bg-muted/60 text-muted-foreground/70")}>Upcoming</span>;
}

function FlagChips({ d, max }: { d: EmployeeMonthDay; max?: number }) {
  const shown = FLAG_ORDER.filter((f) => d.flags.includes(f) && FLAG_META[f]);
  const list = max ? shown.slice(0, max) : shown;
  return (
    <>
      {list.map((f) => {
        const m = FLAG_META[f]!;
        const label = f === "rules_differ" && d.expected
          ? `Rules say ${payWord(d.payByRules)}`
          : m.label;
        return (
          <span key={f} title={m.hint} className={cn("inline-flex items-center rounded-full border px-1.5 py-0 text-[10px] font-bold whitespace-nowrap", m.tone)}>
            {label}
          </span>
        );
      })}
      {max && shown.length > max && <span className="text-[10px] font-bold text-muted-foreground">+{shown.length - max}</span>}
    </>
  );
}

/** One line under the day: why it is graded as it is, or what kind of off day. */
function dayNote(d: EmployeeMonthDay): string | null {
  if (d.kind === "holiday") return d.holiday;
  if (d.kind === "leave" && d.leave) return `${d.leave.type || "Leave"} · approved`;
  if (d.kind === "absent" && d.leave) return `${d.leave.type || "Leave"} requested · ${d.leave.status} (not paid until approved)`;
  if (d.kind === "weekly_off") return null;
  if (d.record?.status === "half-day" || d.expected?.status === "half-day") {
    const r = d.expected?.reasons?.filter((x) => !/^Late punch-in for shift/.test(x) || d.expected!.reasons.length === 1);
    if (r && r.length) return `Why half day: ${r.join("; ")}`;
  }
  if (d.flags.includes("auto_exit")) return "Closed by auto punch-out";
  if (d.flags.includes("closed_at_shift_end")) return "Closed at shift end by the system (no punch-out)";
  return null;
}

function weeklyOffLine(m: EmployeeMonth) {
  const words = (list: { day: string; weeks: number[] }[]) =>
    list.length ? list.map((w) => (w.weeks?.length ? `${w.day} (weeks ${w.weeks.join(", ")})` : w.day)).join(", ") : "company work days";
  const now = words(m.employee.weeklyOffs);
  const hist = [...(m.employee.weeklyOffHistory || [])].sort((a, b) => a.until.localeCompare(b.until));
  if (!hist.length) return `Weekly off: ${now}`;
  const parts = hist.map((h) => `${words(h.weeklyHolidays)} before ${fmtDay(h.until)}`);
  return `Weekly off: ${now} (${parts.join("; ")})`;
}

export function AttendanceMonth({
  employeeId,
  month,
  onMonthChange,
}: {
  employeeId: string;
  /** "YYYY-MM" */
  month: string;
  onMonthChange: (month: string) => void;
}) {
  const [y, mo] = month.split("-").map(Number);
  const { data, isLoading, isFetching, error } = useEmployeeMonth(employeeId, y, mo);
  const { can } = usePermission();
  const [filter, setFilter] = useState<Filter>("all");
  const [openDay, setOpenDay] = useState<EmployeeMonthDay | null>(null);

  const now = new Date();
  const thisMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const shift = (delta: number) => {
    const d = new Date(y, mo - 1 + delta, 1);
    onMonthChange(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`);
  };

  const counts = useMemo(() => {
    const out: Record<Filter, number> = { all: 0, look: 0, half: 0, absent: 0, auto_exit: 0, closed_at_shift_end: 0, admin_edit: 0, corrected: 0, rules_differ: 0, off: 0 };
    for (const d of data?.days ?? []) for (const k of Object.keys(out) as Filter[]) if (matches(d, k)) out[k]++;
    return out;
  }, [data]);
  const rows = useMemo(() => (data?.days ?? []).filter((d) => matches(d, filter)), [data, filter]);

  const t = data?.totals;
  const salary = data?.salary;
  const salaryDiffers = !!salary?.stored && !!salary.now && salary.now.payableDays != null
    && !isMasked(salary.stored.netSalary)
    && (salary.stored.payableDays !== salary.now.payableDays || Math.round(salary.stored.netSalary) !== Math.round(salary.now.netSalary ?? 0));

  const chips: { id: Filter; label: string }[] = [
    { id: "all", label: "All days" },
    { id: "look", label: "Needs a look" },
    { id: "half", label: "Half days" },
    { id: "absent", label: "Absent" },
    { id: "off", label: "Weekly off, holidays & leave" },
    { id: "auto_exit", label: "Auto punch-out" },
    { id: "closed_at_shift_end", label: "Forgot punch-out" },
    { id: "admin_edit", label: "Changed by admin" },
    { id: "corrected", label: "Corrected" },
    { id: "rules_differ", label: "Check pay" },
  ];

  return (
    <div className="space-y-5">
      {/* Month picker */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Button variant="outline" size="icon" className="h-10 w-10 rounded-xl" onClick={() => shift(-1)} aria-label="Previous month">
            <ChevronLeft className="h-5 w-5" />
          </Button>
          <div className="min-w-[150px] text-center">
            <p className="text-base font-bold">{MONTHS[mo - 1]} {y}</p>
            {isFetching && <p className="text-[11px] text-muted-foreground flex items-center justify-center gap-1"><Loader2 className="h-3 w-3 animate-spin" /> Loading</p>}
          </div>
          <Button variant="outline" size="icon" className="h-10 w-10 rounded-xl" onClick={() => shift(1)} disabled={month >= thisMonth} aria-label="Next month">
            <ChevronRight className="h-5 w-5" />
          </Button>
        </div>
        {data && (
          <div className="text-[12px] text-muted-foreground text-right">
            <p>{data.employee.shift ? `${data.employee.shift.name} · ${data.employee.shift.startTime}–${data.employee.shift.endTime}` : "No shift assigned"}</p>
            <p>{weeklyOffLine(data)}</p>
          </div>
        )}
      </div>

      {error && !data && (
        <Card className="border-destructive/30"><CardContent className="p-6 text-sm text-destructive">{requestErrorMessage(error, "Could not load this month.") || "Could not load this month."}</CardContent></Card>
      )}
      {isLoading && !data && (
        <Card><CardContent className="p-10 text-center text-sm text-muted-foreground">Loading the month…</CardContent></Card>
      )}

      {data && t && (
        <>
          {/* Totals: the same buckets payroll uses */}
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3">
            {[
              { label: "Present", value: t.present + t.late, hint: t.late ? `${t.late} marked late` : undefined, tone: "text-success" },
              { label: "WFH", value: t.wfh, tone: "text-info" },
              { label: "Half days", value: t.halfDay, tone: "text-warning-foreground" },
              { label: "Absent", value: t.absent, hint: t.leavePending ? `${t.leavePending} with leave pending` : undefined, tone: "text-destructive" },
              { label: "Leave", value: t.leave, tone: "text-teal-600" },
              { label: "Weekly off", value: t.weeklyOff, tone: "text-slate-600 dark:text-slate-300" },
              { label: "Holidays", value: t.holiday, tone: "text-violet-600" },
              { label: "Hours worked", value: hm(t.workedMs), tone: "text-primary" },
            ].map((c) => (
              <Card key={c.label} className="border-border/50 shadow-none">
                <CardContent className="p-3">
                  <p className="text-[11px] font-semibold text-muted-foreground">{c.label}</p>
                  <p className={cn("text-xl font-bold tracking-tight", c.tone)}>{c.value}</p>
                  {c.hint && <p className="text-[10px] text-muted-foreground">{c.hint}</p>}
                </CardContent>
              </Card>
            ))}
          </div>

          {/* Salary for the month, stored vs now */}
          {salary && (
            <Card className={cn("shadow-none", salaryDiffers ? "border-warning/50" : "border-border/50")}>
              <CardContent className="p-4 flex flex-col md:flex-row md:items-center gap-3 justify-between">
                <div className="flex items-start gap-3">
                  <div className="h-9 w-9 rounded-xl bg-success/10 text-success flex items-center justify-center shrink-0"><IndianRupee className="h-4 w-4" /></div>
                  <div className="text-[13px] space-y-0.5">
                    <p className="font-bold">Salary for {MONTHS[mo - 1]} {y} <span className="font-normal text-muted-foreground">· {formatINRFull(salary.monthlySalary)} a month{salary.employmentType !== "monthly" ? ` (${salary.employmentType})` : ""}</span></p>
                    {salary.stored ? (
                      <p>Payslip: <b>{days(salary.stored.payableDays)} days · {formatINRFull(salary.stored.netSalary)}</b> <span className="text-muted-foreground">({salary.stored.status}, updated {fmtDay(salary.stored.updatedAt)} {fmtClock(salary.stored.updatedAt)})</span></p>
                    ) : (
                      <p className="text-muted-foreground">No payslip generated for this month yet.</p>
                    )}
                    {salary.now?.error ? (
                      <p className="text-destructive">Could not recalculate: {salary.now.error}</p>
                    ) : salary.now?.payableDays != null && (
                      <p>By today's attendance: <b>{days(salary.now.payableDays)} days · {formatINRFull(salary.now.netSalary ?? 0)}</b></p>
                    )}
                    {salaryDiffers && (
                      <p className="text-warning-foreground font-semibold flex items-center gap-1"><AlertTriangle className="h-3.5 w-3.5" /> The payslip is out of date. Generate it again on the Salary page after checking the days below.</p>
                    )}
                    {salary.stored && !salaryDiffers && salary.now?.payableDays != null && (
                      <p className="text-success font-semibold flex items-center gap-1"><CheckCircle2 className="h-3.5 w-3.5" /> Payslip matches the attendance.</p>
                    )}
                  </div>
                </div>
                {can("salary", "view") && (
                  <Button asChild variant="outline" className="h-10 rounded-xl shrink-0">
                    <Link to="/salary">Open Salary page</Link>
                  </Button>
                )}
              </CardContent>
            </Card>
          )}

          {/* Filters: each count is exactly the rows it shows */}
          <div className="flex flex-wrap gap-2">
            {chips.filter((c) => c.id === "all" || c.id === filter || counts[c.id] > 0).map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => setFilter(c.id)}
                className={cn(
                  "h-9 rounded-full border px-3 text-[12px] font-semibold transition-colors",
                  filter === c.id ? "bg-primary text-primary-foreground border-primary" : "bg-card hover:bg-muted border-border/60",
                  c.id === "look" && filter !== c.id && counts.look > 0 && "border-warning/50 text-warning-foreground",
                )}
              >
                {c.label} <span className="opacity-70">{counts[c.id]}</span>
              </button>
            ))}
          </div>

          {/* Every day */}
          <Card className="shadow-none border-border/50 overflow-hidden">
            <CardHeader className="py-3 px-4 border-b border-border/40 bg-muted/20">
              <CardTitle className="text-sm font-bold flex items-center gap-2"><CalendarDays className="h-4 w-4 text-primary" /> Day by day</CardTitle>
              <p className="text-[11px] text-muted-foreground">Tap a worked day for photos, sessions, locations and why it is graded so. {data.rulesNote}</p>
            </CardHeader>
            <div className="divide-y divide-border/40" data-day-list>
              {rows.length === 0 && <p className="p-6 text-center text-sm text-muted-foreground">No days match this filter.</p>}
              {rows.map((d) => {
                const r = d.record;
                const [, , dd] = d.dayKey.split("-");
                const clickable = !!r;
                const note = dayNote(d);
                const quiet = d.kind === "weekly_off" || d.kind === "upcoming" || d.kind === "not_joined";
                return (
                  <div
                    key={d.dayKey}
                    data-day={d.dayKey}
                    role={clickable ? "button" : undefined}
                    tabIndex={clickable ? 0 : undefined}
                    onClick={clickable ? () => setOpenDay(d) : undefined}
                    onKeyDown={clickable ? (e) => { if (e.key === "Enter") setOpenDay(d); } : undefined}
                    className={cn(
                      "flex items-start gap-3 px-4 py-3",
                      clickable && "cursor-pointer hover:bg-primary/5",
                      quiet && "bg-muted/20",
                      needsLook(d) && "border-l-4 border-l-warning",
                    )}
                  >
                    <div className="w-11 shrink-0 text-center">
                      <p className={cn("text-lg font-bold leading-none", quiet && "text-muted-foreground")}>{Number(dd)}</p>
                      <p className="text-[10px] font-semibold uppercase text-muted-foreground">{d.weekday.slice(0, 3)}</p>
                    </div>
                    <div className="flex-1 min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <DayBadge d={d} />
                        {d.kind === "holiday" && d.holiday && <span className="text-[12px] font-semibold text-violet-700 dark:text-violet-300">{d.holiday}</span>}
                        <FlagChips d={d} />
                      </div>
                      {r?.punchIn && (
                        <p className="text-[12px] text-foreground/80 font-mono">
                          {fmtClock(r.punchIn)} → {r.punchOut ? fmtClock(r.punchOut) : "not out"}
                          {(r.shifts?.length ?? 0) > 1 && <span className="font-sans text-muted-foreground"> · {r.shifts!.length} sessions</span>}
                          {r.lunchInTime && <span className="font-sans text-muted-foreground"> · lunch {fmtClock(r.lunchInTime)}–{r.lunchOutTime ? fmtClock(r.lunchOutTime) : "…"}</span>}
                        </p>
                      )}
                      {note && <p className="text-[11px] text-muted-foreground leading-snug">{note}</p>}
                    </div>
                    {r?.punchIn && (
                      <div className="text-right shrink-0">
                        <p className="text-[13px] font-bold">{hm(r.totalWorkMs)}</p>
                        {d.expected?.requiredMs != null && <p className="text-[10px] text-muted-foreground">needs {hm(d.expected.requiredMs)}</p>}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </Card>

          {/* Requests and decisions */}
          <RequestsCard data={data} />
          <AdminActionsCard data={data} />
        </>
      )}

      <AttendanceDaySheet record={openDay?.record ?? null} onClose={() => setOpenDay(null)}>
        {openDay && <DayCheck d={openDay} data={data} />}
      </AttendanceDaySheet>
    </div>
  );
}

/** Inside the day sheet: rules vs stored, requests and admin changes for that day. */
function DayCheck({ d, data }: { d: EmployeeMonthDay; data?: EmployeeMonth }) {
  const corrections = data?.requests.corrections.filter((c) => c.dayKey === d.dayKey) ?? [];
  const r = d.record!;
  return (
    <div className="space-y-4">
      <Card className="p-4 rounded-2xl shadow-none border-border/40 space-y-2">
        <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground/60">Checked against the rules</p>
        {d.expected ? (
          <>
            <p className="text-[13px]">
              Stored: <b>{statusLabel(r.status)}</b> ({payWord(d.payNow)}) · Rules now: <b>{statusLabel(d.expected.status)}</b> ({payWord(d.payByRules)})
            </p>
            <p className="text-[12px] text-muted-foreground">Worked {hm(d.expected.workedMs)}{d.expected.requiredMs != null ? ` of ${hm(d.expected.requiredMs)} needed for a full day` : ""}</p>
            {d.expected.reasons.length > 0 && (
              <ul className="text-[12px] list-disc pl-4 space-y-0.5">{d.expected.reasons.map((x) => <li key={x}>{x}</li>)}</ul>
            )}
            {d.flags.includes("rules_differ") ? (
              <p className="text-[12px] font-semibold text-destructive flex items-center gap-1"><AlertTriangle className="h-3.5 w-3.5" /> Pay differs. If the shift settings were different on this day, the stored grade may be right; otherwise correct the day on the Attendance page.</p>
            ) : (
              <p className="text-[12px] font-semibold text-success flex items-center gap-1"><CheckCircle2 className="h-3.5 w-3.5" /> Stored grade pays the same as the rules.</p>
            )}
          </>
        ) : (
          <p className="text-[12px] text-muted-foreground">{d.flags.includes("open") ? "Still open, so not graded yet." : "No punch-in, nothing to grade."}</p>
        )}
      </Card>

      {corrections.length > 0 && (
        <Card className="p-4 rounded-2xl shadow-none border-border/40 space-y-2">
          <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground/60">Requests for this day</p>
          {corrections.map((c) => <CorrectionLine key={c._id} c={c} />)}
        </Card>
      )}

      {(d.adminActions.length > 0 || d.events.some((e) => e.source === "admin" || e.source === "system")) && (
        <Card className="p-4 rounded-2xl shadow-none border-border/40 space-y-2">
          <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground/60">Changes not made by the employee</p>
          {d.events.filter((e) => e.source === "admin" || e.source === "system").map((e, i) => (
            <p key={`e${i}`} className="text-[12px]">
              <b>{e.source === "admin" ? "Admin" : "System"}</b> {e.type.replace(/-/g, " ")} at {fmtClock(e.at)}
              {e.closeReason === "shift_end" ? " (closed at shift end)" : e.closeReason === "auto_geofence" ? " (auto punch-out)" : ""}
            </p>
          ))}
          {d.adminActions.map((a, i) => <ActionLine key={`a${i}`} a={a} />)}
        </Card>
      )}

      <Button asChild variant="outline" className="w-full h-10 rounded-xl">
        <Link to="/attendance" search={{ date: d.dayKey, q: r.employeeId?.name }}>
          <Pencil className="h-4 w-4 mr-2" /> Open this day on the Attendance page to edit
        </Link>
      </Button>
    </div>
  );
}

function CorrectionLine({ c }: { c: EmployeeMonth["requests"]["corrections"][number] }) {
  const asked = [
    c.requestedPunchIn && `punch-in ${fmtClock(c.requestedPunchIn)}`,
    c.requestedPunchOut && `punch-out ${fmtClock(c.requestedPunchOut)}`,
    c.requestedLunchInTime && `lunch start ${fmtClock(c.requestedLunchInTime)}`,
    c.requestedLunchOutTime && `lunch end ${fmtClock(c.requestedLunchOutTime)}`,
  ].filter(Boolean).join(", ");
  const tone = c.status === "approved" ? "text-success" : c.status === "rejected" ? "text-destructive" : "text-warning-foreground";
  return (
    <div className="text-[12px] leading-snug">
      <p>
        <b>{fmtDay(c.dayKey)}</b>: asked for {asked || "a correction"}
        {c.submittedBy && c.submittedBy.role !== "employee" ? ` (filed by ${c.submittedBy.name})` : ""}
        {" · "}<span className={cn("font-bold capitalize", tone)}>{c.status}</span>
        {c.reviewedBy && ` by ${c.reviewedBy.name}`}{c.reviewedAt && ` on ${fmtDay(c.reviewedAt)}`}
      </p>
      {c.reason && <p className="text-muted-foreground">Reason: {c.reason}</p>}
      {c.adminRemark && <p className="text-muted-foreground">Admin: {c.adminRemark}</p>}
    </div>
  );
}

function ActionLine({ a }: { a: EmployeeMonth["adminActions"][number] }) {
  return (
    <div className="text-[12px] leading-snug">
      <p><b>{a.by || "Someone"}</b>{a.role ? ` (${a.role})` : ""}: {a.label}{a.dayKey ? ` for ${fmtDay(a.dayKey)}` : ""} <span className="text-muted-foreground">· {fmtDay(a.at)} {fmtClock(a.at)}</span></p>
      {a.changes.slice(0, 6).map((ch, i) => (
        <p key={i} className="text-muted-foreground">{ch.field}: {ch.from ?? "—"} → {ch.to ?? "—"}</p>
      ))}
    </div>
  );
}

function RequestsCard({ data }: { data: EmployeeMonth }) {
  const { corrections, tickets, leaves } = data.requests;
  const helpdesk = tickets.filter((t) => !t.correction);
  const total = corrections.length + helpdesk.length + leaves.length;
  const leaveTone = (s: string) => (s === "approved" ? "text-success" : s === "rejected" ? "text-destructive" : "text-warning-foreground");
  return (
    <Card className="shadow-none border-border/50">
      <CardHeader className="py-3 px-4 border-b border-border/40 bg-muted/20">
        <CardTitle className="text-sm font-bold flex items-center gap-2"><ClipboardList className="h-4 w-4 text-primary" /> Requests this month ({total})</CardTitle>
      </CardHeader>
      <CardContent className="p-4 space-y-4">
        {total === 0 && <p className="text-sm text-muted-foreground">No forgot-to-punch requests, leaves or tickets this month.</p>}
        {corrections.length > 0 && (
          <div className="space-y-2">
            <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Forgot to punch / corrections</p>
            {corrections.map((c) => <CorrectionLine key={c._id} c={c} />)}
          </div>
        )}
        {leaves.length > 0 && (
          <div className="space-y-2">
            <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Leave</p>
            {leaves.map((l) => (
              <div key={l._id} className="text-[12px] leading-snug">
                <p>
                  <b>{fmtDay(l.startKey)}{l.endKey !== l.startKey ? ` – ${fmtDay(l.endKey)}` : ""}</b> · {l.type || "Leave"}{l.portion !== "full" ? " (half day)" : ""}
                  {" · "}<span className={cn("font-bold capitalize", leaveTone(l.status))}>{l.status}</span>
                  {l.status === "pending" && <span className="text-muted-foreground"> (paid as absent until approved)</span>}
                </p>
                {l.reason && <p className="text-muted-foreground">Reason: {l.reason}</p>}
                {l.adminRemark && <p className="text-muted-foreground">Admin: {l.adminRemark}</p>}
              </div>
            ))}
          </div>
        )}
        {helpdesk.length > 0 && (
          <div className="space-y-2">
            <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Tickets</p>
            {helpdesk.map((tk) => (
              <div key={tk._id} className="text-[12px] leading-snug">
                <p><b>{fmtDay(tk.createdAt)}</b> · {tk.type} · <span className="font-bold capitalize">{tk.status}</span></p>
                {tk.reason && <p className="text-muted-foreground line-clamp-2">{tk.reason}</p>}
                {tk.adminRemark && <p className="text-muted-foreground">Admin: {tk.adminRemark}</p>}
              </div>
            ))}
          </div>
        )}
        {(corrections.some((c) => c.status === "pending") || leaves.some((l) => l.status === "pending")) && (
          <div className="flex flex-wrap gap-2 pt-1">
            {corrections.some((c) => c.status === "pending") && (
              <Button asChild size="sm" variant="outline" className="rounded-xl"><Link to="/tickets">Decide corrections on Tickets</Link></Button>
            )}
            {leaves.some((l) => l.status === "pending") && (
              <Button asChild size="sm" variant="outline" className="rounded-xl"><Link to="/leaves">Decide leave on Leaves</Link></Button>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function AdminActionsCard({ data }: { data: EmployeeMonth }) {
  const list = data.adminActions;
  return (
    <Card className="shadow-none border-border/50">
      <CardHeader className="py-3 px-4 border-b border-border/40 bg-muted/20">
        <CardTitle className="text-sm font-bold flex items-center gap-2"><History className="h-4 w-4 text-primary" /> Admin actions this month ({list.length})</CardTitle>
        <p className="text-[11px] text-muted-foreground">Approvals, edits and decisions on this employee, with who did them. Recorded since 17 Dec 2026.</p>
      </CardHeader>
      <CardContent className="p-4 space-y-2.5">
        {list.length === 0 ? <p className="text-sm text-muted-foreground">None recorded.</p> : list.map((a, i) => <ActionLine key={i} a={a} />)}
      </CardContent>
    </Card>
  );
}
