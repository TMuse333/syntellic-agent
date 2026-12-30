/**
 * A CODE FOR A CONNECTION, to limit junk without keeping anyone's address.
 *
 * The IP address is mixed with a random value that is made new each day (UTC)
 * and deleted after it, so the code can't be turned back into the address, not
 * even by trying all of them, and one day's code says nothing about the next.
 * The address itself is never stored or logged.
 */
import { createHash, randomBytes } from "node:crypto";
import { utcDay } from "./store";

export function connectionCoder(saltFor: (day: string, fresh: string) => Promise<string>): (ip: string, now: number) => Promise<string> {
  let today: { day: string; salt: string } | null = null;

  return async (ip, now) => {
    const day = utcDay(now);
    if (today?.day !== day) {
      const fresh = randomBytes(32).toString("hex");
      // Without the shared value the limits hold per server only, which beats dropping the hit.
      const salt = await saltFor(day, fresh).catch(() => fresh);
      today = { day, salt };
    }
    return createHash("sha256").update(`${today.salt}|${ip}`).digest("hex").slice(0, 32);
  };
}
