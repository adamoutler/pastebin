# Security Policy

## Supported Versions

Security fixes and dependency updates are applied on the default branch (`master`) and published container images (`ghcr.io/adamoutler/pastebin:latest` and `docker.io/adamoutler/pastebin:latest`).

| Version / Branch | Supported | Runtime Baseline |
| :--- | :---: | :--- |
| `master` (`latest` container) | Yes | Node.js 26 LTS (`bookworm-slim`, digest-pinned) |
| Legacy Node.js `< 22.0.0` | No | End of life / unsupported |

## Automated Supply-Chain Controls

- **Dependabot Alerts & Automated Security Updates:** Enabled on GitHub for immediate CVE remediation across `npm`, `pip`, `docker`, and `github-actions`.
- **Cryptographic Pinning:**
  - `package-lock.json` enforces `sha512` integrity verification with `npm ci --ignore-scripts`.
  - `requirements-dev.txt` enforces `sha256` verification with `pip install --require-hashes`.
  - `Dockerfile` pins the multi-architecture `node:26-bookworm-slim` base image by OCI `sha256` digest.
  - All GitHub Actions are pinned to immutable 40-character commit SHAs.
  - Self-hosted client bundles (`/vendor/mermaid.min.js`) enforce both SHA-384 Subresource Integrity (SRI) at runtime and SHA-256 verification in automated tests.
- **Static & Secret Analysis:** GitHub CodeQL (`actions`, `javascript-typescript`, `python`), Dependency Review on pull requests, and Secret Scanning with Push Protection are active on this repository.

## Reporting a Vulnerability

Do not report security vulnerabilities in public GitHub issues.

Use GitHub Private Vulnerability Reporting to submit a confidential advisory:
- https://github.com/adamoutler/pastebin/security/advisories/new

Include reproduction steps, affected endpoints or configurations, and impact assessment. Reports are triaged promptly and fixed before public disclosure.
