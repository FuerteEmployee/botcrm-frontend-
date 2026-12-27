import { Capacitor } from "@capacitor/core";
import { Geolocation } from "@capacitor/geolocation";
import {
  NativeSettings,
  AndroidSettings,
  IOSSettings,
} from "capacitor-native-settings";
import { getPunchFix, isUsable, type RecentFix } from "./punch-fix";

// Unified, platform-aware GPS access for the punch-in / punch-out flow.
//
// On the Capacitor Android APK we use the native @capacitor/geolocation plugin
// (reliable runtime-permission handling) and capacitor-native-settings to deep
// link the user straight to the OS screen where they can enable location.
// In the browser / PWA we fall back to the standard navigator.geolocation API.

// `accuracy` is null when the platform does not report it -- NEVER 0.
//
// Zero reads as a perfect fix and sails through any accuracy gate, which is the
// opposite of what an absent reading means. The geofence work this feeds treats
// unknown accuracy as untrustworthy and excludes it, biasing toward leaving an
// employee punched in; a 0 would invert that and punch them out on no evidence.
export type Coords = { lat: number; lng: number; accuracy: number | null };

// Why location acquisition failed — drives which help text + settings screen we show.
export type LocationFailureReason =
  | "denied" // permission refused (needs app permission toggle)
  | "unavailable" // device location services / GPS turned off
  | "timeout" // no fix within the timeout window
  | "unsupported"; // no geolocation capability at all

export type LocationResult =
  | {
      ok: true;
      coords: Coords;
      /** When the phone took it. */
      at: number;
      /** Not a brand new, exact GPS reading: held from moments ago, network-based, or vague. */
      quick?: boolean;
    }
  | { ok: false; reason: LocationFailureReason; message: string };

const POSITION_OPTS = {
  enableHighAccuracy: true,
  timeout: 15000,
  maximumAge: 0,
} as const;

