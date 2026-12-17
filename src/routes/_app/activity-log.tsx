import { useMemo, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import {
  AlertTriangle,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Globe,
  KeyRound,
  MapPin,
  Monitor,
  RefreshCw,
  Search,
  Smartphone,
  Tablet,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/shared/page-header";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SkeletonLoader } from "@/components/shared/skeleton-loader";
import { NoAccessNotice, PanelLoadError } from "@/components/settings/panel-notices";
import { useAuth } from "@/hooks/use-auth";
import { requestErrorMessage } from "@/services/request-error";
import { getInstallId } from "@/lib/client-identity";
import { cn } from "@/lib/utils";
import {
  useActivityConfig,
  useActivityDevices,
  useActivityLog,
  useUpdateActivityConfig,
  type ActivityDevice,
  type ActivityFilters,
  type ActivityPlace,
  type ActivityRow,
  type DeviceSummary,
} from "@/services/activity-service";

export const Route = createFileRoute("/_app/activity-log")({
  component: ActivityLogPage,
});

// ── formatting ──────────────────────────────────────────────────────────────
const IST = "Asia/Kolkata";
function when(iso: string | null | undefined) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-IN", { timeZone: IST, day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
}
function dayLabel(key: string | null | undefined) {
  if (!key) return null;
  const d = new Date(`${key}T12:00:00+05:30`);
  return Number.isNaN(d.getTime()) ? key : d.toLocaleDateString("en-IN", { timeZone: IST, day: "numeric", month: "short", year: "numeric" });
}

const FIELD_NAMES: Record<string, string> = {
  punchIn: "Punch in",
  punchOut: "Punch out",
  lunchInTime: "Lunch start",
  lunchOutTime: "Lunch end",
  status: "Status",
  totalWorkMs: "Hours counted",
  remarks: "Remarks",
  shifts: "Sessions",
  name: "Name",
  phone: "Phone",
  salary: "Salary",
  shiftId: "Shift",
  branchId: "Branch",
  departmentId: "Department",
  weeklyHolidays: "Weekly off",
  "bankDetails.accountNumber": "Bank account number",
  "bankDetails.ifsc": "IFSC",
  "bankDetails.bankName": "Bank name",
  aadhaarNo: "Aadhaar",
  panNo: "PAN",
  deviceUserId: "Machine PIN",
  startTime: "Start time",
  endTime: "End time",
  halfDayLatePunchInMin: "Late grace (minutes)",
  earlyPunchOutMin: "Early leave grace (minutes)",
  halfDayLateAfterMin: "Half day if later than (minutes)",
  offDayWorkExtra: "Extra pay for working a weekly off (days)",
  fullDayMins: "Full day needs (minutes)",
  isActive: "Active",
};

function fieldName(field: string) {
  if (FIELD_NAMES[field]) return FIELD_NAMES[field];
  const att = field.startsWith("attendance.") && FIELD_NAMES[field.slice(11)];
  if (att) return `Attendance › ${att}`;
  return field
    .split(".")
    .map((p) => p.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^./, (c) => c.toUpperCase()))
    .join(" › ");
}

function fieldValue(field: string, v: string | null) {
  if (v === null || v === undefined || v === "") return "—";
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v)) return when(v);
  if (/Ms$/.test(field) && /^\d+$/.test(v)) {
    const m = Math.round(Number(v) / 60000);
    return `${Math.floor(m / 60)}h ${m % 60}m`;
  }
  if (v === "true") return "Yes";
  if (v === "false") return "No";
  return v;
}

const OS_NAMES: Record<string, string> = { android: "Android", ios: "iOS", ipados: "iPadOS", windows: "Windows", mac: "macOS", macos: "macOS", linux: "Linux", chromeos: "ChromeOS" };
const osName = (os?: string | null) => (os ? OS_NAMES[os.toLowerCase()] || os : null);

