# CyberLens（网瞳）

多源网络空间测绘聚合查询与资产运营平台，基于 **Go 1.25 (Gin + GORM + PostgreSQL 16)** 与 **React 19 + TypeScript + Vite + Tailwind CSS v4 + shadcn/ui** 构建。

统一对接 **360 Quake (API v3)**、**ZoomEye (API v2)** 与 **FOFA (API v1)**，支持三引擎聚合去重、多 Key 轮询池、本地缓存防误消耗、批量目标测绘、项目资产台账、定时监控告警与多终端响应式适配。

---

## 界面预览

### 概览大盘
展示团队近 7 日查询趋势（实时 vs 缓存）、引擎调用分布、台账处置状态、各平台实时剩余配额与最新告警动态。

![概览大盘](./docs/screenshots/dashboard.png)

### 测绘工作台
支持 360 Quake v3、ZoomEye v2、FOFA v1 单引擎查询与三引擎并发聚合去重，提供条件构建器、左侧维度统计、详情抽屉以及 Excel / CSV / JSON / `IP:Port` / URLs 导出。

![测绘工作台](./docs/screenshots/search.png)

### 测绘引擎与多 Key 轮询池
每个测绘引擎支持配置多个 API Key 自动轮询和故障转移（后端 **AES-256-GCM** 加密存储），提供一键连通性测试与积分明细查询。

![测绘引擎配置](./docs/screenshots/providers.png)

### 系统设置与外观定制
内置主题定制面板（浅色 / 深色 / 跟随系统、8 套强调色、自定义取色器、4 套背景基调与圆角风格）、全局 HTTP/SOCKS5 出站代理、缓存风控及安全审计日志。

![系统设置与主题定制](./docs/screenshots/settings.png)

### 登录页与移动端适配
支持桌面端、iPad 平板与手机端（`< 768px` 滑动抽屉导航与紧凑配额浮层）自适应访问。

| 账号登录页 | 手机端视图 |
| :---: | :---: |
| ![账号登录](./docs/screenshots/login.png) | <img src="./docs/screenshots/mobile.png" alt="手机端视图" width="280" /> |

---

## 核心功能

- **三大主流测绘引擎最新协议**：
  - **360 Quake API v3**：`POST /api/v3/search/quake_service`、`GET /api/v3/user/info`（`X-QuakeToken`）
  - **ZoomEye API v2**：`POST /v2/search`（`qbase64`、`sub_type`、`facets`）、`POST /v2/userinfo`（`API-KEY`）
  - **FOFA API v1**：`GET /api/v1/search/all`、`GET /api/v1/info/my`（兼容纯 `key` 与 `email:key` 格式，受限账号自动降级基础字段）
- **多 Key 轮询 & 积分保护**：
  - 支持按行录入多个 API Key 自动轮询与故障转移
  - **Cache-First 本地查询缓存**：相同语句与分页在 TTL 内命中本地 PostgreSQL 缓存，不重复扣费
  - 支持按用户设置**每日实时查询次数上限**（缓存命中不计入）
- **批量测绘 & 异步 Excel 导出**：
  - 支持粘贴或上传 `.txt` 目标清单（单批最多 200 个 IP / CIDR / 域名），自动分片并发测绘与去重
  - 后台异步翻页拉取并生成带冻结表头与自动筛选的 `.xlsx` / CSV / JSON 报表
- **项目资产台账 & 定时监控告警**：
  - 支持按项目归档资产、流转处置状态（待核查 / 高危 / 已处置 / 已忽略）、编辑标签备注及导出项目报表
  - 内置定时巡检调度器，比对历史基线自动发现新增暴露资产并推送至 **飞书 / 钉钉 / 企业微信 / 通用 Webhook**
- **测绘工具箱**：
  - 支持 URL 抓取或本地上传图标计算 **Favicon MMH3 & MD5 Hash**，一键生成并跳转三引擎查询
  - 内置 SSL 证书十六进制序列号转十进制与 IP/CIDR 三引擎语法生成器

---

## 角色权限矩阵（RBAC）

| 角色 | 测绘查询 / 历史 | 强制实时刷新 | 批量测绘 / 导出 / 项目台账 / 定时监控 | 引擎 Key 配置 / 用户管理 / 系统设置 |
| :--- | :---: | :---: | :---: | :---: |
| **超级管理员 (`admin`)** | 全部 | 允许 | 全部 | 允许 |
| **安全分析员 (`analyst`)** | 全部 | 允许 | 允许 | 仅查看引擎状态与修改个人主题 |
| **只读审计员 (`viewer`)** | 受限条数 | 禁止（仅走缓存） | 仅查看，禁止批量导出与修改 | 仅查看引擎状态与修改个人主题 |

---

## 目录结构

