// The one-day detail sheet: photos, punches, every session with the channel
// that recorded each end, raw machine taps, why the day is a half day, the
// auto punch-out evidence. Shared by the Attendance page and the employee
// page's month view, so both explain a day with the same words and numbers.

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, Fingerprint, Home, ListChecks, MapPin, Pencil, ScanFace, ShieldAlert, Smartphone } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { apiClient } from "@/lib/api-client";
import { cn, toISTDateKey } from "@/lib/utils";
import { statusClass, statusLabel } from "@/lib/attendance-status";
import { usePunchLog, type AttendanceRecord, type AttendanceSession, type PunchLogTap } from "@/services/attendance-service";
import { useShiftService } from "@/services/shift-service";
import {
  AutoPunchOutCard,
  DayStatsRow,
  GeofenceExitBanner,
  InsideFenceNote,
  SessionTimeline,
  ShiftRequirementCard,
  WhyHalfDay,
} from "@/components/attendance/day-detail-blocks";

const TAP_LABELS: Record<string, string> = {
  "punch-in": "Punch in",
  "lunch-in": "Lunch break starts",
  "lunch-out": "Back from lunch",
  "punch-out": "Punch out",
};

const IST_TZ = "Asia/Kolkata";
/** "09:31 AM" for a real instant, in IST. "" when there is none. */
export function fmtClock(value?: string | null): string {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString("en-US", { timeZone: IST_TZ, hour: "2-digit", minute: "2-digit", hour12: true });
}

