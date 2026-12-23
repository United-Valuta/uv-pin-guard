# United Valuta PIN Guard

A PIN pad for the web whose digits change place, and a server-side PIN check with an attempt limit. On a normal pad, the
position of a hand gives away the digit. Here it does not. Zero runtime dependencies.

> **Status: preview (0.x).** Tested internally, not independently audited, not certified. It makes deriving a PIN from
> hand movements **much harder**. It does not make a PIN safe on its own: always combine it with a passkey or another
> key that cannot leave the device.

## Why
Research since 2013 has shown that PINs can be derived from video of a typing hand, sound, heat and motion sensors, even
when the screen or the keys are covered. AI models may make this easier. See [THREATS.md](THREATS.md) for what is
measured and what is only claimed.

## What it does
| Part | File | What it does |
|---|---|---|
| Moving digits | `src/layout.ts`, `src/entry.ts` | New random layout for every entry, or after every digit (`reshuffle: "digit"`), from the browser's cryptographic random source |
| PIN pad | `src/pad.ts` | Buttons only: no input field, no key listeners, no sound, no vibration, no press highlight. Goes blank after the last digit. Drops a half-typed PIN when the page is hidden |
| Server check | `src/server.ts` | Slow hash plus a secret server key, constant-time comparison, attempts counted before the check so parallel guesses do not slip through. A second limit on all wrong tries, which neither time nor a correct PIN clears. After the 4th wrong PIN in a row a wait that keeps growing |
| Rules | `src/policy.ts` | Refuses very easy PINs. Access needs the PIN **and** a verified device key |

## What the simulator shows
`npm run benchmark` takes the worst case for the hand: an observer who knows every position exactly but cannot see the
screen. For 4-digit PINs that are all equally likely:

| Pad | Best observer, 3 tries | Same, easy PINs refused |
|---|---|---|
| Fixed | 100% | 100% |
| New layout per entry | 0.45% | 0.23% |
| New layout per digit | 0.03% | 0.03% |

The server allows at most N wrong tries between two strong re-authentications (a passkey or biometrics on the device, or
account recovery). Neither time nor a correct PIN starts that count again. The chance within those N tries, easy PINs refused:

| N (`maxTotal`) | Layout per entry | Layout per digit |
|---|---|---|
| 10 | 0.77% | 0.11% |
| 20 (default) | 1.54% | 0.22% |

With 6 digits, over all PINs: about 0.2% and 0.001% for N = 10, and about 0.4% and 0.002% for N = 20.

Every strong re-authentication starts a new count, so someone who goes on unnoticed gets N more tries each time. Tell the
owner about wrong tries (`wrongTries`), and ask for a new PIN after a block.

> **Version 0.1.0 understated this risk. Please upgrade to 0.1.1 or later.** Its limit opened again by itself after 30 days, so its 1.54%
> was per 30 days, not in total. Someone able to try on the owner's device all year could reach about 20% with 4 digits
> and one layout per entry (13 times 20 tries).

This is a calculation about positions, not a test with real video or a real AI model. People do not choose PINs evenly,
so real figures are higher ([THREATS.md](THREATS.md)). With one layout per entry, the hand still shows which presses were the same key: `1111`
leaves only 10 candidates. That is why such PINs are refused.

## What it does not stop
- **Someone who sees the screen as well as the hand.** They read the PIN directly. Shield the screen.
- **Screenshots and screen recording on the web.** A web page cannot block them. In an Android app, use `FLAG_SECURE`.
- **Malware on the device, a hostile script in the page, or a phishing page** that shows its own pad.
- **Payment terminals and cash machines.** This is for your own website, not for someone else's hardware.

## Use it
In the browser:
```ts
import { createPinPad } from "@united-valuta/pin-guard";
const pad = createPinPad(document.querySelector("#pin")!, {
  length: 6,
  onComplete: async (pin) => { await sendOverHttps(pin); pad.reset(); }, // never log or store the PIN
});
```
On the server:
```ts
import { createPinVerifier } from "@united-valuta/pin-guard/server";
import { decideAccess } from "@united-valuta/pin-guard";
const pins = createPinVerifier({ serverKey, store, maxAttempts: 5, maxTotal: 20 }); // serverKey: 32+ random bytes, not in the database
const { outcome, attemptsLeft, retryAfterMs, wrongTries = 0 } = await pins.verify(accountId, pin, record);
if (outcome === "OK" && wrongTries >= 5) {
  show(`After ${attemptsLeft} more mistakes you will need your passkey.`); // and offer the passkey right away
}
const access = decideAccess({ pin: outcome, deviceKeyVerified }); // from your own passkey check on a fresh challenge
```
- `store.reserve` must check the wait, add one attempt and return the totals in a single atomic step. `store.settle` must subtract, not set to
  zero. The totals must never expire. The comments in `src/server.ts` say exactly what each has to do.
- After the last wrong try, in a row or in total, the PIN stays blocked. Only `pins.resetAfterStrongReauth(accountId)` lifts that.
  Call it after a passkey or biometric check on the device, or account recovery, never after a PIN alone.
- An owner's own typing mistakes count too, and they add up. The example warns from 5 wrong tries on. Once the owner has used
  the passkey, call `resetAfterStrongReauth`, so they do not block themselves.
- Wrong PINs in a row make the next try wait: 30 seconds after the 4th, then 1, 5 and 15 minutes, 1 hour, and 3 hours after
  the 9th. A correct PIN ends the waiting. With the default `maxAttempts` of 5 the account locks at the 5th, so the longer
  waits only count if you raise it (10 at most). Tell people how long to wait: `retryAfterMs`. Change the steps with `waits`.
- If you raise `cost` later, list the previous value in `olderCosts`, so old records keep working and timing stays equal.
- Anyone who knows an account name can use up its attempts. Check the device key first, so strangers cannot lock people out.
- Use 6 digits or more where you can.

**Accessibility.** The keys work with a keyboard and carry their digit as text for screen readers. A moving pad is still
harder for many people, and spoken digits can be overheard. Always offer a passkey or biometric unlock on the device as
an equal way in, not as a fallback.

The source is TypeScript. `npm run build` makes plain JavaScript in `dist/`, and `demo/index.html` shows the pad.

## Security and licence
Report vulnerabilities privately: [SECURITY.md](SECURITY.md) or security@unitedvaluta.com.
Apache-2.0 OR MIT, at your option.