```text
cyberlens/
├── backend/                # Go (Gin + GORM + PostgreSQL) 后端服务
│   ├── cmd/server/         # 服务入口（支持优雅停机）
│   └── internal/
│       ├── config/         # 环境变量与 .env 加载
│       ├── crypto/         # bcrypt 密码哈希 & AES-256-GCM 密钥加解密
│       ├── database/       # PostgreSQL 连接池、自动迁移与初始化种子数据
│       ├── handler/        # Gin HTTP 路由、鉴权与业务处理器
│       ├── middleware/     # JWT 认证、RBAC 角色拦截与 CORS
│       ├── model/          # 12 张核心数据表模型
│       ├── provider/       # Quake v3 / ZoomEye v2 / FOFA v1 适配器与跨源去重
│       └── service/        # 缓存、批量分片、异步 XLSX 导出、监控调度、Favicon 计算
├── frontend/               # React 19 + Vite + TypeScript + Tailwind v4 + shadcn/ui
├── docs/screenshots/       # README 运行截图
├── DESIGN.md               # 前端设计系统规范
├── Dockerfile              # 多阶段构建（Go 二进制 + 前端静态产物一体化镜像）
├── docker-compose.yml      # CyberLens + PostgreSQL 16 编排配置
└── Makefile                # 本地测试与单机生产构建命令
```

---

## 快速部署

### 方式一：Docker Compose 一键部署（推荐）

#### 1. 拉取代码并创建 `.env`

```bash
git clone https://github.com/kN4im3/cyberlens.git
cd cyberlens

cat <<'EOF' > .env
CYBERLENS_PORT=8088
CYBERLENS_PG_PORT=5433

CYBERLENS_DB_USER=cyberlens
CYBERLENS_DB_PASSWORD=请替换为高强度随机密码
CYBERLENS_DB_NAME=cyberlens

CYBERLENS_ADMIN_USER=admin
CYBERLENS_ADMIN_PASS=请替换为管理员强密码

# 若使用宿主机 Caddy/Nginx 反代，保持默认 127.0.0.1 绑定即可；若直接通过服务器 IP 访问，再取消下一行注释：
# CYBERLENS_BIND_HOST=0.0.0.0

# 修改为实际访问地址（例如 https://cyberlens.example.com 或 http://你的服务器IP:8088）
CYBERLENS_CORS_ORIGINS=https://cyberlens.example.com
CYBERLENS_TRUSTED_PROXIES=127.0.0.1,::1,172.16.0.0/12
EOF
```

> **安全提示**：`docker-compose.yml` 默认将服务和 PostgreSQL 端口均绑定到 `127.0.0.1`，防止数据库或内部端口直接暴露到公网。

#### 2. 构建并启动

```bash
docker compose up -d --build
```

启动后访问 `http://127.0.0.1:8088`（或反代域名），使用 `.env` 中配置（或默认 `admin` / `CyberLens@2026`）的管理员账号登录，在 **「测绘引擎」** 中填入 API Key 并启用即可使用。

---

### 方式二：宿主机 Caddy + Cloudflare Origin CA 配置 HTTPS（多项目通用）

若一台服务器同时托管多个 Docker 项目、各自绑定不同子域名，推荐在**宿主机安装一个统一 Caddy** 监听 `80/443`，各个项目容器仅绑定 `127.0.0.1:<端口>` 互不冲突。

#### 1. 放置 Cloudflare Origin CA 泛域名证书

```bash
sudo mkdir -p /etc/caddy/certs
# 上传 Cloudflare Origin CA 证书与私钥（覆盖 *.example.com）
sudo chmod 600 /etc/caddy/certs/origin.key
sudo chown -R caddy:caddy /etc/caddy/certs
```

#### 2. 编辑 `/etc/caddy/Caddyfile`

```caddyfile
{
    servers {
        # 信任 Cloudflare 边缘节点 IP（建议定期核对 https://www.cloudflare.com/ips/）
        trusted_proxies static \
            173.245.48.0/20 103.21.244.0/22 103.22.200.0/22 103.31.4.0/22 \
            141.101.64.0/18 108.162.192.0/18 190.93.240.0/20 188.114.96.0/20 \
            197.234.240.0/22 198.41.128.0/17 162.158.0.0/15 104.16.0.0/13 \
            104.24.0.0/14 172.64.0.0/13 131.0.72.0/22 \
            2400:cb00::/32 2606:4700::/32 2803:f800::/32 2405:b500::/32 \
            2405:8100::/32 2a06:98c0::/29 2c0f:f248::/32
    }
}

(cf_common) {
    tls /etc/caddy/certs/origin.pem /etc/caddy/certs/origin.key
    encode zstd gzip
    header {
        Strict-Transport-Security "max-age=31536000; includeSubDomains"
        X-Content-Type-Options "nosniff"
        X-Frame-Options "DENY"
        Referrer-Policy "strict-origin-when-cross-origin"
        -Server
    }
}

cyberlens.example.com {
    import cf_common
    reverse_proxy 127.0.0.1:8088
}

# 其他 Docker 项目只需继续绑定 127.0.0.1 不同端口并追加站点块即可
# app2.example.com {
#     import cf_common
#     reverse_proxy 127.0.0.1:3000
# }
```

