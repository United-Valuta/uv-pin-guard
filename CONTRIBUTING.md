# Contributing

Thank you for helping. Contributions are accepted under the project licence (Apache-2.0 OR MIT).

## Rules
1. **Developer Certificate of Origin.** Sign off every commit (`git commit -s`), certifying that you wrote the change
   or have the right to submit it (https://developercertificate.org/).
2. **Defensive only.** No tools that read PINs from video, sound or heat. No real PINs and no recordings of people.
3. **No third-party model weights, no biometric data**, and no code under a licence incompatible with Apache-2.0/MIT.
4. **Every defence comes with a test** that fails without it. The simulator must keep stating what still leaks.
5. **Zero runtime dependencies.** Only the browser and the Node.js standard library.
6. **Honest claims.** No "AI-proof", "unbreakable", "certified" or detection rates without published evidence.

## Before you open a pull request
```
npm test
npm run benchmark
```
Both must pass. Security bypasses go to SECURITY.md, not to a public pull request.
