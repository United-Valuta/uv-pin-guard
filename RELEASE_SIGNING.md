# Release signing

Status: **prepared, not used yet**. No release of this package has been signed so far. The workflow
`.github/workflows/release.yml` starts from a version tag and signs without a stored key: GitHub's identity token gets a
short-lived certificate from Sigstore, and the attestation is recorded in a public log.

Check a release, once there is one:
```
gh release download <tag> --repo United-Valuta/uv-pin-guard --dir release
gh attestation verify release/uv-pin-guard-<tag>.tar.gz --repo United-Valuta/uv-pin-guard \
  --signer-workflow United-Valuta/uv-pin-guard/.github/workflows/release.yml --source-ref refs/tags/<tag>
```
This shows which workflow, repository and tag made the file. It does not show that the code is free of mistakes.
