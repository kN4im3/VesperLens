# 参与贡献（Contributing）

感谢你关注并为 CyberLens（网瞳）贡献代码与文档！

## 开发环境准备

- Go 1.25+
- Node.js 20+ 与 npm
- Docker（可选，用于本地快速启动 PostgreSQL 16）

## 本地启动步骤

```bash
# 1. 启动 PostgreSQL
docker compose up -d postgres

# 2. 启动后端（如使用 compose postgres，注意 DB 端口为 5433）
cp backend/.env.example backend/.env
cd backend
go run ./cmd/server

# 3. 启动前端开发服务器（默认代理 /api 到 :8088）
cd frontend
npm install
npm run dev
```

## 提交前验证

提交 PR 前请确认以下检查全部通过：

```bash
# 后端静态检查、并发竞态测试与构建校验
cd backend
go vet ./...
go test -race -count=1 ./...
go build -o /dev/null ./cmd/server

# 前端类型检查与生产构建
cd ../frontend
npm run build
```

## 代码与 PR 规范

- 请基于最新 `main` 创建功能或修复分支（如 `feat/...`、`fix/...`）。
- 保持改动聚焦，避免顺手修改无关模块。
- 新增外部 HTTP 请求逻辑请复用 `backend/internal/service/netguard.go` 中的安全客户端，避免引入 SSRF 风险。
- 涉及新环境变量、数据库模型或 API 行为变化时，请同步更新 `.env.example` 与 `README.md`。
- 切勿提交真实 API Key、`.env`、证书私钥或编译产物。
