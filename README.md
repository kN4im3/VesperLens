# CyberLens（网瞳）

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)

多源网络空间测绘聚合查询与资产运营平台，基于 **Go 1.25 (Gin + GORM + PostgreSQL 16)** 与 **React 19 + TypeScript + Vite 6 + Tailwind CSS v4 + shadcn/ui** 构建。

统一对接 **360 Quake (API v3)**、**ZoomEye (API v2)** 与 **FOFA (API v1)**，并内置 **AI 助手与多厂商大模型配置**、**企业情报（股权图谱 + ICP 备案 + 资产聚合）**、**Cache-First 缓存防误耗**、**积分明细**、**批量测绘与异步导出**、**项目资产台账**及**定时监控告警**。

> **合法授权声明**：本项目仅用于经明确授权的安全评估、资产暴露面管理与防御研究。严禁未授权扫描或测绘任何第三方目标。详见 [SECURITY.md](./SECURITY.md)。

---

## 界面预览

### 概览大盘
展示团队近 7 日查询趋势（实时 vs 缓存）、引擎调用分布、台账处置状态、各平台实时剩余配额与最新告警动态。

![概览大盘](./docs/screenshots/dashboard.png)

### 资产测绘工作台
支持统一搜索引擎式语法、多引擎并发聚合去重、精确分页、维度统计、详情抽屉以及 Excel / CSV / JSON / `IP:Port` / URLs 导出。

![测绘工作台](./docs/screenshots/search.png)

### 测绘引擎与多 Key 轮询池
每个测绘引擎支持配置多个 API Key 自动轮询和故障转移（后端 **AES-256-GCM** 加密存储），提供一键连通性测试与积分查询。

![测绘引擎配置](./docs/screenshots/providers.png)

### 系统设置与外观定制
内置主题定制面板（浅色 / 深色 / 跟随系统、强调色与圆角风格）、全局 HTTP/SOCKS5 出站代理、缓存风控及安全审计日志。

![系统设置与主题定制](./docs/screenshots/settings.png)

### 登录页与移动端适配
支持桌面端、iPad 平板与手机端（`< 768px` 滑动抽屉导航与紧凑配额浮层）自适应访问。

| 账号登录页 | 手机端视图 |
| :---: | :---: |
| ![账号登录](./docs/screenshots/login.png) | <img src="./docs/screenshots/mobile.png" alt="手机端视图" width="280" /> |

---

## 核心功能

- **多引擎资产测绘（统一语法 & 精确分页）**：
  - 支持 **360 Quake v3**、**ZoomEye v2**、**FOFA v1**，按账号权限动态兼容可用字段
  - 统一搜索框自动解析结构化条件并跨引擎翻译、交错去重合并与精确分页
  - 支持多 Key 轮询池、健康度冷却与自动故障转移
- **AI 助手 & 多厂商大模型配置**：
  - **「直接帮我查」模式**：自动调用资产测绘（Cache-First，单次上限 20 条）、企业情报、ICP 备案与平台状态工具，严格遵循当前用户 RBAC 与日限额
  - **「仅生成语法」模式**：0 积分调用语法翻译工具，生成三引擎语句并支持一键跳转「资产测绘」
  - 内置 12 家主流厂商模板：**OpenAI、DeepSeek、通义千问 (DashScope)、智谱 GLM、Kimi / Moonshot、火山引擎豆包 (Ark)、Google Gemini、Anthropic Claude（原生 `/v1/messages`）、OpenRouter、硅基流动、Ollama 本地模型、自定义 OpenAI 兼容 / vLLM / OneAPI**
  - API Key 经 **AES-256-GCM + AAD** 加密存储，禁止跨站重定向防凭据泄露，内网模型通过 `CYBERLENS_ALLOW_PRIVATE_LLM=true` 按需开启
- **企业情报 & ICP 备案**：
  - 企业清单管理、Excel/ENScan 批量导入（含上级单位自动推断）
  - **双向交互式股权关系图谱**（向上控股 / 向下子公司 / 双向）与详情抽屉
  - ICP 备案管理、多源测绘反查与按企业树聚合并导出资产
