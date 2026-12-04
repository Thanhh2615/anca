# Anca — Account & Bank Card Manager

Anca is a Windows-first Electron + React + TypeScript desktop application for managing AI/provider accounts, subscription trial timelines, quota monitoring, protected bank cards, and local gateway integrations.

## Features

- **Account Inventory & Sync:** Manage ChatGPT/Codex and Google Antigravity accounts with encrypted credentials, TOTP 2FA token generation, archive/restore flows, and read-only inventory sync from local OmniRoute and Cockpit Tools installations.
- **Protected Card Vault:** Store masked card metadata (`BIN6` / `last4` / expiry) and encrypted PAN secrets using AES-GCM + Windows DPAPI (`Electron safeStorage`), clipboard auto-clear via Win32 protected clipboard formats, and out-of-band iPhone WebAuthn/PIN approval over a private HTTPS bridge (e.g., Tailscale Serve). Portable recovery containers allow backup/restore across machines.
- **Quota Monitoring & Browser Extension:** Track Command Code, OpenCode Go, and Claude (`Claude2API`) usage windows and connect the bundled Chromium MV3 extension (`extension/`) over a loopback bridge (`127.0.0.1:51889`).
- **Gateway & Agent Observability:** Embedded OmniRoute dashboard view, server/call log monitoring, auto-healing controls, and read-only/control integration for local OpenCode + OmO Hybrid workflows.

## Prerequisites

- **OS:** Windows 10/11 (primary target for DPAPI `safeStorage`, Win32 protected clipboard, and Windows Hello / tray integration)
- **Node.js:** 22+ with `npm`
- **Optional local integrations:** OmniRoute (`http://127.0.0.1:20130`), Cockpit Tools, OpenCode server, Claude2API (`http://127.0.0.1:8789`), Tailscale Serve (for iPhone card vault approval)

## Getting Started

```bash
# Install dependencies
npm install

# Build all targets (renderer, phone approval UI, electron main/preload)
npm run build

# Run in development mode (Vite + Electron)
npm run dev

# Start production build
npm start

# Run full test suite (TypeScript compile + Node test runner + Electron UI fixtures)
npm test
```

## Optional Environment Variables

- `ANCA_PHONE_ORIGIN` — Explicit HTTPS origin for the iPhone approval web bridge (overrides automatic Tailscale Serve discovery).
- `OMNIROUTE_CLI_SALT` — Optional 64-hex CLI salt override for local OmniRoute authentication.
- `CLAUDE2API_BASE_URL` / `CLAUDE2API_ADMIN_PASSWORD` — Loopback endpoint and admin credential overrides for local Claude2API.
- `ANCA_GOOGLE_CLIENT_ID` / `ANCA_GOOGLE_CLIENT_SECRET` — Optional OAuth client overrides for Google Antigravity desktop OAuth verification.

## Browser Extension Setup (`extension/`)

1. Open `chrome://extensions` or `edge://extensions` and enable **Developer mode**.
2. Click **Load unpacked** and select the `extension` directory in your local checkout.
3. Pair the extension from **Anca → Quota → Kết nối trình duyệt** using the one-time 5-minute pairing code. See [extension/README.md](extension/README.md) for details.

## Security Architecture

- Main-process boundary validation with `contextIsolation: true`, `nodeIntegration: false`, trusted renderer URL verification, and strict Zod IPC argument validation (`src/main/ipc-validation.ts`).
- Database credentials encrypted at rest via `Electron safeStorage` (`safe-storage:v1:`).
- Local HTTP bridges (`127.0.0.1` loopback-bound) enforce Host/Origin allowlists, `HttpOnly`/`SameSite=Strict` session cookies, constant-time CSRF checks, body size caps, and rate limiting.
