// How a punch gets its location without keeping anyone waiting at the door.
//
// One high-accuracy reading with a 15-second limit used to be the only try. A
// phone indoors, or one just out of a pocket, can miss it while holding a
// perfectly good reading from seconds earlier, and the person was told to turn
// on a GPS that was already on. Pure logic: the phone calls and the clock are
// passed in, so every path is testable without a phone (qa/punch-location).
//
// The order, moving on as soon as each has had its moment:
//   one from the last 10 s · a new one (5 s) · one from the last 30 s · new or
//   network, whichever comes first (4 s) · one from the last 2 min · a vague new
//   one · anything at all (up to 15 s)
//
// A reading that is not brand new, or too vague, is marked `quick`. If the server
// refuses it, punch-send.ts waits for a proper one before anyone is told.

import type { Coords, LocationFailureReason, LocationResult } from "./geolocation";

export type RecentFix = { coords: Coords; at: number };

/** Taken while they were on this screen: no point asking the phone again. */
export const AS_GOOD_AS_NEW_MS = 10_000;
/** After this long without a new reading, stop making the person wait. */
export const FRESH_WAIT_MS = 5000;
/** Somebody standing here was here this recently too. */
export const JUST_NOW_MS = 30_000;
/** How long the network reading gets once the GPS has been slow. */
export const NETWORK_WAIT_MS = 4000;
/** The oldest reading worth sending when there is nothing better. */
export const RECENT_FIX_MS = 120_000;
/** Longest the whole thing may take. */
export const GIVE_UP_MS = 15_000;
/** Vaguer than this places nobody. The server's own limit (PUNCH_MAX_ACCURACY_M). */
export const VAGUE_M = 150;

/** Failures the person has to fix themselves. Waiting longer cannot help. */
export const isHardFailure = (r: LocationFailureReason) => r !== "timeout";

/** Good enough to place somebody. Unknown accuracy is the server's to judge. */
export const isUsable = (c: Coords) => c.accuracy == null || c.accuracy <= VAGUE_M;

export interface PunchFixDeps {
  /** A new high-accuracy reading (may show the permission prompt). */
  fresh: () => Promise<LocationResult>;
  /** A quick network-based reading. Never prompts. */
  coarse: () => Promise<LocationResult>;
  /** The newest usable reading the app has already had. */
  recent: () => RecentFix | null;
  now?: () => number;
  wait?: (ms: number) => Promise<void>;
}

const TIMED_OUT: LocationResult = {
  ok: false,
  reason: "timeout",
  message: "Timed out while getting your location.",
};

export async function getPunchFix(deps: PunchFixDeps): Promise<LocationResult> {
  const now = deps.now ?? Date.now;
  const wait = deps.wait ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const started = now();
  const within = <T>(p: Promise<T>, ms: number) => Promise.race([p, wait(ms).then(() => null)]);
  const held = (maxAge: number): LocationResult | null => {
    const last = deps.recent();
    const age = last ? now() - last.at : -1;
    return last && age >= 0 && age <= maxAge
      ? { ok: true, coords: last.coords, at: last.at, quick: true }
      : null;
  };

  const current = held(AS_GOOD_AS_NEW_MS);
  if (current) return current;

  const fresh = deps.fresh().catch(() => TIMED_OUT);
  const first = await within(fresh, FRESH_WAIT_MS);
  if (first && (first.ok ? isUsable(first.coords) : isHardFailure(first.reason))) return first;

  const justNow = held(JUST_NOW_MS);
  if (justNow) return justNow;

  // The first usable reading, a hard failure of the GPS, or null once both are
  // done. The network lookup failing says nothing about the GPS.
  const either = new Promise<LocationResult | null>((resolve) => {
    let finished = 0;
    const done = () => { if (++finished === 2) resolve(null); };
    void fresh.then((r) => {
      if (r.ok ? isUsable(r.coords) : isHardFailure(r.reason)) resolve(r);
      else done();
    });
    deps.coarse().catch(() => TIMED_OUT).then((r) => {
      if (r.ok && isUsable(r.coords)) resolve({ ...r, quick: true });
      else done();
    });
  });
  const second = await within(either, NETWORK_WAIT_MS);
  if (second) return second;

  const older = held(RECENT_FIX_MS);
  if (older) return older;

  // A vague new reading is still worth sending: the server may know from the
  // phone's tracker that they are inside. `quick`, so if it does not, they get
  // one more try before anyone is refused.
  if (first?.ok) return { ...first, quick: true };

  return (await within(either, Math.max(0, GIVE_UP_MS - (now() - started)))) ?? TIMED_OUT;
}