- **积分明细 & 缓存风控**：
  - **Cache-First 本地 PostgreSQL 缓存**，相同查询在 TTL 内不重复扣费
  - 独立「积分明细」视图统计消耗与缓存节省额度，支持按用户限制每日实时查询次数
- **批量测绘、资产台账、监控告警与工具箱**：
  - 单批最多 200 个目标分片测绘、后台异步生成 XLSX/CSV/JSON 导出任务
  - 项目资产台账状态流转与导出
  - 定时资产变更监控，支持 **飞书 / 钉钉 / 企业微信 / 通用 Webhook**
  - Favicon MMH3 / MD5 计算与证书序列号转换工具箱

---

## 角色权限矩阵（RBAC）

| 角色 | 测绘查询 / AI 助手 / 历史 | 强制实时刷新 | 批量测绘 / 导出 / 项目台账 / 监控 | 测绘引擎 / 大模型配置 / 用户管理 / 系统设置 |
| :--- | :---: | :---: | :---: | :---: |
| **超级管理员 (`admin`)** | 全部 | 允许 | 全部 | 允许 |
| **安全分析员 (`analyst`)** | 全部 | 允许 | 允许 | 仅查看状态与个人主题 |
| **只读审计员 (`viewer`)** | 受限条数（AI 缓存优先） | 禁止（仅走缓存） | 仅查看，禁止批量导出与修改 | 仅查看状态与个人主题 |

---

## 目录结构

```text
cyberlens/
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
├── frontend/               # React 19 + Vite 6 + TypeScript + Tailwind v4 + shadcn/ui
├── deploy/
│   ├── caddy/              # Docker 内置 Caddy 配置（Auto HTTPS / Cloudflare Origin CA）
│   ├── host/               # 宿主机（物理机）Caddy / Nginx 反向代理模板
│   └── systemd/            # Linux systemd 二进制托管模板
├── docs/screenshots/       # 运行截图
├── .env.example            # 环境变量完整模板
├── docker-compose.yml      # 默认无 Caddy；通过 --profile caddy 启用内置 Caddy
├── Dockerfile              # 多阶段构建（Go + 前端一体化镜像）
├── Makefile                # 本地测试与单机二进制生产构建
├── LICENSE                 # MIT 开源许可证
├── SECURITY.md             # 安全政策与合法授权声明
└── CONTRIBUTING.md         # 贡献指南
```

---

## 多模式部署指南

CyberLens 支持 **4 种部署模式**，无论服务器是否已安装宿主机 Caddy / Nginx，均可开箱即用：

| 模式 | 适用场景 | 是否使用宿主机 Caddy | 启动方式 |
| :--- | :--- | :---: | :--- |
| **模式 A：纯 Docker** | 内网使用、快速体验或前置外部负载均衡 | 否 | `docker compose up -d --build` |
| **模式 B：Docker 内置 Caddy** | 单项目服务器、希望容器一键托管 HTTPS | 否（容器内置） | `docker compose --profile caddy up -d --build` |
| **模式 C：宿主机 Caddy / Nginx** | 单台物理机托管多个 Docker 项目、共享 80/443 与泛域名证书 | 是 | `docker compose up -d --build` + 宿主机反代模板 |
| **模式 D：源码 / 二进制 + systemd** | 无 Docker 环境或轻量级 Linux 服务器 | 可选 | `make build-all` + `deploy/systemd/cyberlens.service.example` |

### 准备环境变量

所有 Docker 模式均从 `.env.example` 开始：

```bash
git clone https://github.com/kN4im3/cyberlens.git
cd cyberlens
cp .env.example .env
# 请务必修改 .env 中的 CYBERLENS_DB_PASSWORD 和 CYBERLENS_ADMIN_PASS
```

---

### 模式 A：纯 Docker Compose（不启用 Caddy）

