# PINs derived from video, sound, heat and sensors

Last checked: 2026-12-23. **Measured** means published research with a described method. **Claimed** means a report that
we could not verify. **Our inference** is our own reasoning.

## Claimed: a general AI model reads PINs from hand video
- In December 2026, Dutch media reported, with De Telegraaf as the source, that a new ChatGPT model can derive a PIN from
  video even when the phone screen is not visible. We did not read the original article.
- The reports go back to a test that a company posted itself: 5 clips, and in 4 of them the right 4-digit PIN was among
  the first 10 guesses ([Samsung Magazine](https://samsungmagazine.eu/en/2026/12/16/gpt-6-3-astra/)).
- The method was not fully published, and the clips had sound, so the hand alone is not proven to be the source. Two
  attempts by journalists to repeat it reportedly did much worse
  ([Welingelichte Kringen](https://www.welingelichtekringen.nl/tech/chatgpt-pincode-aflezen-duim-bankrekening)).
- Five clips say little about how often it works. **Status: unverified.**

## Measured: the attack type is real and older than these models
| Channel | Result in the study | Source |
|---|---|---|
| Video of a covered hand at a cash machine | 30% of 5-digit PINs within 3 tries, with a specially trained model and the same type of PIN pad; people managed 7.92% on average | [Cardaioli et al., USENIX Security 2022](https://www.usenix.org/conference/usenixsecurity22/presentation/cardaioli) |
| Phone camera and microphone, by an app on the phone | More than 50% of 4-digit PINs within 5 tries, from a set of 50 | [Simon and Anderson, 2013](https://www.cl.cam.ac.uk/~rja14/Papers/pinskimmer_spsm13.pdf) |
| Sound of taps, by the device's own microphones | 31 of 50 4-digit PINs within 20 tries on a phone | [Shumailov et al., 2019](https://ar5iv.labs.arxiv.org/html/1903.11137) |
| Heat left on a computer keyboard | Success depends strongly on time, password length and key material | [ThermoSecure, University of Glasgow, 2022](https://www.gla.ac.uk/news/headline_885914_en.html) |

These are laboratory results with small groups. They are not rates for daily life.

## Our inference
- These channels mostly reveal **where** someone pressed. If the position no longer fixes the digit, most of that
  information is lost. This package builds on that.
- What stays visible: which presses were the same key (with one layout per entry), the length, and the rhythm.
- Scripts in the same web page can see the place of each click on the pad, just like someone who watches the hand. They do
  not see the digit through ordinary listeners, but the pad is **not** a defence against a hostile script or malware: that
  can replace the pad or read the screen.
- General AI models may lower the skill an attacker needs. We have not measured this, and we have not tested this
  package against real video or an AI model.
- The strongest step is not a better pad but needing more than the PIN: a key that cannot leave the device, and a server
  that stops after a few attempts.

- A refused try shows whether there were wrong tries lately. During a wait, it also shows that the owner has not signed in
  since. It does not show whether the account has a PIN.
- Every strong re-authentication by the owner gives a guesser a new set of tries. README.md gives the chance per set.
- Version 0.1.0 understated the risk of slow guessing: its limit opened again after 30 days. Fixed in 0.1.1.

## People do not choose PINs evenly
Our percentages assume that every PIN is equally likely. In reality some are far more popular. In a study of banking PINs
people chose themselves, a thief who knows the owner's date of birth was estimated to succeed once in every 11 to 18
stolen wallets, and refusing popular PINs did not solve that
([Bonneau, Preibusch and Anderson, 2012](https://www.cl.cam.ac.uk/~rja14/Papers/BPA12-FC-banking_pin_security.pdf)).
This package refuses only very easy PINs and years; it does not know anyone's birthday. We have no figure for how popular
PINs and hand positions work together: that is an open gap.

## What we advise
1. Make a passkey, or biometrics that stay on the device, the default. Keep a PIN only as a fallback.
2. Ask for at least 6 digits. Move people with a 4-digit PIN at their next unlock: explain why, and do not lock them out.
3. Never give access on a PIN alone. Always check a key that cannot leave the device as well.
4. Limit the attempts on the server, with a waiting time that grows. This package has a
   limit in a row, a limit on all wrong tries that only a strong re-authentication clears, and a growing wait.