export function isNativeApp(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export function getPlatform(): "android" | "ios" | "web" {
  try {
    const p = Capacitor.getPlatform();
    if (p === "android" || p === "ios") return p;
    return "web";
  } catch {
    return "web";
  }
}

export type PermissionStatus = "granted" | "denied" | "prompt" | "unsupported";

// Best-effort read of the current permission state (never prompts the user).
export async function checkLocationPermission(): Promise<PermissionStatus> {
  try {
    if (isNativeApp()) {
      const status = await Geolocation.checkPermissions();
      const s = status.location;
      if (s === "granted") return "granted";
      if (s === "denied") return "denied";
      return "prompt"; // "prompt" | "prompt-with-rationale"
    }
    if (typeof navigator !== "undefined" && navigator.permissions) {
      const res = await navigator.permissions.query({
        name: "geolocation" as PermissionName,
      });
      return res.state as PermissionStatus;
    }
    return "unsupported";
  } catch {
    // Unknown — let an actual acquisition attempt decide.
    return "prompt";
  }
}

function isAppleBrowser(): boolean {
  return typeof navigator !== "undefined" && /iPhone|iPad|iPod/.test(navigator.userAgent);
}

/** A reading in our own shape, from either the browser or the native plugin. */
function toResult(pos: { coords: { latitude: number; longitude: number; accuracy?: number | null }; timestamp?: number }): Extract<LocationResult, { ok: true }> {
  // Some browsers report odd timestamps; a nonsense one means "just now".
  const t = Number(pos.timestamp);
  const at = Math.abs(Date.now() - t) < 10 * 60_000 ? t : Date.now();
  return {
    ok: true,
    coords: { lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy ?? null },
    at,
  };
}

const askBrowser = (opts: PositionOptions) =>
  new Promise<GeolocationPosition>((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(resolve, reject, opts);
  });

function mapError(e: unknown): LocationResult {
  const err = e as { code?: number; message?: string };
  // Browser GeolocationPositionError codes.
  if (err && typeof err.code === "number") {
    if (err.code === 1)
      return { ok: false, reason: "denied", message: "Location permission was denied." };
    if (err.code === 2)
      return {
        ok: false,
        // An iPhone answers "denied" when location is off and "unavailable" when
        // it simply does not know yet, so there it must not read as switched off.
        reason: isAppleBrowser() ? "timeout" : "unavailable",
        message: "Location is unavailable. Your device GPS / location services may be turned off.",
      };
    if (err.code === 3)
      return { ok: false, reason: "timeout", message: "Timed out while getting your location." };
  }
  // The native plugin's own codes. Its messages are too alike to tell apart by
  // words: "There was an error trying to obtain the location" is a phone that
  // missed one reading, and it used to be read as "GPS is turned off", which
  // took the Punch button away from somebody whose GPS was on.
  const nativeCode = String((e as { code?: unknown } | null)?.code ?? "").match(/^OS-PLUG-GLOC-(\d+)$/);
  if (nativeCode) {
    const n = Number(nativeCode[1]);
    if (n === 3) return { ok: false, reason: "denied", message: "Location permission was denied." };
    // Services off, the "turn on location" request refused, or both location
    // and network off: the person has to switch something on.
    if (n === 7 || n === 9 || n === 17)
      return { ok: false, reason: "unavailable", message: "Device location services are turned off." };
    return { ok: false, reason: "timeout", message: err?.message || "Could not get your location in time." };
  }
  // Older plugin versions throw string messages without a code.
  const msg = (err?.message || "").toLowerCase();
  if (msg.includes("denied") || msg.includes("permission"))
    return { ok: false, reason: "denied", message: err?.message || "Location permission was denied." };
  if (
    msg.includes("not enabled") ||
    msg.includes("disabled") ||
    msg.includes("unavailable") ||
    msg.includes("location services")
  )
    return {
      ok: false,
      reason: "unavailable",
      message: err?.message || "Device location services are turned off.",
    };
  if (msg.includes("time"))
    return { ok: false, reason: "timeout", message: err?.message || "Timed out while getting your location." };
  return {
    ok: false,
    reason: "unavailable",
    message: err?.message || "Could not get your location.",
  };
}

// The newest good reading, whichever screen asked for it. A punch falls back to
// it when the phone cannot get a new one quickly (see punch-fix.ts).
let recentFix: RecentFix | null = null;
function remember(result: LocationResult): LocationResult {
  if (result.ok) {
    if (isUsable(result.coords)) recentFix = { coords: result.coords, at: result.at };
  }
  // Switched off or refused: an earlier reading must not stand in for it.
  else if (result.reason !== "timeout") recentFix = null;
  return result;
}
/** Drop the remembered reading, e.g. after the server refused a punch on it. */
export function forgetRecentFix(): void {
  recentFix = null;
}

const COARSE_OPTS = { enableHighAccuracy: false, timeout: 8000, maximumAge: 60000 } as const;

/** Network-based reading: seconds faster indoors, less exact. Never prompts. */
async function acquireCoarse(): Promise<LocationResult> {
  try {
    if (!isNativeApp()) return toResult(await askBrowser(COARSE_OPTS));
    // The plugin asks for permission by itself, and the person may still be
    // reading that very question from the GPS try. Never put up a second one.
    const perm = await Geolocation.checkPermissions();
    if (perm.location !== "granted") {
      return { ok: false, reason: "timeout", message: "Permission not granted yet." };
    }
    return toResult(await Geolocation.getCurrentPosition(COARSE_OPTS));
  } catch (e) {
    return mapError(e);
  }
}

/** The location for a punch, without a long wait (see punch-fix.ts). */
export function acquirePunchPosition(): Promise<LocationResult> {
  return getPunchFix({
    fresh: () => acquirePosition(),
    coarse: acquireCoarse,
    recent: () => recentFix,
  });
}

// Acquire the current position.
//   silent=true  → only returns a fix if permission is ALREADY granted; never
//                  triggers a permission prompt (used for the passive load fetch).
//   silent=false → actively requests permission (native dialog / browser prompt),
//                  then reads the position (used when the user taps Punch In/Out).
export async function acquirePosition(
  opts: { silent?: boolean } = {}
): Promise<LocationResult> {
  return remember(await readPosition(opts));
}

async function readPosition(opts: { silent?: boolean }): Promise<LocationResult> {
  const silent = opts.silent ?? false;
  try {
    if (isNativeApp()) {
      let perm = await Geolocation.checkPermissions();
      if (perm.location !== "granted") {
        if (silent) {
          return { ok: false, reason: "denied", message: "Permission not granted yet." };
        }
        if (perm.location === "prompt" || perm.location === "prompt-with-rationale") {
          perm = await Geolocation.requestPermissions({ permissions: ["location"] });
        }
      }
      if (perm.location !== "granted") {
        return { ok: false, reason: "denied", message: "Location permission was denied." };
      }
      return toResult(await Geolocation.getCurrentPosition(POSITION_OPTS));
    }

    // Web / PWA
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      return { ok: false, reason: "unsupported", message: "Geolocation is not supported by this browser." };
    }
    if (silent) {
      const state = await checkLocationPermission();
      if (state !== "granted") {
        return { ok: false, reason: "denied", message: "Permission not granted yet." };
      }
    }
    try {
      return toResult(await askBrowser(POSITION_OPTS));
    } catch (e) {
      // "Unavailable" is often only this one try. Ask the easier way once
      // before telling anybody that their location is off. That one may be a
      // minute old, so it is not passed off as a new reading.
      if ((e as { code?: number })?.code !== 2) throw e;
      return { ...toResult(await askBrowser(COARSE_OPTS)), quick: true };
    }
  } catch (e) {
    return mapError(e);
  }
}

// Deep link into the OS settings screen most relevant to the failure:
//   "unavailable" (GPS off)  → device Location source settings
//   anything else (denied)   → this app's details / permissions page
// Returns false on web (no OS settings to open — caller shows browser steps instead).
export async function openLocationSettings(
  reason?: LocationFailureReason
): Promise<boolean> {
  if (!isNativeApp()) return false;
  try {
    const optionAndroid =
      reason === "unavailable"
        ? AndroidSettings.Location
        : AndroidSettings.ApplicationDetails;
    await NativeSettings.open({
      optionAndroid,
      optionIOS: reason === "unavailable" ? IOSSettings.LocationServices : IOSSettings.App,
    });
    return true;
  } catch {
    return false;
  }
}

export function getIOSUnblockInstructions(): string {
  return "iPhone / iOS Safari Instructions:\n1. Tap the 'aA' or Settings icon on the left of your Safari address bar.\n2. Tap 'Website Settings'.\n3. Set 'Location' to 'Ask' or 'Allow'.\n4. Refresh the page and try again.";
}
