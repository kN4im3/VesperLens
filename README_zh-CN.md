# VesperLens

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Go 1.25+](https://img.shields.io/badge/Go-1.25+-00ADD8?logo=go&logoColor=white)](./backend/go.mod)
[![React 19](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](./frontend/package.json)
[![PostgreSQL 16](https://img.shields.io/badge/PostgreSQL-16-4169E1?logo=postgresql&logoColor=white)](./docker-compose.yml)
[![Docker Ready](https://img.shields.io/badge/Docker-Ready-2496ED?logo=docker&logoColor=white)](./Dockerfile)

[English](./README.md) | **简体中文**

多源网络空间测绘聚合查询与资产运营平台，基于 **Go 1.25 (Gin + GORM + PostgreSQL 16)** 与 **React 19 + TypeScript + Vite 6 + IBM Carbon Design System** 构建（Tailwind CSS v4 仅用于布局）。

统一对接 **360 Quake (API v3)**、**ZoomEye (API v2)** 与 **FOFA (API v1)**，并内置 **AI 助手与多厂商大模型配置**、**企业情报（ENScan 导入 + 双向股权图谱 + ICP 备案 + 资产聚合）**、**Cache-First 缓存防误耗**、**积分明细**、**批量测绘与异步导出**、**项目资产台账**及**定时监控告警**。

> **合法授权声明**：本项目仅用于经明确授权的安全评估、资产暴露面管理与防御研究。严禁未授权扫描或测绘任何第三方目标。详见 [SECURITY.md](./SECURITY.md)。

---

## 目录

- [界面预览](#界面预览)
- [核心功能](#核心功能)
- [5 分钟快速上手](#5-分钟快速上手)
- [角色权限矩阵（RBAC）](#角色权限矩阵rbac)
- [个人 API Token](#个人-api-token供脚本与本地-agent-使用)
- [接入本地 AI Agent（MCP + Skill）](#接入本地-ai-agentmcp-服务--skill)
- [目录结构](#目录结构)
- [多模式部署指南](#多模式部署指南)
- [环境变量说明](#环境变量说明)
- [日常运维](#日常运维)
- [安全与合规](#安全与合规)
- [参与贡献](#参与贡献)
- [社区交流](#社区交流)
- [开源许可](#开源许可)

---

## 界面预览

### 工作台
打开即可查询；下方汇总待处理事项（变更告警、待核查资产、可下载的导出），右侧是各引擎实时剩余配额与近 7 日查询趋势。

![工作台](./docs/screenshots/dashboard.png)

### 测绘
支持统一搜索引擎式语法、多引擎并发聚合去重、精确分页与维度统计。多个查询以标签页并存，单条与批量查询在同一页切换；详情在右侧面板展开，勾选后可批量加入项目或导出；历史收藏与测绘工具以抽屉打开。

![测绘](./docs/screenshots/search.png)

### AI 助手
在任意页面从顶栏打开的侧边面板。支持「直接帮我查」（Cache-First 工具调用、trace 面板、内嵌资产预览）与「仅生成语法」（0 积分）双模式，并可一键跳转「测绘」。

![AI 助手](./docs/screenshots/ai-assistant.png)

### 大模型配置
内置 12 家主流厂商模板（OpenAI、DeepSeek、通义千问、智谱 GLM、Kimi、豆包、Gemini、Claude 原生、Ollama 等），AES-256-GCM 加密存储并支持连通性测试。

![大模型配置](./docs/screenshots/llm-providers.png)

### 目标企业与双向股权图谱
左侧选企业，右侧查看股权关系、备案域名与聚合资产；支持 ENScan / Excel 批量导入及交互式双向股权关系图谱（向上控股 / 向下子公司 / 分支机构穿透）。

![目标企业与双向股权图谱](./docs/screenshots/enterprises.png)

### 测绘引擎与多 Key 轮询池
每个测绘引擎支持配置多个 API Key 自动轮询和故障转移（后端 **AES-256-GCM** 加密存储），提供一键连通性测试与积分查询。

![测绘引擎配置](./docs/screenshots/providers.png)

### 设置与外观
「设置」分为个人（API Token、偏好与缓存）和平台（测绘引擎、大模型、用户与权限、审计日志）两组。内置浅色 / 深色 / 跟随系统主题切换（Carbon 默认的 White 与 Gray 100 主题）、全局 HTTP/SOCKS5 出站代理、缓存风控及安全审计日志。

![设置](./docs/screenshots/settings.png)

### 登录页与移动端适配
支持桌面端、平板与手机端自适应访问：窄屏下顶部导航收进菜单按钮，设置分区变为可横向滑动的一行。

| 账号登录页 | 手机端视图 |
| :---: | :---: |
| ![账号登录](./docs/screenshots/login.png) | <img src="./docs/screenshots/mobile.png" alt="手机端视图" width="280" /> |

---

## 核心功能

- **多引擎资产测绘（统一语法 & 精确分页）**
  - 统一对接 **360 Quake API v3**、**ZoomEye API v2** 与 **FOFA API v1**，按账号权限动态兼容可用字段
  - 统一搜索框自动解析结构化条件并跨引擎翻译、交错去重合并与精确分页
  - 自动隐藏未启用引擎并给出提示；支持多 Key 轮询池、健康度冷却与自动故障转移
- **AI 助手 & 多厂商大模型配置**
  - **「直接帮我查」模式（`agent`）**：最多 4 轮工具调用，自动调用资产测绘（强制 Cache-First、单次上限 20 条）、语法翻译、企业情报、ICP 备案与平台状态工具，严格遵循调用者 RBAC 与每日查询限额；不支持原生 tool calling 的模型自动降级
  - **「仅生成语法」模式（`syntax`）**：仅调用语法翻译工具，严格 **0 积分**，生成三引擎语法并支持一键跳转「测绘」
  - 内置 12 家主流厂商模板：**OpenAI、DeepSeek、通义千问 DashScope、智谱 GLM、Kimi / Moonshot、火山引擎豆包 Ark、Google Gemini、Anthropic Claude（原生 `/v1/messages`）、OpenRouter、硅基流动 SiliconFlow、Ollama 本地模型、自定义 OpenAI 兼容 / vLLM / OneAPI**
  - API Key 经 **AES-256-GCM + AAD** 加密存储，禁止跨站重定向防凭据泄露；内网/本地模型需显式开启 `VESPERLENS_ALLOW_PRIVATE_LLM=true`
  - 前端提供对话历史（按登录用户隔离缓存、防止并发串台）、工具调用 trace 折叠面板、安全 JSX Markdown 渲染、资产预览表及详情抽屉
- **企业情报 & ICP 备案**
  - 企业清单管理，支持 Excel / ENScan 多表批量导入并自动推断上级单位、清洗数据来源列
  - **双向交互式股权关系图谱**（向上控股 / 向下子公司 / 双向）与企业详情抽屉
  - ICP 备案管理、多源测绘反查与按企业树聚合并导出资产报表
- **积分明细 & 缓存风控**
  - **Cache-First 本地 PostgreSQL 缓存**，相同查询在 TTL 内不重复扣费
  - 「记录 → 积分流水」视图统计各引擎/场景消耗与缓存节省额度，支持按用户限制每日实时查询次数
- **Agent 与脚本接入（个人 API Token + MCP）**
  - 每位用户可创建 `vl_…` 个人 API Token（哈希存储、仅限只读接口白名单、默认只读缓存、随账号状态自动吊销），供脚本与本地 Agent 使用
  - 基于官方 SDK 的 **MCP 服务**（`vesperlens-mcp`）与配套 **Skill**：Claude Code / Claude Desktop / Cursor 等可以 0 积分检索资产、企业图谱与 ICP 备案，所有结果都标记为不可信数据，详见[接入本地 AI Agent](#接入本地-ai-agentmcp-服务--skill)
- **批量测绘、资产台账、监控告警与工具箱**
  - 单批最多 200 个目标分片测绘，支持后台异步生成 XLSX / CSV / JSON 导出任务
  - 项目资产台账支持状态流转、标签备注与导出
  - 定时资产变更监控，自动比对基线并推送至 **飞书 / 钉钉 / 企业微信 / 通用 Webhook**
  - 内置 Favicon MMH3 / MD5 计算与 SSL 证书序列号转换工具箱

---

## 5 分钟快速上手

1. **克隆仓库并准备环境变量**：
   ```bash
   git clone https://github.com/kN4im3/VesperLens.git
   cd VesperLens
   cp .env.example .env
   # 编辑 .env，务必修改 VESPERLENS_DB_PASSWORD 和 VESPERLENS_ADMIN_PASS
   ```
2. **启动服务**（默认纯 Docker 模式，不占用宿主机 80/443）：
   ```bash
   docker compose up -d --build
   ```
   如需容器内置 Caddy 自动 HTTPS 或配合宿主机 Caddy / Nginx 使用，请直接跳转 [多模式部署指南](#多模式部署指南)。
3. **登录并设置自己的密码**：
   访问 `http://127.0.0.1:8088`（或你的反代域名），使用 `.env` 中的管理员账号登录。如果账号仍在使用公开的默认密码，平台会要求你先设置新密码才能继续；之后也可随时在右上角菜单再次修改。
4. **配置测绘引擎 API Key**：
   进入 **「设置 → 测绘引擎」**，填入 360 Quake / ZoomEye / FOFA 的 API Key（支持多行 Key 轮询池）并启用，点击测试连通性确认额度正常。
5. **（可选）配置大模型并启用 AI 助手**：
   进入 **「设置 → 大模型」**，点击厂商模板快速添加并启用任意模型，测试连通性后点击顶栏的 **AI 助手** 图标即可使用。
6. **（可选）让本地 AI Agent（Claude Code 等）使用本平台**：
   创建个人 API Token 并安装 `vesperlens-mcp`，见[接入本地 AI Agent](#接入本地-ai-agentmcp-服务--skill)。

> **接入本地 Ollama / 内网 vLLM 提示**：
> 在 `.env` 中设置 `VESPERLENS_ALLOW_PRIVATE_LLM=true` 后重启容器。若 VesperLens 运行在 Docker 容器内而 Ollama 运行在宿主机上，Base URL 建议使用 `http://host.docker.internal:11434/v1`（Linux 可同时在 `docker-compose.yml` 的 `vesperlens` 服务下配置 `extra_hosts: ["host.docker.internal:host-gateway"]`）。

---

## 角色权限矩阵（RBAC）

| 角色 | 测绘查询 / AI 助手 / 历史 | 强制实时刷新 | 批量测绘 / 导出 / 项目台账 / 监控 | 测绘引擎 / 大模型配置 / 用户管理 / 系统设置 |
| :--- | :---: | :---: | :---: | :---: |
| **超级管理员 (`admin`)** | 全部 | 允许 | 全部 | 允许 |
| **安全分析员 (`analyst`)** | 全部 | 允许 | 允许 | 仅查看状态与个人主题 |
| **只读审计员 (`viewer`)** | 受限条数（AI 缓存优先） | 禁止（仅走缓存） | 仅查看，禁止批量导出与修改 | 仅查看状态与个人主题 |

---

## 个人 API Token（供脚本与本地 Agent 使用）

每位用户可在 **「设置 → API Token 与 MCP」**（右上角账号菜单也可进入）创建个人访问令牌（`vl_…`，仅创建时显示一次，有效期 1–365 天，同时最多 10 个有效令牌）。令牌以所有者的身份工作（角色与每日实时查询限额照常生效），但被刻意收窄：

- **仅限查询类接口**：资产测绘、字段/预设、语法转换、企业清单/图谱/资产、ICP 备案、导出任务、历史记录、项目、积分汇总。账号、令牌、用户、系统设置、引擎、大模型、AI 对话以及所有写入类接口一律返回 `403`。
- **默认仅读缓存**：除非创建时勾选「允许实时查询」，否则搜索与导出只读取平台本地缓存，不会调用上游引擎（0 积分）；未缓存的查询返回空结果并给出提示。
- 令牌以 SHA-256 哈希存储，按令牌限流（60 次/分钟），账号被禁用、删除、被管理员重置密码或用户自己修改密码时自动吊销；创建令牌需再次输入登录密码（输错会计入登录锁定）；同一 IP 反复提交不存在的令牌会被临时限制；管理员可在同一页面查看（不含令牌内容）并吊销任意令牌。

```bash
curl -H "Authorization: Bearer $VESPERLENS_TOKEN" https://your-host/api/v1/search/presets
```

---

## 接入本地 AI Agent（MCP 服务 + Skill）

让 **Claude Code**、Claude Desktop、Cursor 等本地 AI Agent 直接使用你部署的 VesperLens。一个小程序 `vesperlens-mcp` 运行在**你自己的电脑**上，凭个人 API Token 通过 HTTPS 访问你的服务器：

```text
本地 Agent ──stdio──▶ vesperlens-mcp（你的电脑）──HTTPS + 令牌──▶ 你的 VesperLens 服务器
```

服务器侧无需任何改动，只要能通过 **https** 访问，并且是包含 API Token 功能的版本。

**快速配置（以 Claude Code 为例）**

1. **创建令牌**：平台 **「设置 → API Token 与 MCP」**。除非确实要让 Agent 消耗引擎积分，否则不要勾选「允许实时查询」。
2. **获取程序**：到项目的 [Releases](https://github.com/kN4im3/VesperLens/releases) 页面下载与你系统对应的压缩包（名为 `vesperlens-mcp x.y.z` 的版本），用 `SHA256SUMS` 校验，把 `vesperlens-mcp` 放到 `PATH` 中（如 `/usr/local/bin`）。也可以自行编译：`cd mcp && go build -o vesperlens-mcp .`
3. **注册到 Claude Code**：
   ```bash
   claude mcp add vesperlens \
     --env VESPERLENS_URL=https://你的平台域名 \
     --env VESPERLENS_TOKEN=vl_xxxxxxxx \
     -- /usr/local/bin/vesperlens-mcp
   ```
4. **安装 Skill**，让 Agent 知道如何安全地使用这些工具：把 [`skills/vesperlens`](skills/vesperlens/SKILL.md) 目录复制到 `~/.claude/skills/`。
5. **自检**（可选但建议）：在终端设置好 `VESPERLENS_URL` 和 `VESPERLENS_TOKEN` 后运行 `vesperlens-mcp --check`，一条命令验证地址、令牌、连通性和权限边界，不消耗积分。详见 [`mcp/README.md`](mcp/README.md#自检)。

**Agent 能做什么**（10 个固定工具，除“创建仅缓存的导出记录”外全部只读）

| 方面 | 工具 |
| --- | --- |
| 资产 | `search_assets`、`translate_query` |
| 企业 | `list_enterprises`、`get_enterprise`、`get_enterprise_graph`、`list_enterprise_assets` |
| ICP 备案 | `query_icp` |
| 账号与导出 | `get_account_status`、`create_export_task`、`list_export_tasks` |

**默认安全**：检索只读本地缓存（0 积分；实时查询需要三重独立开启），所有结果都标记为不可信数据以抵御来自扫描内容的提示注入，并且拒绝通过明文 HTTP 发送令牌、拒绝跟随重定向。

Claude Desktop / Cursor 的配置、全部环境变量、完整安全模型与发版流程详见 **[`mcp/README.md`](mcp/README.md)**。

---

## 目录结构

```text
vesperlens/
├── backend/                # Go (Gin + GORM + PostgreSQL) 后端服务
│   ├── cmd/server/         # 服务入口（优雅停机）
│   └── internal/
│       ├── config/         # 环境变量与 .env 加载
│       ├── crypto/         # bcrypt 密码哈希 & AES-256-GCM 密钥加解密
│       ├── database/       # PostgreSQL 连接池、自动迁移与初始化种子数据
│       ├── handler/        # Gin HTTP 路由、鉴权与业务处理器
│       ├── middleware/     # JWT 认证、RBAC 拦截、限流与 CORS
│       ├── model/          # 数据表模型（含 LLM / AI 对话模型）
│       ├── provider/       # Quake v3 / ZoomEye v2 / FOFA v1 适配器与跨源去重
│       └── service/        # 搜索缓存、LLM 客户端、AI Agent、企业情报、监控调度等
├── frontend/               # React 19 + Vite 6 + TypeScript + IBM Carbon（路由级按需加载）
├── mcp/                    # vesperlens-mcp：面向本地 AI Agent 的 stdio MCP 服务（独立 Go module）
├── skills/vesperlens/      # SKILL.md：教 Agent 安全使用这些 MCP 工具的手册
├── deploy/
│   ├── caddy/              # Docker 内置 Caddy 配置（Auto HTTPS / Cloudflare Origin CA）
│   ├── host/               # 宿主机（物理机）Caddy / Nginx 反向代理模板
│   └── systemd/            # Linux systemd 二进制托管模板
├── .github/workflows/      # CI：后端（含 PostgreSQL）、MCP、前端、compose 校验
├── docs/screenshots/       # README 运行截图
├── .env.example            # 环境变量完整模板
├── docker-compose.yml      # 默认无 Caddy；通过 --profile caddy 启用内置 Caddy
├── Dockerfile              # 多阶段构建（Go + 前端一体化镜像）
├── Makefile                # 本地测试、单机二进制与 MCP 构建
├── LICENSE                 # MIT 开源许可证
├── SECURITY.md             # 安全政策与合法授权声明
└── CONTRIBUTING.md         # 贡献指南
```

---

## 多模式部署指南

VesperLens 支持 **4 种部署模式**，无论服务器是否已安装宿主机 Caddy / Nginx，均可开箱即用：

| 模式 | 适用场景 | 是否使用宿主机 Caddy | 启动方式 |
| :--- | :--- | :---: | :--- |
| **模式 A：纯 Docker** | 内网使用、快速体验或前置外部负载均衡 | 否 | `docker compose up -d --build` |
| **模式 B：Docker 内置 Caddy** | 单项目服务器、希望容器一键托管 HTTPS | 否（容器内置） | `docker compose --profile caddy up -d --build` |
| **模式 C：宿主机 Caddy / Nginx** | 单台物理机托管多个 Docker 项目、共享 80/443 与泛域名证书 | 是 | `docker compose up -d --build` + 宿主机反代模板 |
| **模式 D：源码 / 二进制 + systemd** | 无 Docker 环境或轻量级 Linux 服务器 | 可选 | `make build-all` + [vesperlens.service.example](./deploy/systemd/vesperlens.service.example) |

### 模式 A：纯 Docker Compose（不启用 Caddy）

- 仅本机访问（或配合外部网关）：保持 `.env` 中 `VESPERLENS_BIND_HOST=127.0.0.1`
- 直接通过 `http://服务器IP:8088` 访问：将 `VESPERLENS_BIND_HOST` 设为 `0.0.0.0`，并同步更新 `VESPERLENS_CORS_ORIGINS=http://你的服务器IP:8088`

```bash
docker compose up -d --build
```

默认不启动 Caddy 容器，宿主机 `80/443` 端口保持空闲。

### 模式 B：Docker 内置 Caddy 一键 HTTPS（无需物理机安装 Caddy）

#### B1. Let's Encrypt 自动证书

```env
VESPERLENS_DOMAIN=vesperlens.example.com
VESPERLENS_CADDYFILE=./deploy/caddy/Caddyfile.auto
VESPERLENS_CORS_ORIGINS=https://vesperlens.example.com
```

确保域名已解析到当前服务器且安全组放行 `80/443`，然后启动：

```bash
docker compose --profile caddy up -d --build
```

#### B2. Cloudflare Origin CA 证书

将 Cloudflare Origin CA 证书和私钥放到 `./certs/origin.pem` 与 `./certs/origin.key`（执行 `chmod 600 ./certs/origin.key`），在 `.env` 中配置：

```env
VESPERLENS_DOMAIN=vesperlens.example.com
VESPERLENS_CADDYFILE=./deploy/caddy/Caddyfile.cloudflare
VESPERLENS_CERTS_DIR=./certs
VESPERLENS_CORS_ORIGINS=https://vesperlens.example.com
```

Cloudflare 后台开启 **Proxied（橙色小云朵）** 且 **SSL/TLS 模式设为 Full (strict)**，然后启动：

```bash
docker compose --profile caddy up -d --build
```

### 模式 C：宿主机（物理机）Caddy / Nginx 反向代理（多项目通用）

VesperLens 默认仅绑定 `127.0.0.1:8088`（PostgreSQL 绑定 `127.0.0.1:5433`），直接启动默认栈即可避免与宿主机 `80/443` 冲突：

```bash
# .env 中设置 VESPERLENS_CORS_ORIGINS=https://vesperlens.example.com
docker compose up -d --build
```

按宿主机已有组件选择其一：

- **宿主机 Caddy**：参考 [deploy/host/Caddyfile.host.example](./deploy/host/Caddyfile.host.example) 追加站点块，执行：
  ```bash
  sudo caddy validate --config /etc/caddy/Caddyfile && sudo systemctl reload caddy
  ```
- **宿主机 Nginx**：参考 [deploy/host/nginx.conf.example](./deploy/host/nginx.conf.example) 放置到 `sites-available` / `conf.d`，执行：
  ```bash
  sudo nginx -t && sudo systemctl reload nginx
  ```

### 模式 D：源码 / 二进制 + systemd 部署

```bash
make build-all
# 将 backend/.env.example 复制为 backend/.env 并填写 PostgreSQL 连接信息
# 参考 deploy/systemd/vesperlens.service.example 注册 systemd 服务
```

本地开发模式：

```bash
docker compose up -d postgres
cd backend && cp .env.example .env && go run ./cmd/server
# 另开终端
cd frontend && npm install && npm run dev
```

---

## 环境变量说明

| 变量名 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `VESPERLENS_ADDR` | `:8088` | 后端服务监听地址 |
| `VESPERLENS_BIND_HOST` | `127.0.0.1` | `docker-compose.yml` 宿主机绑定网卡 IP（反代部署保持 `127.0.0.1`） |
| `VESPERLENS_PORT` | `8088` | `docker-compose.yml` 宿主机映射端口 |
| `VESPERLENS_PG_PORT` | `5433` | `docker-compose.yml` PostgreSQL 宿主机映射端口 |
| `VESPERLENS_TRUSTED_PROXIES` | 空（Compose 默认 `127.0.0.1,::1,172.16.0.0/12`） | 可信反向代理 IP/CIDR 列表（逗号分隔） |
| `VESPERLENS_ALLOW_PRIVATE_LLM` | `false` | 是否允许 AI 大模型配置访问本地/私网地址（如 Ollama / vLLM） |
| `VESPERLENS_ALLOW_PRIVATE_WEBHOOKS` | `false` | 是否允许监控告警 Webhook 推送到内网/私网地址 |
| `VESPERLENS_DOMAIN` | `localhost` | Docker 内置 Caddy 绑定的域名 |
| `VESPERLENS_CADDYFILE` | `./deploy/caddy/Caddyfile.auto` | Docker 内置 Caddy 挂载的 Caddyfile 路径 |
| `VESPERLENS_CERTS_DIR` | `./certs` | Docker 内置 Caddy 挂载的证书目录 |
| `VESPERLENS_HTTP_PORT` | `80` | Docker 内置 Caddy HTTP 端口 |
| `VESPERLENS_HTTPS_PORT` | `443` | Docker 内置 Caddy HTTPS 端口 |
| `VESPERLENS_DATA_DIR` | `./data` | 运行时密钥（`.enc_key` / `.jwt_secret`）与异步导出文件存储目录 |
| `VESPERLENS_STATIC_DIR` | `./static`（若存在） | 生产环境托管的前端构建产物目录 |
| `VESPERLENS_DB_DSN` | 空 | 完整 PostgreSQL 连接串；设置后覆盖分项 `DB_*` 配置 |
| `VESPERLENS_DB_HOST` | `127.0.0.1` | PostgreSQL 主机（Compose 内默认 `postgres`） |
| `VESPERLENS_DB_PORT` | `5432` | PostgreSQL 端口 |
| `VESPERLENS_DB_USER` | `vesperlens` | PostgreSQL 用户名 |
| `VESPERLENS_DB_PASSWORD` | `VesperLens@2026` | PostgreSQL 密码（生产环境务必修改） |
| `VESPERLENS_DB_NAME` | `vesperlens` | PostgreSQL 数据库名 |
| `VESPERLENS_DB_SSLMODE` | `disable` | PostgreSQL SSL 模式 |
| `VESPERLENS_DB_TIMEZONE` | `Asia/Shanghai` | 数据库时区 |
| `VESPERLENS_JWT_SECRET` | 自动生成并持久化 | JWT 签名密钥（建议显式配置 32 位以上随机字符串） |
| `VESPERLENS_JWT_EXPIRE_HOURS` | `24` | 登录 Token 有效期（小时） |
| `VESPERLENS_ENC_KEY` | 自动生成并持久化 | API Key 的 AES-256-GCM 加密主密钥（**务必持久化备份**） |
| `VESPERLENS_CORS_ORIGINS` | `http://localhost:5173,...` | 允许跨域的来源列表（逗号分隔） |
| `VESPERLENS_ADMIN_USER` | `admin` | 首次空库初始化的管理员用户名 |
| `VESPERLENS_ADMIN_PASS` | `VesperLens@2026` | 首次空库初始化的管理员密码 |
| `GIN_MODE` | `debug` | Gin 运行模式（生产环境建议 `release`） |

> **旧版兼容说明**：由 CyberLens 升级而来的既有部署仍自动兼容旧版 `CYBERLENS_*` 环境变量及历史加密 API Key，无需立即重填密钥。
>
> ⚠️ **默认值已变更**：兼容的只是环境变量*名称*，内置*默认值*已改为 `vesperlens`（数据库用户/库名）和 `VesperLens@2026`（数据库密码/初始管理员密码）。若旧部署依赖默认值（未配置 `.env`），升级前请显式设置 `VESPERLENS_DB_USER=cyberlens`、`VESPERLENS_DB_NAME=cyberlens`、`VESPERLENS_DB_PASSWORD=CyberLens@2026`；已有的 PostgreSQL 数据卷会保留原用户与库名，不会自动改名。已有管理员密码不受影响。升级后所有登录态会失效一次（JWT 签发方标识变更），重新登录即可。
>
> 启动时若检测到管理员账号仍在使用公开的默认密码（`VesperLens@2026` / `CyberLens@2026`），服务端会输出警告日志，**并要求该账号在下次登录时先修改密码**，修改前无法使用其他功能。

---

## 日常运维

- **拉取更新并平滑重建应用容器**（不影响 PostgreSQL 数据与 `./data/`）：
  ```bash
  git pull
  docker compose up -d --build vesperlens
  ```
- **备份与恢复数据库**：
  ```bash
  # 备份
  docker exec vesperlens-postgres pg_dump -U vesperlens -c vesperlens > vesperlens_backup.sql
  # 恢复（需同时保留原 ./data/.enc_key 或 VESPERLENS_ENC_KEY 才能解密已有 API Key）
  docker exec -i vesperlens-postgres psql -U vesperlens -d vesperlens < vesperlens_backup.sql
  ```
- **修改已初始化的 PostgreSQL 密码**：
  ```bash
  docker exec -it vesperlens-postgres psql -U vesperlens -d vesperlens -c "ALTER USER vesperlens WITH PASSWORD '新密码';"
  # 同步更新 .env 中的 VESPERLENS_DB_PASSWORD 后执行：
  docker compose up -d
  ```

---

## 安全与合规

- 所有外部 API Key、ICP Token 与大模型 API Key 均经 AES-256-GCM（带 AAD）加密存储；
- 默认拒绝访问回环、私网与链路本地地址（SSRF 防护），LLM 接口禁止跨站重定向；
- 会话可撤销：用户修改密码或管理员重置密码后，此前签发的所有登录立即失效（修改者本人保持登录）；
- 账号级防暴力破解：连续 5 次登录失败后账号临时锁定 15 分钟（管理员可在「用户管理」页解锁）；响应不会泄露用户是否存在或是否被锁定，锁定期间的尝试不会延长锁定；
- 公开的默认密码以及由管理员设置的密码都属于临时密码：用户必须先设置自己的密码才能使用平台；
- 个人 API Token 以哈希存储，仅可访问只读接口白名单，默认只读缓存，并随账号状态自动吊销（详见「个人 API Token」）；
- MCP 服务只暴露固定的只读工具集，默认只读缓存（0 积分，实时查询需要三重独立开启），把返回的扫描数据一律视为不可信以抵御提示注入，并拒绝对非本机地址使用明文 HTTP 及跟随重定向，避免令牌泄露（详见 [`mcp/README.md`](mcp/README.md)）；
- 漏洞上报流程与更多安全加固建议请参阅 [SECURITY.md](./SECURITY.md)。

---

## 参与贡献

欢迎提交 Issue 与 Pull Request！本地开发环境搭建、测试命令及 PR 规范请参阅 [CONTRIBUTING.md](./CONTRIBUTING.md)。

---

## 社区交流

欢迎扫码加入 **VesperLens** 微信交流群，交流使用体验、部署问题与功能建议：

<p align="left">
  <img src="./docs/wechat-group.jpg" alt="VesperLens 微信交流群" width="240" />
</p>

> 注：微信群二维码 7 天内有效，若提示过期（如超过 1 月 3 日），欢迎提交 Issue 提醒更新。

---

## 开源许可

本项目基于 [MIT License](./LICENSE) 开源。
