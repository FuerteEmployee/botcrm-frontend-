import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "@/lib/api-client";

// Activity log: who changed what in the admin panel, from which device.
// Backend: routes/activity_routes.js, written by middleware/activity_log.js.

export interface ActivityDevice {
  ip?: string | null;
  os?: string | null;
  osVersion?: string | null;
  browser?: string | null;
  browserVersion?: string | null;
  deviceType?: string | null;
  model?: string | null;
  manufacturer?: string | null;
  deviceName?: string | null;
  installId?: string | null;
  app?: string | null;
  appVersion?: string | null;
  screen?: string | null;
  timezone?: string | null;
  language?: string | null;
  userAgent?: string | null;
  geo?: { status?: "ok" | "denied" | "unavailable"; lat?: number; lng?: number; accuracy?: number | null; at?: string | null } | null;
}

export interface ActivityPlace {
  resolved?: boolean;
  city?: string | null;
  region?: string | null;
  country?: string | null;
  network?: string | null;
}

export interface ActivityRow {
  _id: string;
  createdAt: string;
  actor: { userId: string | null; name: string | null; role: string | null; phone: string | null };
  action: string;
  label: string | null;
  area: string | null;
  method: string | null;
  path: string | null;
  status: number | null;
  ok: boolean;
  message: string | null;
  target?: {
    type?: string | null;
    id?: string | null;
    name?: string | null;
    employeeId?: string | null;
    employeeName?: string | null;
    date?: string | null;
  };
  changes: { field: string; from: string | null; to: string | null }[];
  device: ActivityDevice;
  place?: ActivityPlace;
}

export interface ActivityFilters {
  page?: number;
  limit?: number;
  from?: string;
  to?: string;
  actorId?: string;
  kind?: "" | "changes" | "signin";
  result?: "" | "ok" | "failed";
  installId?: string;
  ip?: string;
  search?: string;
}

export interface ActivityPage {
  rows: ActivityRow[];
  total: number;
  page: number;
  limit: number;
  people: { userId: string; name: string | null; role: string | null; count: number }[];
}

export interface DeviceSummary {
  actorId: string | null;
  actorName: string | null;
  actorRole: string | null;
  installId: string | null;
  firstSeen: string;
  lastSeen: string;
  signIns: number;
  failedSignIns: number;
  changes: number;
  device: ActivityDevice;
  networks: ({ ip: string } & ActivityPlace)[];
}

function clean(f: ActivityFilters) {
  const out: Record<string, string | number> = {};
  for (const [k, v] of Object.entries(f)) if (v !== undefined && v !== "" && v !== null) out[k] = v as string | number;
  return out;
}

export function useActivityLog(filters: ActivityFilters, enabled = true) {
  return useQuery<ActivityPage>({
    queryKey: ["activity-log", clean(filters)],
    queryFn: async () => (await apiClient.get("/activity", { params: clean(filters) })).data,
    enabled,
    placeholderData: keepPreviousData,
  });
}

export function useActivityDevices(days: number, enabled = true) {
  return useQuery<{ devices: DeviceSummary[]; since: string }>({
    queryKey: ["activity-devices", days],
    queryFn: async () => (await apiClient.get("/activity/devices", { params: { days } })).data,
    enabled,
  });
}

export function useActivityConfig(enabled = true) {
  return useQuery<{ askLocation: boolean }>({
    queryKey: ["activity-config"],
    queryFn: async () => (await apiClient.get("/activity/config")).data,
    enabled,
    staleTime: 5 * 60 * 1000,
  });
}

export function useUpdateActivityConfig() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (askLocation: boolean) => (await apiClient.put("/activity/config", { askLocation })).data,
    onSuccess: (data) => qc.setQueryData(["activity-config"], data),
  });
}
