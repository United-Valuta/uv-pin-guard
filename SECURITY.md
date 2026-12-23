# Security policy: United Valuta PIN Guard

This code is **tested internally and has not had an independent audit.** It is not
certified. It makes deriving a PIN from hand movements much harder; it does not make it impossible.

## Report a vulnerability
- Contact: **security@unitedvaluta.com**. Please do not open a public issue for vulnerabilities.
- Include: affected version/commit, steps or a minimal proof of concept, and impact.
- We agree a disclosure date with you: at most 90 days after your report, earlier once a fix is out.
- In scope: a way to learn digits from hand positions beyond what README.md states, to pass the attempt limit, or to get access without the device key.

## Response targets
Targets, not a contractual service level. Times run from receipt of your report.

| Step | Target |
|---|---|
| Acknowledge | ≤ 72 hours |
| Triage and severity (CVSS v4.0) | ≤ 7 days |
| Fix or mitigation, critical / high | ≤ 30 / 60 days |
| Fix or mitigation, medium / low | ≤ 90 days or the next release |
| Advisory (GitHub Security Advisory, CVE where applicable) | with the fix |

## Out of scope
- Attacks listed under "What it does not stop" in README.md.
- Social engineering of United Valuta staff, physical attacks, denial of service against United Valuta services.
- Testing against systems you do not own or are not authorised to test.

## Supported versions
| Version | Supported |
|---|---|
| 0.x (preview) | latest release only |
