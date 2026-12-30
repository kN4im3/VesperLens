# VesperLens

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Go 1.25+](https://img.shields.io/badge/Go-1.25+-00ADD8?logo=go&logoColor=white)](./backend/go.mod)
[![React 19](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](./frontend/package.json)
[![PostgreSQL 16](https://img.shields.io/badge/PostgreSQL-16-4169E1?logo=postgresql&logoColor=white)](./docker-compose.yml)
[![Docker Ready](https://img.shields.io/badge/Docker-Ready-2496ED?logo=docker&logoColor=white)](./Dockerfile)

**English** | [简体中文](./README_zh-CN.md)

A multi-source cyberspace asset mapping and attack-surface operations platform built with **Go 1.25 (Gin + GORM + PostgreSQL 16)** and **React 19 + TypeScript + Vite 6 + IBM Carbon Design System** (Tailwind CSS v4 for layout only).

VesperLens unifies **360 Quake (API v3)**, **ZoomEye (API v2)**, and **FOFA (API v1)** behind a single workspace, complete with an **AI Assistant & multi-vendor LLM configuration**, **Enterprise Intelligence (ENScan import, bidirectional equity graph, ICP filing lookup, and asset aggregation)**, **Cache-First credit protection**, **credit ledger**, **batch mapping & async exports**, **project asset ledgers**, and **scheduled change monitoring**.

> **Authorized Use Only**: This project is strictly intended for explicitly authorized security assessments, attack-surface management, and defensive research. Scanning or probing third-party targets without permission is prohibited. See [SECURITY.md](./SECURITY.md) for details.

---

## Table of Contents

- [Screenshots](#screenshots)
- [Key Features](#key-features)
- [5-Minute Quick Start](#5-minute-quick-start)
- [RBAC Permission Matrix](#rbac-permission-matrix)
- [AI Agent Integration (MCP & Skill)](#ai-agent-integration-mcp--skill)
- [Project Structure](#project-structure)
- [Multi-Mode Deployment Guide](#multi-mode-deployment-guide)
- [Environment Variables](#environment-variables)
- [Operations & Maintenance](#operations--maintenance)
- [Security & Compliance](#security--compliance)
- [Contributing](#contributing)
- [Community](#community)
- [License](#license)

---

## Screenshots

The web UI is in Chinese; menu names below are given in English with the on-screen label in parentheses where it helps.

### Workbench
The landing page after sign-in: four headline numbers, the 7-day query trend (daily or cumulative) beside engine balances and each engine's share of queries, then recent exports and the pending work (change alerts, assets awaiting review, engine errors).

![Workbench](./docs/screenshots/dashboard.png)

### Asset Search Workspace
Search-engine-style unified query bar, concurrent multi-engine aggregation and deduplication, exact pagination and facet filtering. Several queries stay open as tabs, single and batch search share the page, details open in a side panel, selected rows can be added to a project or exported, and history, saved queries and tools open as drawers.

![Asset Search Workspace](./docs/screenshots/search.png)

### AI Assistant
A side panel opened from the top bar on any page. It supports both **Direct Query** mode (Cache-First tool calling, collapsible trace badges, inline asset preview) and **Syntax Only** mode (0 credits), with one-click handoff to Asset Search.

![AI Assistant](./docs/screenshots/ai-assistant.png)

### LLM Configuration
Ships with 12 mainstream vendor presets (OpenAI, DeepSeek, Qwen, Zhipu GLM, Kimi, Doubao, Gemini, native Anthropic Claude, Ollama, etc.), AES-256-GCM encrypted API keys, and connectivity testing.

![LLM Configuration](./docs/screenshots/llm-providers.png)

### Enterprise Intelligence & Bidirectional Equity Graph
Pick a target organization on the left to see its equity relations, ICP domains and aggregated assets; bulk import ENScan / Excel spreadsheets and explore interactive bidirectional equity graphs (parent holdings, subsidiaries, and branches).

![Enterprise Intelligence & Bidirectional Equity Graph](./docs/screenshots/enterprises.png)

### Search Engines & Multi-Key Rotation Pool
Configure multiple API keys per engine with automatic rotation and failover (encrypted at rest with **AES-256-GCM**), plus one-click connectivity and quota checks.

![Search Engines Configuration](./docs/screenshots/providers.png)

### Settings
Grouped into personal (API tokens, preferences and cache) and platform (search engines, LLMs, users, audit log) sections. Includes the light / dark / follow-system theme switch (Carbon's default White and Gray 100 themes), global HTTP/SOCKS5 outbound proxy, cache guardrails, and security audit logs.

![Settings](./docs/screenshots/settings.png)

### Login & Mobile Responsive Layout
Adaptive UI for desktop, tablet, and mobile viewports: on narrow screens the top navigation moves behind a menu button and the settings sections become a row that scrolls sideways.

| Login | Mobile View |
| :---: | :---: |
| ![Login](./docs/screenshots/login.png) | <img src="./docs/screenshots/mobile.png" alt="Mobile View" width="280" /> |

---

## Key Features

- **Multi-Engine Asset Mapping (Unified Syntax & Exact Pagination)**
  - Integrates **360 Quake API v3**, **ZoomEye API v2**, and **FOFA API v1** with tier-aware field compatibility
  - Unified search bar parses structured filters, translates syntax across engines, interleaves deduplicated results, and provides exact pagination
  - Automatically hides disabled engines with clear notices; supports multi-key rotation pools, cooldown tracking, and automatic failover
- **AI Assistant & Multi-Vendor LLM Configuration**
  - **Direct Query (`agent`) mode**: Up to 4 bounded tool-calling rounds across asset search (enforced Cache-First, capped at 20 rows per call), syntax translation, enterprise intelligence, ICP records, and platform status—strictly obeying caller RBAC and daily query limits. Models without native tool calling fall back gracefully.
  - **Syntax Only (`syntax`) mode**: Exposes only the syntax translator (**0 credits**) and emits a one-click jump action to Asset Search.
  - Built-in presets for 12 vendors: **OpenAI, DeepSeek, Qwen (DashScope), Zhipu GLM, Kimi / Moonshot, Volcengine Doubao (Ark), Google Gemini, Anthropic Claude (native `/v1/messages`), OpenRouter, SiliconFlow, Ollama (local), and Custom OpenAI-compatible / vLLM / OneAPI**
  - API keys are encrypted with **AES-256-GCM + AAD**, HTTP redirects are disabled on LLM requests to prevent credential leakage, and private/local LLM URLs remain blocked unless `VESPERLENS_ALLOW_PRIVATE_LLM=true` is explicitly set
  - Persistent per-user conversation history with user-scoped client cache isolation, session-bound response handling, collapsible tool traces, safe JSX Markdown rendering, inline asset preview table, and detail drawer
- **Enterprise Intelligence & ICP Filing**
  - Enterprise inventory with multi-sheet Excel / ENScan bulk import, automatic parent-company inference, and data-source column cleanup
  - **Interactive bidirectional SVG equity graph** (upstream shareholders, downstream subsidiaries, and both) with enterprise detail drawer
  - ICP filing management, multi-source cyberspace lookup, and asset aggregation/export across the enterprise tree
- **Credit Ledger & Cache-First Protection**
  - **Cache-First PostgreSQL query cache** avoids burning credits on repeated queries within TTL
  - A **Credit Ledger** tab under Records (记录 → 积分流水) tracks consumption and cache savings by engine and scenario, alongside per-user daily live query limits
- **Agent & Script Integration (Personal API Tokens + MCP)**
  - Per-user `vl_…` API tokens (hashed at rest, read-only route allowlist, cache-only by default, revoked with the account) for scripts and local agents
  - Official-SDK **MCP server** (`vesperlens-mcp`) plus a ready-made **Skill**, so Claude Code / Claude Desktop / Cursor can query assets, enterprise graphs and ICP records at 0 credits, with every result marked as untrusted data — see [AI Agent Integration](#ai-agent-integration-mcp--skill)
- **Batch Mapping, Asset Ledgers, Monitoring & Toolbox**
  - Sharded batch search for up to 200 targets and background async export tasks (XLSX / CSV / JSON)
  - Project asset ledgers with triage status workflows, tags, notes, and exports
  - Scheduled asset change monitoring with baseline diffing and alerts via **Feishu / DingTalk / WeCom / Generic Webhook**
  - Built-in Favicon MMH3 / MD5 hash calculator and SSL certificate serial number converter

---

## 5-Minute Quick Start

1. **Clone the repository and prepare `.env`**:
   ```bash
   git clone https://github.com/kN4im3/VesperLens.git
   cd VesperLens
   cp .env.example .env
   # Edit .env and replace VESPERLENS_DB_PASSWORD and VESPERLENS_ADMIN_PASS
   ```
2. **Start the stack** (default pure Docker mode—leaves host ports 80/443 free):
   ```bash
   docker compose up -d --build
   ```
   For built-in Docker Caddy HTTPS or host Caddy / Nginx reverse proxying, jump to the [Multi-Mode Deployment Guide](#multi-mode-deployment-guide).
3. **Sign in and set your own password**:
   Open `http://127.0.0.1:8088` (or your reverse-proxied domain) and log in with the admin credentials from `.env`. If the account still uses a publicly documented default password, the platform requires you to set a new one before anything else; you can change it again any time from the top-right user menu.
4. **Configure mapping engine API keys**:
   Go to **Settings → Search Engines** (设置 → 测绘引擎), add API keys for 360 Quake / ZoomEye / FOFA (one key per line for pooling), enable the engines, and run a connectivity test.
5. **(Optional) Configure an LLM and enable the AI Assistant**:
   Go to **Settings → LLMs** (设置 → 大模型), pick a vendor preset, save and test connectivity, then open the **AI Assistant** from the icon in the top bar.
6. **(Optional) Use the platform from your local AI agent (Claude Code, etc.)**:
   Create a personal API token and install `vesperlens-mcp` — see [AI Agent Integration](#ai-agent-integration-mcp--skill).

> **Connecting Local Ollama / Private vLLM**:
> Local and private LLM endpoints are **disabled by default** for SSRF protection. Set `VESPERLENS_ALLOW_PRIVATE_LLM=true` in `.env` and restart the container to opt in. When VesperLens runs inside Docker and Ollama runs on the host machine, use `http://host.docker.internal:11434/v1` (on Linux, also add `extra_hosts: ["host.docker.internal:host-gateway"]` under the `vesperlens` service in `docker-compose.yml`).

---

## RBAC Permission Matrix

| Role | Search / AI Assistant / History | Force Live Refresh | Batch / Export / Projects / Monitors | Engines / LLM Config / Users / Settings |
| :--- | :---: | :---: | :---: | :---: |
| **Admin (`admin`)** | Full | Allowed | Full | Full |
| **Analyst (`analyst`)** | Full | Allowed | Full | Read-only status & personal theme |
| **Viewer (`viewer`)** | Limited (AI Cache-First) | Denied (cache only) | Read-only (no batch/export/edit) | Read-only status & personal theme |

### Personal API Tokens (for scripts and local agents)

Every user can create personal access tokens under **Settings → API Token & MCP** (设置 → API Token 与 MCP, also in the account menu) (`vl_…`, shown once, 1–365 days, up to 10 active). A token acts as its owner — the owner's role and daily live-query limit still apply — but is deliberately narrow:

- **Read/query endpoints only**: search, field & preset lookups, query translation, enterprise list/graph/assets, ICP records, export tasks, history, projects, credit summary. Account, token, user, settings, provider, LLM and AI-chat endpoints (and every write endpoint) are refused with `403`.
- **Cache-only by default**: unless the token was created with *Allow live queries*, searches and exports are served from the local cache and never call an upstream engine (0 credits). An uncached query returns an empty result with an explanatory warning.
- Tokens are stored as SHA-256 hashes, rate-limited per token (60 requests/minute), and revoked automatically when the account is disabled, deleted, has its password reset by an administrator, or when the user changes their own password. Creating a token requires re-entering your password (wrong guesses count towards the login lockout), and an IP that keeps presenting non-existent tokens is temporarily throttled. Administrators can list (never read) and revoke any token under the same page.

```bash
curl -H "Authorization: Bearer $VESPERLENS_TOKEN" https://your-host/api/v1/search/presets
```

---

## AI Agent Integration (MCP & Skill)

Use your VesperLens server from a local AI agent such as **Claude Code**, Claude Desktop or Cursor. A small program, `vesperlens-mcp`, runs on **your own computer** and talks to your server over HTTPS with a personal API token:

```text
Local agent ──stdio──▶ vesperlens-mcp (your computer) ──HTTPS + token──▶ your VesperLens server
```

The server needs no changes beyond being reachable over **https** (and being a version with API tokens).

**Quick setup (Claude Code)**

1. **Create a token** on the platform: **Settings → API Token & MCP** (设置 → API Token 与 MCP). Keep *Allow live queries* off unless you really want the agent to spend engine credits.
2. **Get the program**: download the archive for your system from the project's [Releases](https://github.com/kN4im3/VesperLens/releases) page (entries named `vesperlens-mcp x.y.z`), verify it against `SHA256SUMS`, and put `vesperlens-mcp` on your `PATH` (e.g. `/usr/local/bin`). Or build it: `cd mcp && go build -o vesperlens-mcp .`
3. **Register it**:
   ```bash
   claude mcp add vesperlens \
     --env VESPERLENS_URL=https://your-vesperlens-domain \
     --env VESPERLENS_TOKEN=vl_xxxxxxxx \
     -- /usr/local/bin/vesperlens-mcp
   ```
4. **Install the Skill** so the agent knows how to use the tools safely: copy [`skills/vesperlens`](skills/vesperlens/SKILL.md) into `~/.claude/skills/`.
5. **Self-check** (optional, recommended): with `VESPERLENS_URL` and `VESPERLENS_TOKEN` set in your terminal, run `vesperlens-mcp --check`. It verifies the address, token, connectivity and the token's permission boundary in one go, without spending credits. See [`mcp/README.md`](mcp/README.md#自检).

**What the agent can do** (10 fixed tools, all read-only except creating a cache-only export record)

| Area | Tools |
| --- | --- |
| Assets | `search_assets`, `translate_query` |
| Enterprises | `list_enterprises`, `get_enterprise`, `get_enterprise_graph`, `list_enterprise_assets` |
| ICP | `query_icp` |
| Account & exports | `get_account_status`, `create_export_task`, `list_export_tasks` |

**Safe by default**: searches are served from the local cache only (0 credits; live queries need three separate opt-ins), every result is marked as untrusted data to blunt prompt injection from scanned content, and the program refuses to send the token over plaintext HTTP or to follow redirects.

Claude Desktop / Cursor configuration, all environment variables, the full security model and the release process are in **[`mcp/README.md`](mcp/README.md)**.

---

## Project Structure

```text
vesperlens/
├── backend/                # Go (Gin + GORM + PostgreSQL) API server
│   ├── cmd/server/         # Entrypoint with graceful shutdown
│   └── internal/
│       ├── config/         # Environment & .env loader
│       ├── crypto/         # bcrypt hashing & AES-256-GCM encryption
│       ├── database/       # PostgreSQL pool, AutoMigrate, and default seeding
│       ├── handler/        # Gin HTTP routes, auth, and handlers
│       ├── middleware/     # JWT auth, RBAC guards, rate limiting, and CORS
│       ├── model/          # Database models (including LLM & AI chat models)
│       ├── provider/       # Quake v3 / ZoomEye v2 / FOFA v1 adapters & dedup
│       └── service/        # Cache, LLM client, AI agent, enterprise, monitors, etc.
├── frontend/               # React 19 + Vite 6 + TypeScript + IBM Carbon (route-level code splitting)
├── mcp/                    # vesperlens-mcp: stdio MCP server for local AI agents (separate Go module)
├── skills/vesperlens/      # SKILL.md playbook that teaches an agent to use the MCP tools safely
├── deploy/
│   ├── caddy/              # Built-in Docker Caddy configs (Auto HTTPS / Cloudflare Origin CA)
│   ├── host/               # Host-machine Caddy / Nginx reverse-proxy templates
│   └── systemd/            # Linux systemd unit template for binary deployment
├── .github/workflows/      # CI: backend (with PostgreSQL), MCP, frontend, compose validation
├── docs/screenshots/       # README screenshots
├── .env.example            # Full environment variable template
├── docker-compose.yml      # Default without Caddy; enable via --profile caddy
├── Dockerfile              # Multi-stage build (single Go + static SPA image)
├── Makefile                # Local test, standalone binary and MCP build helpers
├── LICENSE                 # MIT License
├── SECURITY.md             # Security policy & authorized-use disclaimer
└── CONTRIBUTING.md         # Contributor guide
```

---

## Multi-Mode Deployment Guide

VesperLens supports **4 deployment modes**, whether or not you already run Caddy or Nginx on the host machine:

| Mode | Best For | Uses Host Caddy | Start Command |
| :--- | :--- | :---: | :--- |
| **Mode A: Pure Docker** | Intranets, quick trials, or external load balancers | No | `docker compose up -d --build` |
| **Mode B: Docker Built-in Caddy** | Single-app servers wanting turnkey containerized HTTPS | No (built-in) | `docker compose --profile caddy up -d --build` |
| **Mode C: Host Caddy / Nginx** | Multi-project servers sharing ports 80/443 and wildcard certs | Yes | `docker compose up -d --build` + host template |
| **Mode D: Binary + systemd** | Bare-metal / VM environments without Docker | Optional | `make build-all` + [vesperlens.service.example](./deploy/systemd/vesperlens.service.example) |

### Mode A: Pure Docker Compose (No Caddy)

- Local-only or behind an external gateway: keep `VESPERLENS_BIND_HOST=127.0.0.1` in `.env`
- Direct HTTP access at `http://<server-ip>:8088`: set `VESPERLENS_BIND_HOST=0.0.0.0` and update `VESPERLENS_CORS_ORIGINS=http://<server-ip>:8088`

```bash
docker compose up -d --build
```

No Caddy container is started, so host ports `80/443` remain untouched.

### Mode B: Docker Built-in Caddy HTTPS (No Host Caddy Required)

#### B1. Let's Encrypt Auto HTTPS

```env
VESPERLENS_DOMAIN=vesperlens.example.com
VESPERLENS_CADDYFILE=./deploy/caddy/Caddyfile.auto
VESPERLENS_CORS_ORIGINS=https://vesperlens.example.com
```

Point DNS for your domain to this server, open ports `80/443` in your firewall, and run:

```bash
docker compose --profile caddy up -d --build
```

#### B2. Cloudflare Origin CA Certificate

Place your certificate and private key at `./certs/origin.pem` and `./certs/origin.key` (run `chmod 600 ./certs/origin.key`), and set in `.env`:

```env
VESPERLENS_DOMAIN=vesperlens.example.com
VESPERLENS_CADDYFILE=./deploy/caddy/Caddyfile.cloudflare
VESPERLENS_CERTS_DIR=./certs
VESPERLENS_CORS_ORIGINS=https://vesperlens.example.com
```

Enable **Proxied (orange cloud)** and set Cloudflare **SSL/TLS mode to Full (strict)**, then run:

```bash
docker compose --profile caddy up -d --build
```

### Mode C: Host Caddy / Nginx Reverse Proxy (Multi-Project Friendly)

By default, VesperLens binds only to `127.0.0.1:8088` (PostgreSQL on `127.0.0.1:5433`), avoiding any port conflict with host `80/443`:

```bash
# Set VESPERLENS_CORS_ORIGINS=https://vesperlens.example.com in .env
docker compose up -d --build
```

Then pick your host reverse proxy:

- **Host Caddy**: Add a site block from [deploy/host/Caddyfile.host.example](./deploy/host/Caddyfile.host.example) and reload:
  ```bash
  sudo caddy validate --config /etc/caddy/Caddyfile && sudo systemctl reload caddy
  ```
- **Host Nginx**: Install [deploy/host/nginx.conf.example](./deploy/host/nginx.conf.example) under `sites-available` / `conf.d` and reload:
  ```bash
  sudo nginx -t && sudo systemctl reload nginx
  ```

### Mode D: Source / Binary + systemd

```bash
make build-all
# Copy backend/.env.example to backend/.env and configure PostgreSQL
# Register the service using deploy/systemd/vesperlens.service.example
```

Local development:

```bash
docker compose up -d postgres
cd backend && cp .env.example .env && go run ./cmd/server
# In a second terminal
cd frontend && npm install && npm run dev
```

---

## Environment Variables

| Variable | Default | Description |
| :--- | :--- | :--- |
| `VESPERLENS_ADDR` | `:8088` | Backend listen address |
| `VESPERLENS_BIND_HOST` | `127.0.0.1` | Host interface bound by `docker-compose.yml` (keep `127.0.0.1` behind a proxy) |
| `VESPERLENS_PORT` | `8088` | Host port mapped by `docker-compose.yml` |
| `VESPERLENS_PG_PORT` | `5433` | Host port mapped for PostgreSQL in `docker-compose.yml` |
| `VESPERLENS_TRUSTED_PROXIES` | empty (Compose: `127.0.0.1,::1,172.16.0.0/12`) | Comma-separated trusted reverse proxy IPs/CIDRs |
| `VESPERLENS_ALLOW_PRIVATE_LLM` | `false` | Allow LLM endpoints on loopback/private networks (e.g., Ollama / vLLM) |
| `VESPERLENS_ALLOW_PRIVATE_WEBHOOKS` | `false` | Allow monitoring webhooks to target private/internal addresses |
| `VESPERLENS_DOMAIN` | `localhost` | Domain served by the built-in Docker Caddy profile |
| `VESPERLENS_CADDYFILE` | `./deploy/caddy/Caddyfile.auto` | Caddyfile mounted into the built-in Caddy container |
| `VESPERLENS_CERTS_DIR` | `./certs` | Certificate directory mounted into the built-in Caddy container |
| `VESPERLENS_HTTP_PORT` | `80` | HTTP port exposed by built-in Caddy |
| `VESPERLENS_HTTPS_PORT` | `443` | HTTPS port exposed by built-in Caddy |
| `VESPERLENS_DATA_DIR` | `./data` | Storage for auto-generated keys (`.enc_key` / `.jwt_secret`) and async exports |
| `VESPERLENS_STATIC_DIR` | `./static` (if present) | Production frontend static bundle directory |
| `VESPERLENS_DB_DSN` | empty | Full PostgreSQL DSN; overrides individual `DB_*` settings |
| `VESPERLENS_DB_HOST` | `127.0.0.1` | PostgreSQL host (`postgres` inside Compose) |
| `VESPERLENS_DB_PORT` | `5432` | PostgreSQL port |
| `VESPERLENS_DB_USER` | `vesperlens` | PostgreSQL username |
| `VESPERLENS_DB_PASSWORD` | `VesperLens@2026` | PostgreSQL password (change in production) |
| `VESPERLENS_DB_NAME` | `vesperlens` | PostgreSQL database name |
| `VESPERLENS_DB_SSLMODE` | `disable` | PostgreSQL SSL mode |
| `VESPERLENS_DB_TIMEZONE` | `Asia/Shanghai` | Database timezone |
| `VESPERLENS_JWT_SECRET` | auto-generated & persisted | JWT signing secret (recommend 32+ random chars) |
| `VESPERLENS_JWT_EXPIRE_HOURS` | `24` | JWT token lifetime in hours |
| `VESPERLENS_ENC_KEY` | auto-generated & persisted | AES-256-GCM master key for stored API keys (**back this up!**) |
| `VESPERLENS_CORS_ORIGINS` | `http://localhost:5173,...` | Comma-separated allowed CORS origins |
| `VESPERLENS_ADMIN_USER` | `admin` | Initial admin username seeded on an empty database |
| `VESPERLENS_ADMIN_PASS` | `VesperLens@2026` | Initial admin password seeded on an empty database |
| `GIN_MODE` | `debug` | Gin mode (`release` recommended in production) |

> **Upgrade Note**: For existing deployments migrating from CyberLens, legacy `CYBERLENS_*` environment variables and previously encrypted API keys remain supported automatically as read fallbacks.
>
> ⚠️ **Default values changed.** Only the *variable names* are backward compatible — the built-in *defaults* are now `vesperlens` (DB user / DB name) and `VesperLens@2026` (DB password / initial admin password). If your old deployment relied on defaults (no `.env`), set `VESPERLENS_DB_USER=cyberlens`, `VESPERLENS_DB_NAME=cyberlens` and `VESPERLENS_DB_PASSWORD=CyberLens@2026` explicitly before upgrading; an existing PostgreSQL volume keeps its original user and database and will not be renamed. Existing admin passwords are unchanged. All logins are invalidated once after upgrading (JWT issuer changed) — just sign in again.
>
> If any admin account still uses a publicly known default password (`VesperLens@2026` / `CyberLens@2026`), the server logs a warning at startup **and that account must choose a new password at its next login** — nothing else is usable until it does.

---

## Operations & Maintenance

- **Update and rebuild only the app container** (preserves PostgreSQL data and `./data/`):
  ```bash
  git pull
  docker compose up -d --build vesperlens
  ```
- **Backup and restore PostgreSQL**:
  ```bash
  # Backup
  docker exec vesperlens-postgres pg_dump -U vesperlens -c vesperlens > vesperlens_backup.sql
  # Restore (keep your original ./data/.enc_key or VESPERLENS_ENC_KEY to decrypt stored API keys)
  docker exec -i vesperlens-postgres psql -U vesperlens -d vesperlens < vesperlens_backup.sql
  ```
- **Rotate the PostgreSQL password after initialization**:
  ```bash
  docker exec -it vesperlens-postgres psql -U vesperlens -d vesperlens -c "ALTER USER vesperlens WITH PASSWORD 'new_strong_password';"
  # Update VESPERLENS_DB_PASSWORD in .env, then run:
  docker compose up -d
  ```

---

## Security & Compliance

- All cyberspace engine API keys, external ICP tokens, and LLM API keys are encrypted at rest with AES-256-GCM (with AAD);
- Loopback, private, and link-local outbound requests are blocked by default (SSRF protection), and LLM HTTP clients reject redirects;
- Sessions are revocable: changing a password (or an administrator resetting it) invalidates every previously issued login, and the changing user stays signed in;
- Accounts are temporarily locked for 15 minutes after 5 consecutive failed logins (administrators can unlock from the Users page); the response never reveals whether a user exists or is locked, and attempts during a lock do not extend it;
- Publicly documented default passwords, and passwords chosen by an administrator, are temporary: the user is forced to set their own before using the platform;
- Personal API tokens are hashed at rest, limited to a read-only route allowlist, cache-only unless explicitly granted live access, and revoked with the account state (see *Personal API Tokens*);
- The MCP server exposes a fixed read-only tool set, defaults to cache-only (0 credits; live queries need three separate opt-ins), treats all returned scan data as untrusted to blunt prompt injection, and refuses plaintext HTTP to non-local hosts and redirects so the token cannot leak (see [`mcp/README.md`](mcp/README.md));
- See [SECURITY.md](./SECURITY.md) for vulnerability reporting and hardening recommendations.

---

## Contributing

Issues and Pull Requests are welcome! See [CONTRIBUTING.md](./CONTRIBUTING.md) for local setup, verification commands, and PR conventions.

---

## Community

Scan the QR code below to join the **VesperLens WeChat Community Group** for discussions, deployment help, and feature feedback:

<p align="left">
  <img src="./docs/wechat-group.jpg" alt="VesperLens WeChat Community Group" width="240" />
</p>

> Note: WeChat group QR codes expire after 7 days. If it has expired (after Jan 3), please open an Issue to request a refreshed code.

---

## License

Released under the [MIT License](./LICENSE).
