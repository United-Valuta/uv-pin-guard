# Changelog

## 0.1.2-preview.1
- Fixed a rare race: a correct PIN that finished just after a reset could take one later wrong try off the count.
- **Change your store:** `reserve` must also return `generation`, `clear` must raise it, and `settle` must ignore an older one. A
  store without it is refused, so nobody gets in by accident.
- README: how to warn owners before they block themselves with their own typing mistakes.

## 0.1.1-preview.1
**Advisory: everyone who uses the server part of 0.1.0 should upgrade.** Its limit of 20 wrong tries opened again by itself after 30
days, and the README understated what that means: 1.54% was per 30 days, not in total. Someone able to keep trying on the
owner's device could reach about 20% in a year (4 digits, one layout per entry).
- The limit on all wrong tries no longer expires. Only the new `resetAfterStrongReauth` clears it. `maxTotal` replaces
  `maxRecent` and `windowMs`; the old options are refused, not ignored.
- Waiting time that grows with every wrong PIN in a row: 30 seconds after the 4th, up to 3 hours after the 9th. A try inside
  the wait gives `WAIT`; the PIN is not checked and the try is not counted. A correct PIN ends the waiting.
- **Change your store:** `reserve` gets the limits and returns `counted`, `streak`, `total` and `waitMs`, and `clear` is new. An
  old store is refused, so nobody gets in by accident. Carry old wrong tries over into `total`, or start at 0.
- Results have two new fields: `retryAfterMs`, and `wrongTries` after a correct PIN, so you can warn the owner.
- The simulator record says whether the source had local changes; the release workflow refuses a record that had.
- The documents now say that releases are signed.

## 0.1.0-preview.1
- First preview: PIN pad with moving digits, server-side PIN check with two attempt limits, and a simulator that shows what hand positions still reveal.