- 若仅本机访问（或配合外部网关）：保持 `CYBERLENS_BIND_HOST=127.0.0.1`
- 若直接通过 `http://服务器IP:8088` 访问：在 `.env` 设置 `CYBERLENS_BIND_HOST=0.0.0.0` 并更新 `CYBERLENS_CORS_ORIGINS=http://你的服务器IP:8088`

```bash
docker compose up -d --build
```

默认不启动 Caddy 容器，宿主机 `80/443` 端口保持空闲。

---

### 模式 B：Docker 内置 Caddy 一键 HTTPS（无需物理机安装 Caddy）

#### B1. Let's Encrypt 自动证书

在 `.env` 中配置：

```env
CYBERLENS_DOMAIN=cyberlens.example.com
CYBERLENS_CADDYFILE=./deploy/caddy/Caddyfile.auto
CYBERLENS_CORS_ORIGINS=https://cyberlens.example.com
```

确保域名已解析到当前服务器且安全组放行 `80/443`，然后启动：

```bash
docker compose --profile caddy up -d --build
```

#### B2. Cloudflare Origin CA 证书

将 Cloudflare Origin CA 证书和私钥放到 `./certs/origin.pem` 与 `./certs/origin.key`（并 `chmod 600 ./certs/origin.key`），在 `.env` 中配置：

```env
CYBERLENS_DOMAIN=cyberlens.example.com
CYBERLENS_CADDYFILE=./deploy/caddy/Caddyfile.cloudflare
CYBERLENS_CERTS_DIR=./certs
CYBERLENS_CORS_ORIGINS=https://cyberlens.example.com
```

Cloudflare 后台开启 **Proxied（橙色小云朵）** 且 **SSL/TLS 模式设为 Full (strict)**，然后启动：

```bash
docker compose --profile caddy up -d --build
```

---

### 模式 C：宿主机（物理机）Caddy / Nginx 反向代理（多项目通用）

CyberLens 默认仅绑定 `127.0.0.1:8088`（PostgreSQL 绑定 `127.0.0.1:5433`），直接启动默认栈即可避免与宿主机 `80/443` 冲突：

```bash
# .env 中设置 CYBERLENS_CORS_ORIGINS=https://cyberlens.example.com
docker compose up -d --build
```

然后按宿主机已有组件选择其一：

- **宿主机 Caddy**：参考 [deploy/host/Caddyfile.host.example](./deploy/host/Caddyfile.host.example) 追加站点块，并执行：
  ```bash
  sudo caddy validate --config /etc/caddy/Caddyfile && sudo systemctl reload caddy
  ```
- **宿主机 Nginx**：参考 [deploy/host/nginx.conf.example](./deploy/host/nginx.conf.example) 放置到 `sites-available` / `conf.d`，并执行：
  ```bash
  sudo nginx -t && sudo systemctl reload nginx
  ```

---

### 模式 D：源码 / 二进制 + systemd 部署