function deviceTitle(d: ActivityDevice | undefined) {
  if (!d) return "Unknown device";
  const model = [d.manufacturer && d.model && !d.model.toLowerCase().includes(d.manufacturer.toLowerCase()) ? d.manufacturer : null, d.model]
    .filter(Boolean)
    .join(" ");
  const os = [osName(d.os), d.osVersion].filter(Boolean).join(" ");
  return model || os || (d.browser ? `${d.browser} browser` : "Unknown device");
}

function deviceLine(d: ActivityDevice | undefined) {
  if (!d) return "";
  const parts: string[] = [];
  const os = [osName(d.os), d.osVersion].filter(Boolean).join(" ");
  if (os && deviceTitle(d) !== os) parts.push(os);
  if (d.browser) parts.push(d.app && d.app !== "web" ? `B.O.T app${d.appVersion ? ` ${d.appVersion}` : ""}` : `${d.browser}${d.browserVersion ? ` ${d.browserVersion.split(".")[0]}` : ""}`);
  if (d.screen) parts.push(`screen ${d.screen}`);
  if (d.timezone && d.timezone !== IST) parts.push(`time zone ${d.timezone}`);
  return parts.join(" · ");
}

function DeviceIcon({ d, className }: { d?: ActivityDevice; className?: string }) {
  const t = d?.deviceType;
  const Icon = t === "computer" ? Monitor : t === "tablet" ? Tablet : Smartphone;
  return <Icon className={className} />;
}

function placeText(p?: ActivityPlace | null) {
  if (!p || !p.resolved) return null;
  const where = [p.city, p.region].filter(Boolean).join(", ");
  return [where, p.network].filter(Boolean).join(" · ") || null;
}

function mapsLink(lat: number, lng: number) {
  return `https://www.google.com/maps?q=${lat},${lng}`;
}

function GeoLine({ geo }: { geo: ActivityDevice["geo"] }) {
  if (!geo || !geo.status) return null;
  if (geo.status === "denied")
    return (
      <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400">
        <MapPin className="h-3.5 w-3.5" /> Location refused on this device
      </span>
    );
  if (geo.status !== "ok" || typeof geo.lat !== "number" || typeof geo.lng !== "number")
    return (
      <span className="inline-flex items-center gap-1 text-muted-foreground">
        <MapPin className="h-3.5 w-3.5" /> Location not available
      </span>
    );
  return (
    <a
      href={mapsLink(geo.lat, geo.lng)}
      target="_blank"
      rel="noreferrer"
      className="inline-flex items-center gap-1 text-primary underline-offset-2 hover:underline"
    >
      <MapPin className="h-3.5 w-3.5" /> {geo.lat.toFixed(5)}, {geo.lng.toFixed(5)}
      {geo.accuracy ? ` (±${geo.accuracy} m)` : ""}
    </a>
  );
}

function roleWord(role: string | null | undefined) {
  return role === "admin" ? "Owner" : role === "subadmin" ? "Sub-admin" : role === "superadmin" ? "B.O.T support" : role || "";
}

