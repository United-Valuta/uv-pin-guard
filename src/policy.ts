import { MAX_LENGTH, MIN_LENGTH } from "./entry.ts";

export function isPinShape(pin: unknown): pin is string {
  return typeof pin === "string" && new RegExp(`^[0-9]{${MIN_LENGTH},${MAX_LENGTH}}$`).test(pin);
}

/**
 * PINs to refuse when someone chooses one. Fewer than three different digits is refused because the hand then
 * leaves very few candidates, even on a scrambled pad: 1111 leaves only ten. Not a complete list of popular PINs.
 */
export function isWeakPin(pin: string): boolean {
  if (!isPinShape(pin)) return true;
  if (new Set(pin).size < 3) return true;
  const steps = new Set([...pin].slice(1).map((d, i) => (Number(d) - Number(pin[i]) + 10) % 10));
  if (steps.size === 1) return true; // 1234, 9876, 2468
  return /^(?:19|20)[0-9]{2}$/.test(pin); // a year
}

/** WAIT: tried again too soon. The PIN was not checked and the try was not counted. */
export type PinOutcome = "OK" | "WRONG_PIN" | "WAIT" | "LOCKED" | "INVALID_INPUT";
export type AccessDecision = "ALLOW" | "DENY";

/**
 * A PIN alone is never enough. Access needs the PIN AND proof of a key that cannot leave the device, such as a passkey
 * or a hardware-backed key that signed a fresh challenge from your server. Anything unclear is DENY.
 */
export function decideAccess(evidence: { pin: PinOutcome; deviceKeyVerified: boolean }): AccessDecision {
  return evidence.pin === "OK" && evidence.deviceKeyVerified === true ? "ALLOW" : "DENY";
}