```bash
make build-all
# 将 backend/.env.example 复制为 backend/.env 并填写 PostgreSQL 连接信息
# 参考 deploy/systemd/cyberlens.service.example 注册 systemd 服务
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
| `CYBERLENS_ADDR` | `:8088` | 后端服务监听地址 |
| `CYBERLENS_BIND_HOST` | `127.0.0.1` | `docker-compose.yml` 宿主机绑定网卡 IP（反代部署保持 `127.0.0.1`） |
| `CYBERLENS_PORT` | `8088` | `docker-compose.yml` 宿主机映射端口 |
| `CYBERLENS_PG_PORT` | `5433` | `docker-compose.yml` PostgreSQL 宿主机映射端口 |
| `CYBERLENS_TRUSTED_PROXIES` | 空（Compose 默认 `127.0.0.1,::1,172.16.0.0/12`） | 可信反向代理 IP/CIDR 列表（逗号分隔） |
| `CYBERLENS_ALLOW_PRIVATE_LLM` | `false` | 是否允许 AI 大模型配置访问本地/私网地址（如 Ollama / vLLM） |
| `CYBERLENS_ALLOW_PRIVATE_WEBHOOKS` | `false` | 是否允许监控告警 Webhook 推送到内网/私网地址 |
| `CYBERLENS_DOMAIN` | `localhost` | Docker 内置 Caddy 绑定的域名 |
| `CYBERLENS_CADDYFILE` | `./deploy/caddy/Caddyfile.auto` | Docker 内置 Caddy 挂载的 Caddyfile 路径 |
| `CYBERLENS_CERTS_DIR` | `./certs` | Docker 内置 Caddy 挂载的证书目录 |
| `CYBERLENS_HTTP_PORT` | `80` | Docker 内置 Caddy HTTP 端口 |
| `CYBERLENS_HTTPS_PORT` | `443` | Docker 内置 Caddy HTTPS 端口 |
| `CYBERLENS_DATA_DIR` | `./data` | 运行时密钥（`.enc_key` / `.jwt_secret`）与异步导出文件存储目录 |
| `CYBERLENS_STATIC_DIR` | `./static`（若存在） | 生产环境托管的前端构建产物目录 |
| `CYBERLENS_DB_DSN` | 空 | 完整 PostgreSQL 连接串；设置后覆盖分项 `DB_*` 配置 |
| `CYBERLENS_DB_HOST` | `127.0.0.1` | PostgreSQL 主机（Compose 内默认 `postgres`） |
| `CYBERLENS_DB_PORT` | `5432` | PostgreSQL 端口 |
| `CYBERLENS_DB_USER` | `cyberlens` | PostgreSQL 用户名 |
| `CYBERLENS_DB_PASSWORD` | `CyberLens@2026` | PostgreSQL 密码（生产环境务必修改） |
| `CYBERLENS_DB_NAME` | `cyberlens` | PostgreSQL 数据库名 |
| `CYBERLENS_DB_SSLMODE` | `disable` | PostgreSQL SSL 模式 |
| `CYBERLENS_DB_TIMEZONE` | `Asia/Shanghai` | 数据库时区 |
| `CYBERLENS_JWT_SECRET` | 自动生成并持久化 | JWT 签名密钥（建议显式配置 32 位以上随机字符串） |
| `CYBERLENS_JWT_EXPIRE_HOURS` | `24` | 登录 Token 有效期（小时） |
| `CYBERLENS_ENC_KEY` | 自动生成并持久化 | API Key 的 AES-256-GCM 加密主密钥（**务必持久化备份**） |
| `CYBERLENS_CORS_ORIGINS` | `http://localhost:5173,...` | 允许跨域的来源列表（逗号分隔） |
| `CYBERLENS_ADMIN_USER` | `admin` | 首次空库初始化的管理员用户名 |
| `CYBERLENS_ADMIN_PASS` | `CyberLens@2026` | 首次空库初始化的管理员密码 |
| `GIN_MODE` | `debug` | Gin 运行模式（生产环境建议 `release`） |

---

## 日常运维

- **拉取更新并平滑重建应用容器**（不影响 PostgreSQL 数据与 `./data/`）：
  ```bash
  git pull
  docker compose up -d --build cyberlens
  ```
- **备份与恢复数据库**：
  ```bash
  # 备份
  docker exec cyberlens-postgres pg_dump -U cyberlens -c cyberlens > cyberlens_backup.sql
  # 恢复（需同时保留原 ./data/.enc_key 或 CYBERLENS_ENC_KEY 才能解密已有 API Key）
  docker exec -i cyberlens-postgres psql -U cyberlens -d cyberlens < cyberlens_backup.sql
  ```
- **修改已初始化的 PostgreSQL 密码**：
  ```bash
  docker exec -it cyberlens-postgres psql -U cyberlens -d cyberlens -c "ALTER USER cyberlens WITH PASSWORD '新密码';"
  # 同步更新 .env 中的 CYBERLENS_DB_PASSWORD 后执行：
  docker compose up -d
  ```

---

## 开源许可

本项目基于 [MIT License](./LICENSE) 开源。