重载 Caddy 生效：`sudo caddy validate --config /etc/caddy/Caddyfile && sudo systemctl reload caddy`。

> **Cloudflare 核对项**：
> - DNS 记录需开启 **Proxied（橙色小云朵）**；
> - **SSL/TLS** 模式设为 **Full (strict)**，并开启 **Always Use HTTPS**；
> - 云服务器安全组仅放行 Cloudflare IP 访问 `443`，不对外开放 `8088`、`5433` 等内部端口。

---

### 方式三：本地开发模式

#### 1. 启动 PostgreSQL 并配置连接

```bash
docker compose up -d postgres
cp backend/.env.example backend/.env
# 若使用默认 docker-compose postgres，注意将 backend/.env 中的 CYBERLENS_DB_PORT 设为 5433
```

#### 2. 分别启动后端与前端

```bash
# 终端 1：启动后端（默认监听 :8088）
cd backend
go run ./cmd/server

# 终端 2：启动前端（默认监听 :5173，已配置 /api 代理到 :8088）
cd frontend
npm install
npm run dev
```

开发模式打开 `http://localhost:5173`；单机纯二进制生产构建可执行 `make run-prod`。

---

## 环境变量说明

| 变量名 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `CYBERLENS_ADDR` | `:8088` | 后端服务监听地址 |
| `CYBERLENS_BIND_HOST` | `127.0.0.1` | `docker-compose.yml` 宿主机绑定网卡 IP（反代部署保持 `127.0.0.1`） |
| `CYBERLENS_PORT` | `8088` | `docker-compose.yml` 宿主机映射端口 |
| `CYBERLENS_TRUSTED_PROXIES` | 空（Compose 默认 `127.0.0.1,::1,172.16.0.0/12`） | 受信任的反向代理 IP/CIDR 列表（逗号分隔，用于正确识别真实客户端 IP） |
| `CYBERLENS_ALLOW_PRIVATE_WEBHOOKS` | 空（`false`） | 是否允许监控告警 Webhook 推送到内网/私网地址（`true`/`1` 启用） |
| `CYBERLENS_DATA_DIR` | `./data` | 运行时密钥（`.enc_key` / `.jwt_secret`）与异步导出文件存储目录 |
| `CYBERLENS_STATIC_DIR` | `./static`（若存在） | 生产环境托管的前端构建产物目录 |
| `CYBERLENS_DB_DSN` | 空 | 完整 PostgreSQL 连接串；设置后覆盖下方分项 `DB_*` 配置 |
| `CYBERLENS_DB_HOST` | `127.0.0.1` | PostgreSQL 主机（Compose 内默认 `postgres`） |
| `CYBERLENS_DB_PORT` | `5432` | PostgreSQL 端口（Compose 宿主机默认映射 `5433`） |
| `CYBERLENS_DB_USER` | `cyberlens` | PostgreSQL 用户名 |
| `CYBERLENS_DB_PASSWORD` | `CyberLens@2026` | PostgreSQL 密码（生产环境务必修改） |
| `CYBERLENS_DB_NAME` | `cyberlens` | PostgreSQL 数据库名 |
| `CYBERLENS_DB_SSLMODE` | `disable` | PostgreSQL SSL 模式 |
| `CYBERLENS_DB_TIMEZONE` | `Asia/Shanghai` | 数据库时区 |
| `CYBERLENS_JWT_SECRET` | 自动生成并持久化 | JWT 签名密钥（建议显式配置 32 位以上随机字符串） |
| `CYBERLENS_JWT_EXPIRE_HOURS` | `24` | 登录 Token 有效期（小时） |
| `CYBERLENS_ENC_KEY` | 自动生成并持久化 | 第三方 API Key 的 AES-256-GCM 加密主密钥（**务必持久化备份**） |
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
  # 恢复（需同时保留原 ./data/.enc_key 才能解密已有 API Key）
  docker exec -i cyberlens-postgres psql -U cyberlens -d cyberlens < cyberlens_backup.sql
  ```
- **修改已初始化的 PostgreSQL 密码**：
  ```bash
  docker exec -it cyberlens-postgres psql -U cyberlens -d cyberlens -c "ALTER USER cyberlens WITH PASSWORD '新密码';"
  # 同步更新 .env 中的 CYBERLENS_DB_PASSWORD 后执行：
  docker compose up -d
  ```