/** "25 Sep 2026" for a real instant (or a YYYY-MM-DD key), in IST. */
export function fmtDay(value?: string | null): string {
  if (!value) return "";
  const d = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T12:00:00+05:30`) : new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-GB", { timeZone: IST_TZ, day: "numeric", month: "short", year: "numeric" });
}

export function RawTapList({ taps, isLoading }: { taps: PunchLogTap[]; isLoading: boolean }) {
  const counted = taps.filter((t) => !t.discarded);

  return (
    <Card className="p-4 bg-muted/20 border-border/40 rounded-2xl shadow-none space-y-3">
      <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground/60 flex items-center gap-1.5">
        <Fingerprint className="h-3 w-3" /> Device Taps ({counted.length}
        {taps.length !== counted.length ? ` + ${taps.length - counted.length} ignored` : ""})
      </p>

      {isLoading ? (
        <p className="text-[12px] text-muted-foreground">Loading taps…</p>
      ) : taps.length === 0 ? (
        <p className="text-[12px] text-muted-foreground">
          No raw taps recorded for this day. Records created before tap logging was enabled only
          store the derived punch times.
        </p>
      ) : (
        <div className="space-y-1.5">
          {taps.map((t) => (
            <div
              key={t._id}
              className={cn(
                "flex items-center justify-between gap-3 rounded-lg px-3 py-1.5 border text-[12px]",
                t.discarded
                  ? "bg-background/30 border-border/30 opacity-60"
                  : "bg-background/60 border-border/40",
              )}
            >
              <span className={cn("font-mono font-bold", t.discarded && "line-through")}>
                {fmtClock(t.deviceTime)}
              </span>
              <span className="flex-1 text-right font-sans text-[10px] font-bold uppercase tracking-wider">
                {t.discarded ? (
                  <span className="text-muted-foreground">
                    {t.discardReason === "debounced" ? "Ignored — double tap" : `Ignored — ${t.discardReason}`}
                  </span>
                ) : t.derivedAction ? (
                  <span className="text-primary">{TAP_LABELS[t.derivedAction] ?? t.derivedAction}</span>
                ) : (
                  <span className="text-muted-foreground/60">Extra tap</span>
                )}
              </span>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

export function WfhMark({ record, size = "sm", statusSaysWfh = false }: { record: { isWFH?: boolean }; size?: "sm" | "md"; statusSaysWfh?: boolean }) {
  // The status badge already reads "WFH" on a full remote day; a second chip
  // beside it said the same thing twice (owner, 17 Dec 2026).
  if (!record?.isWFH || statusSaysWfh) return null;
  return (
    <Badge
      variant="outline"
      title="Worked from home — branch distance not checked, and exempt from auto punch-out for this day."
      className={cn(
        "border-transparent bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 font-bold rounded-full inline-flex items-center gap-1",
        size === "md" ? "text-[10px] px-2.5 py-1" : "text-[9px] px-1.5 py-0"
      )}
    >
      <Home className={size === "md" ? "h-3 w-3" : "h-2.5 w-2.5"} />
      WFH
    </Badge>
  );
}

// Next to a punch-out a machine or the face kiosk recorded today: shown, but
// not yet final, because a device cannot tell a lunch exit from going home.
export function ProvisionalOutTag() {
  return (
    <Badge
      variant="outline"
      title="Recorded by a machine or the face kiosk, which cannot tell a lunch break from leaving for the day. It becomes final when the day ends, or is replaced if they punch in again."
      className="ml-1.5 align-middle border-transparent bg-warning/15 text-warning-foreground font-bold rounded-full text-[9px] px-1.5 py-0 font-sans"
    >
      may be lunch
    </Badge>
  );
}

const SOURCE_META: Record<string, { icon: typeof ScanFace; label: string }> = {
  lens: { icon: ScanFace, label: "Lens (camera)" },
  biometric: { icon: Fingerprint, label: "Biometric device" },
  app: { icon: Smartphone, label: "Phone app" },
};

export function AttendanceDaySheet({
  record,
  onClose,
  canEdit = false,
  onEdit,
  onRevert,
  children,
}: {
  record: AttendanceRecord | null;
  onClose: () => void;
  canEdit?: boolean;
  /** Opens the punch-time editor. Without it the sheet shows no Edit button. */
  onEdit?: (record: AttendanceRecord) => void;
  /** Starts "undo this auto punch-out". Without it the card shows no Undo. */
  onRevert?: (record: AttendanceRecord) => void;
  /** Extra blocks for the caller, shown after the remarks. */
  children?: ReactNode;
}) {
  const todayStr = toISTDateKey(new Date());
  const isToday = (dateStr?: string) => !!dateStr && toISTDateKey(dateStr) === todayStr;
  const { shifts } = useShiftService();
  const { data: appSettings } = useQuery({
    queryKey: ["settings"],
    queryFn: async () => (await apiClient.get("/settings")).data,
  });
  const maxLunchMinutes = appSettings?.attendance?.maxLunch ?? 90;
  const [showAllSessions, setShowAllSessions] = useState(false);
  // Which session's auto punch-out is expanded. Null = none picked yet.
  const [focusedExit, setFocusedExit] = useState<number | null>(null);
  // A newly opened day starts folded.
  useEffect(() => { setShowAllSessions(false); setFocusedExit(null); }, [record?._id]);

  // Raw device taps for the open day. Keyed off taps existing, not the
  // record's `source` (which only says which channel CREATED the day).
  const { taps: detailTaps, isLoading: detailTapsLoading } = usePunchLog(
    record?.employeeId?._id,
    record ? toISTDateKey(new Date(record.date)) : undefined,
    !!record,
  );

  const getDisplayStatus = (t: AttendanceRecord) =>
    t.punchIn && (!t.punchOut || (t.punchOutIsProvisional && isToday(t.date))) ? "on-duty" : t.status;
  const getDisplayPunchOut = (t: AttendanceRecord) => t.punchOut;
  const inPhoto = (t: AttendanceRecord) => (t.status === "absent" || !t.punchIn ? undefined : t.punchInPhoto);
  const outPhoto = (t: AttendanceRecord) => (t.status === "absent" || !t.punchOut ? undefined : t.punchOutPhoto);
  const isProvisionalOut = (t: AttendanceRecord) => !!t.punchOut && !!t.punchOutIsProvisional && isToday(t.date);
  const getDisplayLunchIn = (t: AttendanceRecord) => t.lunchInTime;
  const getDisplayLunchOut = (t: AttendanceRecord) => t.lunchOutTime;
  const getSourceMeta = (t: AttendanceRecord) => SOURCE_META[t.source || "app"] ?? SOURCE_META.app;

  const detail = useMemo(() => {
    if (!record) return null;
    // Session 1 is ALSO the root punchIn/punchOut; shifts[] wins when populated.
    const sessions: AttendanceSession[] =
      record.shifts && record.shifts.length > 0
        ? record.shifts
        : record.punchIn
          ? [{ punchIn: record.punchIn, punchOut: record.punchOut, punchInSource: record.source }]
          : [];
    const shiftRef = record.employeeId?.shiftId;
    const shift = shiftRef
      ? shifts.find((sh) => sh._id === (typeof shiftRef === "string" ? shiftRef : shiftRef._id)) || shiftRef
      : null;
    return {
      sessions,
      shift,
      lunchMins: Number(appSettings?.attendance?.minLunch ?? 30),
      graceMins: Number(appSettings?.attendance?.lateGrace ?? 0),
    };
  }, [record, shifts, appSettings]);

  return (
    <Sheet open={!!record} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="sm:max-w-lg w-full p-0 border-l border-border/40">
        {record && (
          <div className="h-full flex flex-col">
            <SheetHeader className="p-6 pb-4 pr-12 border-b border-border/40">
              <div className="flex items-center justify-between mb-2">
                <div className="flex items-center gap-2">
                  <Badge
                    variant="outline"
                    className={cn(
                      "capitalize text-[10px] font-black px-3 py-1 rounded-full border-transparent",
                      getDisplayStatus(record) === "on-duty" ? "bg-blue-500/10 text-blue-600" :
                        statusClass(record.status)
                    )}
                  >
                    {getDisplayStatus(record) === "on-duty" ? "On Duty" : statusLabel(record.status)}
                  </Badge>
                  <WfhMark record={record} size="md" statusSaysWfh={getDisplayStatus(record) !== "on-duty" && record.status === "wfh"} />
                  {(() => {
                    const { icon: SourceIcon, label } = getSourceMeta(record);
                    return (
                      <span title={label} className="text-muted-foreground/60">
                        <SourceIcon className="h-4 w-4" />
                      </span>
                    );
                  })()}
                  {detailTaps.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowAllSessions((v) => !v)}
                      className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-widest text-primary/80 hover:text-primary bg-primary/5 hover:bg-primary/10 border border-primary/20 rounded-full px-2.5 py-1 transition-colors"
                    >
                      <ListChecks className="h-3 w-3" />
                      Raw Taps
                      <ChevronDown className={`h-3 w-3 transition-transform ${showAllSessions ? "rotate-180" : ""}`} />
                    </button>
                  )}
                </div>
                <span className="text-[11px] text-muted-foreground font-medium">{fmtDay(record.date)}</span>
              </div>
              <SheetTitle className="text-xl font-black tracking-tight">{record.employeeId?.name}</SheetTitle>
              <SheetDescription className="text-sm font-medium">{record.employeeId?.phone}</SheetDescription>
            </SheetHeader>
            <div className="flex-1 overflow-y-auto p-6 space-y-6">
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-2">
                  <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground/60">Punch In</p>
                  <div className="h-28 rounded-xl overflow-hidden bg-muted/30 border border-border/40 flex items-center justify-center">
                    {inPhoto(record) ? (
                      <img src={inPhoto(record)} alt="Punch in selfie" className="h-full w-full object-cover" />
                    ) : (
                      <span className="text-[11px] text-muted-foreground">No photo</span>
                    )}
                  </div>
                  <p className="text-[13px] font-mono font-bold text-foreground">
                    {record.punchIn ? fmtClock(record.punchIn) : "—"}
                  </p>
                  <p className="text-[11px] text-muted-foreground flex items-center gap-1">
                    <MapPin className="h-3 w-3 shrink-0" />
                    <span className="truncate">
                      {record.punchInLocation && typeof record.punchInLocation === "object"
                        ? `${(record.punchInLocation as any).lat?.toFixed(4)}, ${(record.punchInLocation as any).lng?.toFixed(4)}`
                        : (record.punchInLocation || "No location data")}
                    </span>
                  </p>
                  {record.punchInDistance != null && record.punchInDistance > 150 && (
                    <Badge variant="outline" className="bg-amber-500/10 text-amber-700 border-amber-200 text-[9px] gap-1 py-0 px-1.5 font-bold">
                      <ShieldAlert className="h-3 w-3" /> Geo Violation ({record.punchInDistance}m)
                    </Badge>
                  )}
                </div>
                <div className="space-y-2">
                  <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground/60">Punch Out</p>
                  <div className="h-28 rounded-xl overflow-hidden bg-muted/30 border border-border/40 flex items-center justify-center">
                    {outPhoto(record) ? (
                      <img src={outPhoto(record)} alt="Punch out selfie" className="h-full w-full object-cover" />
                    ) : (
                      <span className="text-[11px] text-muted-foreground">No photo</span>
                    )}
                  </div>
                  <p className="text-[13px] font-mono font-bold text-foreground">
                    {getDisplayPunchOut(record) ? fmtClock(getDisplayPunchOut(record)) : "—"}
                    {isProvisionalOut(record) && <ProvisionalOutTag />}
                  </p>
                  <p className="text-[11px] text-muted-foreground flex items-center gap-1">
                    <MapPin className="h-3 w-3 shrink-0" />
                    <span className="truncate">
                      {record.punchOutLocation && typeof record.punchOutLocation === "object"
                        ? `${(record.punchOutLocation as any).lat?.toFixed(4)}, ${(record.punchOutLocation as any).lng?.toFixed(4)}`
                        : (record.punchOutLocation || "No location data")}
                    </span>
                  </p>
                  {record.punchOutDistance != null && record.punchOutDistance > 150 && (
                    <Badge variant="outline" className="bg-amber-500/10 text-amber-700 border-amber-200 text-[9px] gap-1 py-0 px-1.5 font-bold">
                      <ShieldAlert className="h-3 w-3" /> Geo Violation ({record.punchOutDistance}m)
                    </Badge>
                  )}
                </div>
              </div>

              <Card className="p-4 bg-muted/20 border-border/40 rounded-2xl shadow-none space-y-2">
                <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground/60">Lunch Break</p>
                <div className="flex items-center justify-between text-[13px] font-mono font-bold text-foreground">
                  <span>{getDisplayLunchIn(record) ? fmtClock(getDisplayLunchIn(record)) : "—"}</span>
                  <span className="text-muted-foreground font-sans font-normal text-[11px]">to</span>
                  <span>{getDisplayLunchOut(record) ? fmtClock(getDisplayLunchOut(record)) : "—"}</span>
                </div>
                {getDisplayLunchIn(record) && getDisplayLunchOut(record) && (() => {
                  const mins = Math.round((new Date(getDisplayLunchOut(record)!).getTime() - new Date(getDisplayLunchIn(record)!).getTime()) / 60000);
                  return mins > maxLunchMinutes ? (
                    <Badge variant="outline" className="bg-destructive/10 text-destructive border-destructive/20 text-[9px] gap-1 py-0 px-1.5 font-bold">
                      <ShieldAlert className="h-3 w-3" /> Lunch overrun ({mins}m over {maxLunchMinutes}m limit)
                    </Badge>
                  ) : null;
                })()}
              </Card>

              {/* Every session, each END tagged with the channel that
                  reported it -- in on the phone, out on the machine. */}
              {detail && detail.sessions.length > 0 && (
                <SessionTimeline
                  sessions={detail.sessions}
                  totalWorkMs={record.totalWorkMs}
                  onAutoExitClick={(i) => {
                    setFocusedExit(i);
                    // The card can sit below the fold on a long day, so
                    // opening it is not enough -- it has to be brought into
                    // view or the click looks like it did nothing.
                    requestAnimationFrame(() => {
                      document
                        .getElementById(`auto-exit-${i}`)
                        ?.scrollIntoView({ behavior: "smooth", block: "center" });
                    });
                  }}
                />
              )}

              {showAllSessions && detailTaps.length > 0 && (
                <RawTapList taps={detailTaps} isLoading={detailTapsLoading} />
              )}

              {/* Worked hours come from the server's totalWorkMs, which is
                  already lunch-deducted and clamped to the shift. This used
                  to recompute punchOut - punchIn in the browser, so it
                  ignored the break and every session after the first, and
                  disagreed with the figure payroll actually pays. */}
              <DayStatsRow record={record} displayStatus={getDisplayStatus(record)} />

              <AutoPunchOutCard
                record={record}
                onRevert={onRevert ? () => onRevert(record) : undefined}
                focusIndex={focusedExit}
                onFocusChange={setFocusedExit}
              />

              {detail && (
                <>
                  <ShiftRequirementCard
                    shift={detail.shift}
                    lunchMins={detail.lunchMins}
                    graceMins={detail.graceMins}
                    workedMs={record.totalWorkMs || 0}
                    grading={record.grading}
                  />
                  <WhyHalfDay
                    record={record}
                    sessions={detail.sessions}
                    shift={detail.shift}
                    lunchMins={detail.lunchMins}
                    graceMins={detail.graceMins}
                  />
                </>
              )}

              <GeofenceExitBanner record={record} />
              <InsideFenceNote record={record} />

              <div className="space-y-1">
                <span className="text-[10px] font-black uppercase tracking-widest text-muted-foreground/60">Remarks</span>
                <div className="font-medium text-foreground/80 text-[13px] break-words">{record.remarks || "—"}</div>
              </div>

              {children}

              {canEdit && onEdit && (
                <Button type="button" variant="outline" className="w-full h-10 rounded-xl" onClick={() => onEdit(record)}>
                  <Pencil className="h-4 w-4 mr-2" /> Edit punch times
                </Button>
              )}
            </div>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
