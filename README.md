# CyberLens（网瞳）· 多源网络空间测绘聚合查询平台

基于 **Go (Gin + GORM + PostgreSQL)** 与 **React + TypeScript + Vite + Tailwind CSS + shadcn/ui** 构建的团队级网络空间测绘 Web 平台。

## 核心特性

- **三大主流测绘引擎最新协议对接**：
  - **360 Quake API v3**（`POST /api/v3/search/quake_service`、`GET /api/v3/user/info`）
  - **ZoomEye API v2**（`POST /v2/search`、`POST /v2/userinfo`）
  - **FOFA API v1**（`GET /api/v1/search/all`、`GET /api/v1/info/my`，兼容纯 `key` 与 `email:key` 格式，VIP 字段自动降级）
- **多 Key 轮询池 & 个人配额限流**：每个引擎支持按行配置多个 Key 自动轮询和故障转移（AES-256-GCM 加密存储）；支持按账号设置每日实时查询限额
- **三引擎并发聚合去重 & 批量目标测绘**：支持可视化语法构建器、三引擎聚合去重，以及批量粘贴/上传 TXT 目标清单（IP / CIDR / 域名）自动分片并发测绘
- **后台异步拉取 & Excel（`.xlsx`）报表导出**：带积分消耗提示二次确认，支持自动翻页拉取并生成带样式的 `.xlsx` / CSV / JSON 报表
- **项目管理与资产台账**：按项目归档收藏重点资产，支持处置状态流转（待核查/高危暴露/已处置/已加白）、标签备注及项目报表导出
- **定时资产监控 & Webhook 变更告警**：定时比对基线快照，发现新增暴露资产自动推送到 **飞书 / 钉钉 / 企业微信 / 通用 Webhook**
- **测绘工具箱 & 态势大盘 & 主题自定义**：内置 Favicon Hash（MMH3 + MD5）抓取/上传计算器、SSL 证书序列号转换、近 7 日态势统计大盘与可视化主题配色定制

## 开发模式启动

### 1. 准备 PostgreSQL 数据库

方式 A（Docker 快速起库）：
```bash
docker compose up -d postgres
```

方式 B（连接已有 PostgreSQL）：
复制 `backend/.env.example` 为 `backend/.env`，填入你的 PostgreSQL 连接参数（或设置 `CYBERLENS_DB_DSN`）：
```bash
cp backend/.env.example backend/.env
```

### 2. 启动后端与前端

```bash
# 终端 1：启动后端（默认监听 :8088，自动建表并初始化默认管理员）
cd backend
go run ./cmd/server

# 终端 2：启动前端（默认监听 :5173，已配置 /api 代理到 :8088）
cd frontend
npm install
npm run dev
```

默认管理员账号：`admin` / `CyberLens@2026`（可通过 `CYBERLENS_ADMIN_USER` / `CYBERLENS_ADMIN_PASS` 覆盖）。

## 生产单机 / Docker 一键部署

```bash
# 方式 1：Docker Compose 一键部署（单容器同时提供 API 与前端页面）
docker compose up -d --build
# 访问 http://localhost:8088

# 方式 2：单二进制 + 静态产物本地部署
make run-prod
```