// ── one row ─────────────────────────────────────────────────────────────────
function ActivityItem({
  row,
  onFilter,
  thisDevice,
}: {
  row: ActivityRow;
  onFilter: (f: Partial<ActivityFilters>) => void;
  thisDevice: boolean;
}) {
  const [open, setOpen] = useState(false);
  const d = row.device || {};
  const t = row.target || {};
  const what = [t.employeeName && t.type !== "User" ? t.employeeName : t.name || t.employeeName, dayLabel(t.date)].filter(Boolean).join(" · ");
  const place = placeText(row.place);
  const signIn = row.area === "sign-in";

  return (
    <Card className={cn("p-4", !row.ok && "border-amber-300/70 bg-amber-50/40 dark:bg-amber-950/10")}>
      <div className="flex flex-col gap-1 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            {signIn && <KeyRound className="h-4 w-4 text-muted-foreground" />}
            <p className="text-sm font-semibold text-foreground">{row.label || row.action}</p>
            {what && <span className="text-sm text-foreground/80">· {what}</span>}
            {!row.ok && (
              <Badge variant="outline" className="border-amber-400 text-amber-700 dark:text-amber-400">
                {signIn ? "Failed" : "Refused"}
              </Badge>
            )}
          </div>
          <p className="mt-0.5 text-[13px] text-muted-foreground">
            by <span className="font-medium text-foreground">{row.actor?.name || "Unknown"}</span>
            {row.actor?.role ? ` (${roleWord(row.actor.role)})` : ""}
            {row.actor?.phone ? ` · ${row.actor.phone}` : ""}
          </p>
          {!row.ok && row.message && <p className="mt-0.5 text-[13px] text-amber-700 dark:text-amber-400">{row.message}</p>}
        </div>
        <p className="shrink-0 text-[13px] text-muted-foreground sm:text-right">{when(row.createdAt)}</p>
      </div>

      <div className="mt-3 grid gap-1.5 rounded-md bg-muted/40 p-3 text-[13px]">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <DeviceIcon d={d} className="h-4 w-4 text-muted-foreground" />
          <span className="font-medium text-foreground">{deviceTitle(d)}</span>
          {d.deviceName && d.deviceName !== d.model && <span className="text-foreground/80">“{d.deviceName}”</span>}
          {deviceLine(d) && <span className="text-muted-foreground">· {deviceLine(d)}</span>}
          {thisDevice && <Badge variant="secondary">This device</Badge>}
        </div>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-muted-foreground">
          <Globe className="h-4 w-4" />
          <span className="font-mono text-foreground/90">{d.ip || "address not known"}</span>
          {place && <span>· {place}</span>}
        </div>
        {d.geo?.status && (
          <div className="text-[13px]">
            <GeoLine geo={d.geo} />
          </div>
        )}
        <div className="flex flex-wrap gap-2 pt-1">
          {d.installId && (
            <Button variant="outline" size="sm" className="h-8" onClick={() => onFilter({ installId: d.installId || undefined, page: 1 })}>
              Everything from this device
            </Button>
          )}
          {d.ip && (
            <Button variant="outline" size="sm" className="h-8" onClick={() => onFilter({ ip: d.ip || undefined, page: 1 })}>
              Everything from this network
            </Button>
          )}
        </div>
      </div>

      {row.changes?.length > 0 && (
        <div className="mt-3">
          <button
            type="button"
            className="flex min-h-9 items-center gap-1 text-[13px] font-medium text-primary"
            onClick={() => setOpen((o) => !o)}
            aria-expanded={open}
          >
            <ChevronDown className={cn("h-4 w-4 transition-transform", open && "rotate-180")} />
            {open ? "Hide" : "Show"} what changed ({row.changes.length})
          </button>
          {open && (
            <div className="mt-2 overflow-x-auto rounded-md border">
              <table className="w-full text-[13px]">
                <thead className="bg-muted/50 text-left text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 font-medium">What</th>
                    <th className="px-3 py-2 font-medium">Before</th>
                    <th className="px-3 py-2 font-medium">After</th>
                  </tr>
                </thead>
                <tbody>
                  {row.changes.map((c, i) => (
                    <tr key={`${c.field}-${i}`} className="border-t align-top">
                      <td className="px-3 py-2 font-medium text-foreground">{fieldName(c.field)}</td>
                      <td className="max-w-[260px] break-words px-3 py-2 text-muted-foreground">{fieldValue(c.field, c.from)}</td>
                      <td className="max-w-[260px] break-words px-3 py-2 text-foreground">{fieldValue(c.field, c.to)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}

// ── device card ─────────────────────────────────────────────────────────────
function DeviceCard({ s, onShow, thisDevice }: { s: DeviceSummary; onShow: () => void; thisDevice: boolean }) {
  const d = s.device || {};
  return (
    <Card className={cn("p-4", s.failedSignIns > 0 && "border-amber-300/70")}>
      <div className="flex items-start gap-3">
        <div className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-muted">
          <DeviceIcon d={d} className="h-5 w-5 text-muted-foreground" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-semibold text-foreground">{deviceTitle(d)}</p>
            {d.deviceName && d.deviceName !== d.model && <span className="text-sm text-foreground/80">“{d.deviceName}”</span>}
            {thisDevice && <Badge variant="secondary">This device</Badge>}
          </div>
          <p className="text-[13px] text-muted-foreground">{deviceLine(d)}</p>
          <p className="mt-1 text-[13px]">
            Used by <span className="font-medium">{s.actorName || "Unknown"}</span>
            {s.actorRole ? ` (${roleWord(s.actorRole)})` : ""}
          </p>
          <p className="text-[13px] text-muted-foreground">
            First seen {when(s.firstSeen)} · last seen {when(s.lastSeen)}
          </p>
          <div className="mt-2 flex flex-wrap gap-2 text-[12px]">
            <Badge variant="outline">{s.signIns} sign-ins</Badge>
            <Badge variant="outline">{s.changes} changes</Badge>
            {s.failedSignIns > 0 && (
              <Badge variant="outline" className="border-amber-400 text-amber-700 dark:text-amber-400">
                {s.failedSignIns} failed sign-ins
              </Badge>
            )}
          </div>
          {s.networks.length > 0 && (
            <ul className="mt-2 space-y-0.5 text-[13px] text-muted-foreground">
              {s.networks.slice(0, 6).map((n) => (
                <li key={n.ip} className="flex flex-wrap gap-x-2">
                  <span className="font-mono text-foreground/90">{n.ip}</span>
                  {[n.city, n.region].filter(Boolean).join(", ") && <span>{[n.city, n.region].filter(Boolean).join(", ")}</span>}
                  {n.network && <span>· {n.network}</span>}
                </li>
              ))}
              {s.networks.length > 6 && <li>and {s.networks.length - 6} more networks</li>}
            </ul>
          )}
          {d.geo?.status && (
            <div className="mt-1 text-[13px]">
              Last location: <GeoLine geo={d.geo} />
            </div>
          )}
          <Button variant="outline" size="sm" className="mt-3 h-9" onClick={onShow}>
            See what this device did
          </Button>
        </div>
      </div>
    </Card>
  );
}

// ── page ────────────────────────────────────────────────────────────────────
const ALL = "__all";

function ActivityLogPage() {
  const { session } = useAuth();
  const isOwner = session?.role === "admin";
  const [tab, setTab] = useState("activity");
  const [filters, setFilters] = useState<ActivityFilters>({ page: 1, limit: 30, kind: "", result: "" });
  const [searchText, setSearchText] = useState("");
  const [days, setDays] = useState(90);
  const myInstall = useMemo(() => getInstallId(), []);

  const log = useActivityLog(filters, isOwner);
  const devices = useActivityDevices(days, isOwner && tab === "devices");
  const config = useActivityConfig(isOwner);
  const saveConfig = useUpdateActivityConfig();

  const header = (
    <PageHeader
      title="Activity Log"
      description="Who changed what in this panel, and from which phone or computer, network and place."
      actions={
        <Button variant="outline" className="h-10" onClick={() => (tab === "devices" ? devices.refetch() : log.refetch())}>
          <RefreshCw className={cn("h-4 w-4", (log.isFetching || devices.isFetching) && "animate-spin")} /> Refresh
        </Button>
      }
    />
  );

  if (session && !isOwner) {
    return (
      <div>
        {header}
        <NoAccessNotice title="Only the account owner can see the Activity Log" message="It records what every admin and sub-admin changes." />
      </div>
    );
  }

  const set = (f: Partial<ActivityFilters>) => setFilters((prev) => ({ ...prev, page: 1, ...f }));
  const chips: { label: string; clear: Partial<ActivityFilters> }[] = [];
  if (filters.installId) chips.push({ label: filters.installId === myInstall ? "This device" : "One device", clear: { installId: undefined } });
  if (filters.ip) chips.push({ label: `Network ${filters.ip}`, clear: { ip: undefined } });
  if (filters.search) chips.push({ label: `“${filters.search}”`, clear: { search: undefined } });

  const total = log.data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / (filters.limit || 30)));

  return (
    <div className="space-y-4">
      {header}

      <Card className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-sm font-semibold text-foreground">Record the location of admin devices</p>
          <p className="text-[13px] text-muted-foreground">
            When on, every phone or computer using this panel is asked for its location, and each change shows where it was made.
            Someone who refuses is shown as “Location refused”. The network address and its city are recorded either way.
          </p>
        </div>
        <Switch
          checked={config.data?.askLocation === true}
          disabled={config.isLoading || saveConfig.isPending}
          aria-label="Record the location of admin devices"
          onCheckedChange={(v) =>
            saveConfig.mutate(v, {
              onSuccess: () => toast.success(v ? "Admin devices will be asked for their location" : "Location recording is off"),
              onError: (e) => toast.error(requestErrorMessage(e, "Could not save. Please try again.")),
            })
          }
        />
      </Card>

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="activity">Changes & sign-ins</TabsTrigger>
          <TabsTrigger value="devices">Devices</TabsTrigger>
        </TabsList>

        <TabsContent value="activity" className="mt-4 space-y-3">
          <Card className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-3">
            <Select value={filters.actorId || ALL} onValueChange={(v) => set({ actorId: v === ALL ? undefined : v })}>
              <SelectTrigger className="h-10" aria-label="Person">
                <SelectValue placeholder="Everyone" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>Everyone</SelectItem>
                {(log.data?.people || []).map((p) => (
                  <SelectItem key={p.userId} value={p.userId}>
                    {p.name || "Unknown"} ({roleWord(p.role)})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={filters.kind || ALL} onValueChange={(v) => set({ kind: v === ALL ? "" : (v as ActivityFilters["kind"]) })}>
              <SelectTrigger className="h-10" aria-label="Type">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>Changes and sign-ins</SelectItem>
                <SelectItem value="changes">Changes only</SelectItem>
                <SelectItem value="signin">Sign-ins only</SelectItem>
              </SelectContent>
            </Select>
            <Select value={filters.result || ALL} onValueChange={(v) => set({ result: v === ALL ? "" : (v as ActivityFilters["result"]) })}>
              <SelectTrigger className="h-10" aria-label="Result">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>Done and refused</SelectItem>
                <SelectItem value="ok">Done</SelectItem>
                <SelectItem value="failed">Refused / failed</SelectItem>
              </SelectContent>
            </Select>
            <label className="flex items-center gap-2 text-[13px] text-muted-foreground">
              <span className="w-10 shrink-0">From</span>
              <Input type="date" className="h-10" aria-label="From" value={filters.from || ""} onChange={(e) => set({ from: e.target.value || undefined })} />
            </label>
            <label className="flex items-center gap-2 text-[13px] text-muted-foreground">
              <span className="w-10 shrink-0">To</span>
              <Input type="date" className="h-10" aria-label="To" value={filters.to || ""} onChange={(e) => set({ to: e.target.value || undefined })} />
            </label>
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                set({ search: searchText.trim() || undefined });
              }}
            >
              <Input className="h-10" placeholder="Employee, person, IP…" value={searchText} onChange={(e) => setSearchText(e.target.value)} />
              <Button type="submit" variant="outline" className="h-10 w-10 shrink-0 p-0" aria-label="Search">
                <Search className="h-4 w-4" />
              </Button>
            </form>
          </Card>

          {chips.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {chips.map((c) => (
                <Button
                  key={c.label}
                  variant="secondary"
                  size="sm"
                  className="h-8"
                  onClick={() => {
                    if ("search" in c.clear) setSearchText("");
                    set(c.clear);
                  }}
                >
                  {c.label} <X className="h-3.5 w-3.5" />
                </Button>
              ))}
            </div>
          )}

          {log.isLoading ? (
            <SkeletonLoader type="list" />
          ) : log.isError ? (
            <PanelLoadError what="the activity log" message={requestErrorMessage(log.error, "Something went wrong on our side. Please try again in a minute.")} onRetry={() => log.refetch()} retrying={log.isFetching} />
          ) : (log.data?.rows.length ?? 0) === 0 ? (
            <Card className="p-8 text-center text-sm text-muted-foreground">
              Nothing recorded for these filters yet. Changes made from now on appear here.
            </Card>
          ) : (
            <>
              <p className="text-[13px] text-muted-foreground">
                {total} {total === 1 ? "entry" : "entries"}
                {log.data?.rows.some((r) => !r.ok) ? (
                  <span className="ml-2 inline-flex items-center gap-1 text-amber-700 dark:text-amber-400">
                    <AlertTriangle className="h-3.5 w-3.5" /> Refused and failed attempts are shown in amber
                  </span>
                ) : null}
              </p>
              {log.data!.rows.map((row) => (
                <ActivityItem key={row._id} row={row} onFilter={set} thisDevice={!!row.device?.installId && row.device.installId === myInstall} />
              ))}
              <div className="flex items-center justify-between pt-1">
                <Button variant="outline" className="h-10" disabled={(filters.page || 1) <= 1} onClick={() => setFilters((f) => ({ ...f, page: (f.page || 1) - 1 }))}>
                  <ChevronLeft className="h-4 w-4" /> Newer
                </Button>
                <span className="text-[13px] text-muted-foreground">
                  Page {filters.page || 1} of {pages}
                </span>
                <Button variant="outline" className="h-10" disabled={(filters.page || 1) >= pages} onClick={() => setFilters((f) => ({ ...f, page: (f.page || 1) + 1 }))}>
                  Older <ChevronRight className="h-4 w-4" />
                </Button>
              </div>
            </>
          )}
        </TabsContent>

        <TabsContent value="devices" className="mt-4 space-y-3">
          <div className="flex items-center gap-2">
            <span className="text-[13px] text-muted-foreground">Devices seen in the last</span>
            <Select value={String(days)} onValueChange={(v) => setDays(Number(v))}>
              <SelectTrigger className="h-9 w-[120px]" aria-label="Period">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="7">7 days</SelectItem>
                <SelectItem value="30">30 days</SelectItem>
                <SelectItem value="90">90 days</SelectItem>
                <SelectItem value="365">1 year</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {devices.isLoading ? (
            <SkeletonLoader type="list" />
          ) : devices.isError ? (
            <PanelLoadError what="the devices" message={requestErrorMessage(devices.error, "Something went wrong on our side. Please try again in a minute.")} onRetry={() => devices.refetch()} retrying={devices.isFetching} />
          ) : (devices.data?.devices.length ?? 0) === 0 ? (
            <Card className="p-8 text-center text-sm text-muted-foreground">No devices recorded yet. They appear after the next sign-in or change.</Card>
          ) : (
            <div className="grid gap-3 lg:grid-cols-2">
              {devices.data!.devices.map((s, i) => (
                <DeviceCard
                  key={`${s.actorId}-${s.installId || i}`}
                  s={s}
                  thisDevice={!!s.installId && s.installId === myInstall}
                  onShow={() => {
                    setFilters({ page: 1, limit: 30, kind: "", result: "", actorId: s.actorId || undefined, installId: s.installId || undefined, ip: s.installId ? undefined : s.networks[0]?.ip });
                    setTab("activity");
                  }}
                />
              ))}
            </div>
          )}
          <p className="text-[12px] text-muted-foreground">
            City and network come from the internet address, looked up on our server. On mobile data the city is often the
            operator's hub, not where the phone is; the GPS location (when recorded) is the exact one. IP geolocation by DB-IP.
          </p>
        </TabsContent>
      </Tabs>
    </div>
  );
}
