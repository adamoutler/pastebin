# Adam Outler's Pastebin

A security-hardened, self-hosted Node.js pastebin with zero-execution client-side Markdown rendering, bounded social preview image generation, dynamic `/llms.txt` documentation, and an installable cross-harness Agent Skill.

Originally derived from [haste-server](https://github.com/seejohnrun/haste-server) and [Hastebin Plus](https://github.com/MarvinMenzerath/HastebinPlus), this repository has significantly diverged in its security model, frontend runtime, preview pipeline, API validation, and AI agent integration.

## Key Features

- **Plain Text and Code Viewer:** Dark-mode monospace viewer with line numbers, raw text endpoint (`/raw/:id`), one-key duplication (`Ctrl + D`), and CSPRNG 16-character paste keys (`crypto.randomInt`).
- **Zero-Execution Markdown Rendering:**
  - Automatically detects Markdown documents (YAML/TOML front matter, headings, fenced code blocks, GFM tables, lists, task lists, blockquotes) while avoiding false positives on source code, scripts, YAML configs, and diffs.
  - Parses YAML (`---`) and TOML (`+++`) front matter into a dark-mode metadata table and extracts `title` and `description` for Open Graph and Twitter metadata.
  - Renders strictly via `document.createElement` and `textContent` (zero `innerHTML`, `outerHTML`, or `.html()` sinks). Raw HTML and `<script>` tags render as literal text, and image syntax `![alt](url)` remains literal text to prevent unsolicited requests.
  - Links enforce an explicit protocol allowlist (`https:`, `http:`, `mailto:`, `#anchor`) with `rel="noopener noreferrer nofollow"`.
  - Top-right `RAW` button in Markdown reading mode provides one-click access to `/raw/:id`.
  - Toggle between rendered Markdown and plain text with the `MD` toolbar button or `Ctrl + Shift + M`, or preview while writing with the `Write`/`Preview` toggle.
- **Zero-CDN Vanilla ES5 Frontend & Strict CSP:**
  - External jQuery CDN dependencies have been removed. The client runs in pure ES5 vanilla JavaScript using `XMLHttpRequest` (compatible with both modern browsers and headless `--jitless` Chromium capture).
  - Served with `Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none';`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, and `X-Frame-Options: DENY`.
- **Hardened `780x600` Social Preview Pipeline:**
  - Generates Open Graph preview PNGs (`/images/:id.png`) through a serialized, bounded in-process queue (`lib/image_generator.js`) with zero shell invocation (`spawn` with `shell: false`), jitless loopback-locked headless Chromium dropped to `nobody`, `tini` PID 1 zombie reaping, and ImageMagick resource limits.
  - Uses a dedicated `?preview=1` mode that caps server payloads to 80 lines / 8,192 characters and locks the viewport to avoid oversized captures that exceed ImageMagick height policies.
  - Stages images on the same filesystem inside `static/images/.tmp/` with PNG magic-header validation and atomic `rename(2)` commits.
  - Automatically detects and regenerates missing or oversized/corrupt (`> 1.5 MiB`) legacy preview PNGs, and serves fallback `codeicon.png` strictly with `Cache-Control: no-store` so reverse proxies never cache temporary fallbacks.
- **Dynamic `/llms.txt` v2.1 & Installable Agent Skill:**
  - Serves an `llmstxt.org` v2.1 compliant `/llms.txt` index, `/llms-full.txt` full operational manual, versioned `/skill.md` (aliases `/SKILL.md`, `/skill/SKILL.md`), deterministic `/skill.tar.gz` (alias `/skill/pastebin.tar.gz`), and dynamic `/skill.sha256` (alias `/skill/SHA256SUMS`) checksums using the strictly validated `Host` header (or socket IP when `Host` is absent).
  - Includes a compact robot-head `llms` button on the bottom right of the main toolbar linking directly to `/llms.txt`.
  - Rejects malformed or hostile headers and defaults to `<Domain or IP>:<port>` so injected payloads can never enter generated `curl` commands, Markdown, or archives.

## Dynamic `/llms.txt` and Agent Skill

Every endpoint below adapts automatically to the domain or IP used to access the server, and falls back to `<Domain or IP>:<port>` if no valid host or IP is available.

### Read LLM Instructions
```bash
# llmstxt.org v2.1 compliant index
curl -fsS 'https://<Domain or IP>:<port>/llms.txt'

# Full operational manual
curl -fsS 'https://<Domain or IP>:<port>/llms-full.txt'
```

### Post a Paste with `curl`
Always use `--data-binary` so newlines and formatting stay intact:

```bash
# From a file
KEY=$(curl -fsS -X POST 'https://<Domain or IP>:<port>/documents' --data-binary @notes.md | jq -r '.key')
echo "View: https://<Domain or IP>:<port>/${KEY}"
echo "Raw:  https://<Domain or IP>:<port>/raw/${KEY}"

# From stdin
printf '%s\n' 'Hello from curl' | curl -fsS -X POST 'https://<Domain or IP>:<port>/documents' --data-binary @-
```

### Install the Reusable Agent Skill (v1.0.0)
Download once into a temporary directory, verify SHA-256 on that exact file, and extract or copy only after verification succeeds. Use `$HOME/.claude/skills` (Claude Code) or `$HOME/.agents/skills` (Antigravity, Gemini CLI, OpenAI Codex), or `./.claude/skills` / `./.agents/skills` for a project-local install:

```bash
# Verified archive install
(
  set -euo pipefail
  SKILL_DIR="${SKILL_DIR:-$HOME/.agents/skills}"   # or "$HOME/.claude/skills"
  TMPDIR=$(mktemp -d)
  trap 'rm -rf "$TMPDIR"' EXIT
  curl -fsSL 'https://<Domain or IP>:<port>/skill.tar.gz' -o "$TMPDIR/pastebin-skill.tar.gz"
  curl -fsSL 'https://<Domain or IP>:<port>/skill.sha256' -o "$TMPDIR/SHA256SUMS"
  (cd "$TMPDIR" && grep '  pastebin-skill\.tar\.gz$' SHA256SUMS | sha256sum -c -)
  mkdir -p "$SKILL_DIR"
  tar -xzf "$TMPDIR/pastebin-skill.tar.gz" -C "$SKILL_DIR"
)

# Verified direct SKILL.md install
(
  set -euo pipefail
  SKILL_DIR="${SKILL_DIR:-$HOME/.agents/skills}/pastebin"   # or "$HOME/.claude/skills/pastebin"
  TMPDIR=$(mktemp -d)
  trap 'rm -rf "$TMPDIR"' EXIT
  curl -fsSL 'https://<Domain or IP>:<port>/skill.md' -o "$TMPDIR/SKILL.md"
  curl -fsSL 'https://<Domain or IP>:<port>/skill.sha256' -o "$TMPDIR/SHA256SUMS"
  (cd "$TMPDIR" && grep '  SKILL\.md$' SHA256SUMS | sha256sum -c -)
  mkdir -p "$SKILL_DIR"
  cp "$TMPDIR/SKILL.md" "$SKILL_DIR/SKILL.md"
)
```

### Verify Skill Checksums
All skill endpoints return `X-Skill-Version`, and `/skill.md` plus `/skill.tar.gz` emit `X-Content-SHA256` and `ETag` matching `/skill.sha256`:

```bash
(
  set -euo pipefail
  TMPDIR=$(mktemp -d)
  trap 'rm -rf "$TMPDIR"' EXIT
  curl -fsSL 'https://<Domain or IP>:<port>/skill.md' -o "$TMPDIR/SKILL.md"
  curl -fsSL 'https://<Domain or IP>:<port>/skill.tar.gz' -o "$TMPDIR/pastebin-skill.tar.gz"
  curl -fsSL 'https://<Domain or IP>:<port>/skill.sha256' -o "$TMPDIR/SHA256SUMS"
  (cd "$TMPDIR" && sha256sum -c SHA256SUMS)
)
```

Note: because `SKILL.md` is generated dynamically with the accessed host or IP, same-origin SHA-256 digests protect against truncation and transit corruption rather than server compromise. For out-of-band trust, audit against this repository.

The archive is built purely in memory with Node.js `zlib` and a POSIX `ustar` writer (`mtime=0`, `uid=0`, `gid=0`) containing only `pastebin/` and `pastebin/SKILL.md`.

## Lifecycle & Limits

- **Retention:** Pastes persist indefinitely on disk with no automatic TTL or expiration.
- **Immutability:** Pastes cannot be modified or deleted via public API (no `DELETE` or `PUT` endpoints). Duplicating (`Ctrl + D`) or re-posting creates a new key.
- **Size Limits:** Maximum paste size is `5000000` bytes (`400` empty, `413` oversized).
- **Rate Limits:** No application-layer rate limiter is enforced (governed by the upstream reverse proxy). Preview image generation is bounded to 1 concurrent worker and 32 queued jobs without failing `POST /documents`.

## HTTP API Reference

| Method | Path | Response | Notes |
| :--- | :--- | :--- | :--- |
| `POST` | `/documents` | `200 {"key":"..."}` | Rejects empty body (`400`) and oversized body (`413`) |
| `GET` | `/documents/:id` | `200 {"data":"...","key":"..."}` | Supports `?preview=1` (80 lines / 8 KB cap + `isMarkdown`) |
| `GET` | `/raw/:id` | `200 text/plain; charset=utf-8` | Raw paste content with `nosniff` |
| `GET` | `/:id` | `200 text/html; charset=utf-8` | Web viewer with dynamic Open Graph / Twitter metadata |
| `GET` | `/images/:id.png` | `200 image/png` | `780x600` preview PNG; `no-store` fallback while pending |
| `GET` | `/llms.txt` | `200 text/plain; charset=utf-8` | `llmstxt.org` v2.1 compliant index (`no-store`) |
| `GET` | `/llms-full.txt` | `200 text/plain; charset=utf-8` | Full operational manual (`no-store`) |
| `GET` | `/skill.md` | `200 text/markdown; charset=utf-8` | Versioned Agent Skill (`SKILL.md` / `/skill/SKILL.md`, inline) |
| `GET` | `/skill.tar.gz` | `200 application/gzip` | Deterministic `pastebin/SKILL.md` archive (`/skill/pastebin.tar.gz`) |
| `GET` | `/skill.sha256` | `200 text/plain; charset=utf-8` | `sha256sum -c` digests (`/skill/SHA256SUMS`) |

## Keyboard Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `Ctrl + S` | Save current paste |
| `Ctrl + N` | New paste (Writing Mode) |
| `Ctrl + D` | Duplicate locked paste into editor |
| `Ctrl + Shift + R` | Open raw text view (`/raw/:id`) |
| `Ctrl + Shift + M` | Toggle Markdown view / Writing preview |
| `Ctrl + Shift + T` | Share paste link |

## Deployment

### Docker
```bash
git clone https://github.com/adamoutler/pastebin.git
cd pastebin
docker build -t pastebin .
docker run --name pastebin \
  -v pastebin-pastes:/opt/pastebin/data \
  -v pastebin-images:/opt/pastebin/static/images \
  -p 7777:7777 \
  -d pastebin
```

The container uses digest-pinned `node:26-bookworm-slim` (mitigating CVE-2026-111497 and upgrading off soon-EOL Node 22), `tini` as PID 1 to reap child processes, a hardened ImageMagick `policy.xml`, and `npm ci --omit=dev --ignore-scripts`. Existing MD5-hashed paste volumes remain directly compatible.

### Bare Metal
```bash
git clone https://github.com/adamoutler/pastebin.git
cd pastebin
npm ci
npm test
npm start
```

Requires Node.js `>=22.0.0` (Node.js 26 LTS recommended). Preview image generation additionally requires `chromium` and `imagemagick` (`convert`). Set `DISABLE_IMAGE_GEN=1` to run without headless preview rendering.

## Configuration

### `config.js`
| Key | Description | Default |
| :--- | :--- | :--- |
| `host` | Interface to bind | `0.0.0.0` |
| `port` | TCP port to listen on | `7777` |
| `dataPath` | Directory for MD5-keyed paste files | `./data` |
| `keyLength` | Generated paste key length | `16` |
| `maxLength` | Maximum paste size in bytes/chars | `5000000` |
| `staticMaxAge` | Static asset cache duration in milliseconds (`serve-static` v2) | `86400` |
| `compressStaticAssets` | Minify `static/*.js` and `static/*.css` at startup | `true` |
| `documents` | Static documents loaded on startup (never expire) | `{ "about": "./README.md" }` |

### Environment Variables
| Variable | Description | Default |
| :--- | :--- | :--- |
| `HOST` | Overrides `config.host` | `config.host` |
| `PORT` | Overrides `config.port` | `config.port` |
| `IMAGES_DIR` | Overrides the preview image output directory | `./static/images` |
| `PUBLIC_BASE_URL` | Optional fixed origin for `/llms.txt` and skill endpoints (strictly validated) | unset |
| `TRUST_X_FORWARDED_HOST` | Set to `true` only behind a proxy that overwrites `X-Forwarded-Host` | `false` |
| `DISABLE_IMAGE_GEN` | Set to `1` or `true` to disable headless Chromium/`convert` preview rendering | unset |

## Security Architecture

- **Host & Origin Validation (`lib/base_url.js`):** Strict allowlist for DNS hostnames, IPv4, bracketed IPv6, and ports (`1..65535`). Rejects unspecified/mapped addresses, ignores `X-Forwarded-Host` unless explicitly opted in, never leaks `socket.localAddress` on hostile headers, and sets `Cache-Control: no-store` plus `Vary: Host, X-Forwarded-Proto`.
- **Upload & Key Hardening (`lib/document_handler.js`, `lib/key_generator.js`, `lib/store_file.js`):** Accumulates raw `Buffer` chunks with byte bounds before decoding UTF-8, responds once (`400` empty, `413` oversized), writes files atomically, and generates keys with `crypto.randomInt`.
- **Image Pipeline Isolation (`lib/image_generator.js`):** Key regex allowlist, path containment checks, `shell: false` spawning with process-group timeouts, same-filesystem staging in `.tmp/`, PNG magic-byte checks, and hardened ImageMagick policy blocking `URL`/`HTTP`/`HTTPS`/`SVG`/`PDF`/`PS` coders.
- **Asset Pipeline:** Startup minification uses `clean-css` v5 and `uglify-js` v3 with explicit error checking.

## Testing

```bash
npm test
pytest -v test_server.py
```

`npm test` runs static/unit security assertions covering Markdown parsing, front matter XSS/ReDoS resistance, UglifyJS v3 / CleanCSS v5 minification, `base_url.js`, `tar_gz.js`, `llms_skill.js`, `key_generator.js`, `image_generator.js`, Dependabot/CI supply-chain pinning, and CSP/frontend hygiene. `pytest -v test_server.py` runs end-to-end HTTP integration tests against a live local server (with `DISABLE_IMAGE_GEN=1`). GitHub Actions also executes a full Docker smoke test validating `tini`, `780x600` preview generation (including Mermaid diagrams and a 100 KB Markdown paste), and zero zombie browser processes.

## History & Attribution

- Maintainer & Major Architecture Divergence: [Adam Outler](https://github.com/adamoutler)
- Original upstream lineage: [Hastebin Plus](https://github.com/MarvinMenzerath/HastebinPlus) (Marvin Menzerath) and [haste-server](https://github.com/seejohnrun/haste-server) (John Crepezzi, MIT License)
- Bundled third-party client library: [Mermaid](https://github.com/mermaid-js/mermaid) (`v13.0.0`, self-hosted with SHA-384 SRI and strict SVG DOM allowlist sanitization)

## License

Copyright (C) 2014 Marvin Menzerath, with modifications by Adam Outler.

This program is free software: you can redistribute it and/or modify it under the terms of the GNU Affero General Public License as published by the Free Software Foundation, either version 3 of the License, or any later version.

This program is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License along with this program. If not, see http://www.gnu.org/licenses/.
