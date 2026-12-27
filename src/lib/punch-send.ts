// Sending a punch or a lunch tap so that a moment's bad luck is not a refusal.
//
// Two things used to turn into "the app does not work" for somebody standing at
// their desk: a phone changing from mobile data to the office Wi-Fi, offline for
// a second or two exactly at arrival; and a position that was a little old. Both
// get one quiet second try here. Nothing is ever sent more than that: the server
// queues one person's taps and answers a repeat with "already punched in".

/** Give up on one attempt after this. The caller then asks what was recorded. */
export const SEND_TIMEOUT_MS = 45_000;
/** How long a dropped connection may take to come back before it is an error. */
export const RECONNECT_MS = 5000;

export interface Placed {
  location: { lat: number; lng: number } | null;
  accuracy: number | null;
  address: string;
  /** When the reading was taken, not when it was sent. */
  fixAt: string;
}

interface SendError {
  /** The server sends `distance` with "too far away", `accuracy` with "too vague". */
  response?: { data?: { distance?: unknown; accuracy?: unknown } };
  code?: string;
}

export interface SendDeps<T> {
  post: (place: Placed) => Promise<T>;
  /** Where they are right now, or null when the phone cannot say. */
  readAgain: () => Promise<Placed | null>;
  online?: () => boolean;
  wait?: (ms: number) => Promise<void>;
}

/** One attempt, and one more if the connection dropped before any answer came. */
async function overTheNetwork<T>(place: Placed, deps: SendDeps<T>): Promise<T> {
  const online = deps.online ?? (() => typeof navigator === "undefined" || navigator.onLine !== false);
  const wait = deps.wait ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  for (let attempt = 1; ; attempt++) {
    for (let waited = 0; !online() && waited < RECONNECT_MS; waited += 500) await wait(500);
    try {
      return await deps.post(place);
    } catch (e) {
      const err = e as SendError;
      const noAnswer = !err?.response && err?.code !== "ECONNABORTED";
      if (!noAnswer || attempt === 2) throw e;
      await wait(1000);
    }
  }
}

/**
 * Send it. If the server refuses the place (too far away, or too vague to say)
 * on a reading that was not taken just now, read the position again and send
 * once more, so nobody is refused on where they were a minute ago.
 */
export async function sendPlaced<T>(place: Placed, exact: boolean, deps: SendDeps<T>): Promise<T> {
  try {
    return await overTheNetwork(place, deps);
  } catch (e) {
    const answer = (e as SendError)?.response?.data;
    if (exact || (answer?.distance == null && answer?.accuracy == null)) throw e;
    const now = await deps.readAgain();
    if (!now) throw e;
    return overTheNetwork(now, deps);
  }
}
