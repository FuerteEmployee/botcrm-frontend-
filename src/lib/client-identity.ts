import { Capacitor } from "@capacitor/core";
import { App } from "@capacitor/app";
import { Device } from "@capacitor/device";
import { Geolocation } from "@capacitor/geolocation";

// What this device says about itself, sent with every API request so the
// activity log (backend middleware/activity_log.js) can show which phone or
// computer made each change in the admin panel.
//
//   X-Client-Info  URI-encoded JSON: install id, app version, the device's own
//                  name and model (from the operating system in the app; from
//                  Chrome's client hints in a browser), screen, time zone.
//   X-Client-Geo   "lat,lng,accuracy,epochSeconds", or "denied"/"unavailable",
//                  only when the company owner asked for admins' locations.
//
// No import of api-client here: api-client imports this file.

const INSTALL_ID_KEY = "bot_install_id";

/**
 * Stable per-install id. Deliberately app-generated rather than a hardware id:
 * reading a real device identifier needs privileged permissions on modern
 * Android. A reinstall or cleared storage mints a new one.
 */
export function getInstallId(): string {
  try {
    const existing = window.localStorage.getItem(INSTALL_ID_KEY);
    if (existing) return existing;
    const fresh =
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `inst-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    window.localStorage.setItem(INSTALL_ID_KEY, fresh);
    return fresh;
  } catch {
    return `ephemeral-${Math.random().toString(36).slice(2, 10)}`;
  }
}

type Info = Record<string, string | undefined>;

let info: Info = {};
let infoHeader = "";
let geoHeader = "";

function encode(i: Info): string {
  const clean: Info = {};
  for (const [k, v] of Object.entries(i)) {
    if (typeof v === "string" && v.trim()) clean[k] = v.trim().slice(0, 60);
  }
  try {
    return encodeURIComponent(JSON.stringify(clean));
  } catch {
    return "";
  }
}

function baseInfo(): Info {
  let tz: string | undefined;
  try {
    tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    /* ignore */
  }
  return {
    install: getInstallId(),
    app: Capacitor.isNativePlatform() ? Capacitor.getPlatform() : "web",
    scr:
      typeof screen !== "undefined" ? `${screen.width}x${screen.height}` : undefined,
    tz,
    lang: typeof navigator !== "undefined" ? navigator.language : undefined,
  };
}

/** Fill in what needs an async read: device name/model, app version. */
async function enrich(): Promise<void> {
  const next: Info = { ...baseInfo() };
  try {
    const d = await Device.getInfo();
    // `name` is the name the owner gave the phone (iPhone: "Bharat's iPhone").
    next.name = (d as { name?: string }).name || undefined;
    next.model = d.model || undefined;
    next.maker = d.manufacturer || undefined;
    next.os = d.operatingSystem || undefined;
    next.osVer = d.osVersion || undefined;
  } catch {
    /* ignore */
  }
  if (Capacitor.isNativePlatform()) {
    try {
      const a = await App.getInfo();
      next.v = a.version || undefined;
    } catch {
      /* ignore */
    }
  } else {
    // Chrome hides the phone model in its User-Agent; it gives it here.
    try {
      const uad = (navigator as unknown as {
        userAgentData?: { getHighEntropyValues: (h: string[]) => Promise<Record<string, string>> };
      }).userAgentData;
      if (uad) {
        const h = await uad.getHighEntropyValues(["model", "platform", "platformVersion"]);
        if (h.model) next.model = h.model;
        if (h.platform) next.os = h.platform;
        if (h.platformVersion) next.osVer = h.platformVersion;
      }
    } catch {
      /* ignore */
    }
  }
  info = next;
  infoHeader = encode(info);
}

info = baseInfo();
infoHeader = encode(info);
if (typeof window !== "undefined") void enrich();

/** Headers for one API request. */
export function clientHeaders(): Record<string, string> {
  const h: Record<string, string> = {};
  if (infoHeader) h["X-Client-Info"] = infoHeader;
  if (geoHeader) h["X-Client-Geo"] = geoHeader;
  return h;
}

// ── Location of an admin's device (only when the company owner asked) ───────
const GEO_REFRESH_MS = 5 * 60 * 1000;
let geoTimer: ReturnType<typeof setInterval> | null = null;

async function readPosition(): Promise<void> {
  try {
    let pos: { coords: { latitude: number; longitude: number; accuracy: number }; timestamp: number };
    if (Capacitor.isNativePlatform()) {
      const perm = await Geolocation.checkPermissions().catch(() => null);
      if (perm && perm.location === "denied") {
        geoHeader = "denied";
        return;
      }
      pos = await Geolocation.getCurrentPosition({ enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 });
    } else {
      if (!navigator.geolocation) {
        geoHeader = "unavailable";
        return;
      }
      pos = await new Promise((resolve, reject) =>
        navigator.geolocation.getCurrentPosition(resolve, reject, {
          enableHighAccuracy: true,
          timeout: 15000,
          maximumAge: 60000,
        }),
      );
    }
    const { latitude, longitude, accuracy } = pos.coords;
    geoHeader = `${latitude.toFixed(6)},${longitude.toFixed(6)},${Math.round(accuracy)},${Math.floor(pos.timestamp / 1000)}`;
  } catch (e) {
    const code = (e as { code?: number; message?: string })?.code;
    const msg = String((e as { message?: string })?.message || "");
    geoHeader = code === 1 || /denied|permission/i.test(msg) ? "denied" : geoHeader || "unavailable";
  }
}

/** Start attaching this device's position to admin-panel requests. */
export function startAdminLocation(): void {
  if (geoTimer) return;
  void readPosition();
  geoTimer = setInterval(() => void readPosition(), GEO_REFRESH_MS);
}

export function stopAdminLocation(): void {
  if (geoTimer) clearInterval(geoTimer);
  geoTimer = null;
  geoHeader = "";
}
