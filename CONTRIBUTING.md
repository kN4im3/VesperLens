# 参与贡献（Contributing）

感谢你关注并为 VesperLens 贡献代码与文档！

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
# 后端格式、静态检查、并发竞态测试与构建校验
cd backend
gofmt -l .        # 应无任何输出
go vet ./...
go test -race -count=1 ./...
go build -o /dev/null ./cmd/server

# MCP 服务（独立 Go module）
cd ../mcp
gofmt -l .        # 应无任何输出
go vet ./...
go test -race -count=1 ./...

# 前端类型检查与生产构建
cd ../frontend
npm run build
```

### PostgreSQL 集成测试

企业图谱、大模型配置、AI 对话、认证等逻辑依赖 PostgreSQL。设置 `VESPERLENS_TEST_DSN` 后，这些测试会连接到该库，
并且**每个测试使用独立的临时 schema**（测试结束自动删除），不会碰你的业务数据，但仍建议使用一次性的测试库：

```bash
docker run -d --name vl-test-pg -p 5432:5432 \
  -e POSTGRES_USER=vl_test -e POSTGRES_PASSWORD=vl_test -e POSTGRES_DB=vl_test postgres:16-alpine

export VESPERLENS_TEST_DSN="postgres://vl_test:vl_test@127.0.0.1:5432/vl_test?sslmode=disable"
cd backend && go test -race -count=1 ./...
```

未设置 `VESPERLENS_TEST_DSN` 时这些测试会被**跳过**（其余纯逻辑测试照常运行）；
设置 `VESPERLENS_REQUIRE_DB=1` 则缺少 DSN 时直接失败（CI 即采用此模式，防止集成测试被悄悄跳过）。
新增依赖数据库的测试请使用 `internal/testutil` 的 `testutil.NewDB(t)`。

### 持续集成

`.github/workflows/ci.yml` 会在每个 PR 与推送到 `main` 时自动运行：后端 gofmt / vet / build / 带竞态检测的测试（含 PostgreSQL 服务容器）、
MCP 服务的 gofmt / vet / 竞态测试与 5 个平台的发布打包演练、前端类型检查与构建、`docker-compose.yml` 配置校验。请在合并前确保全部通过。

## 代码与 PR 规范

- 请基于最新 `main` 创建功能或修复分支（如 `feat/...`、`fix/...`）。
- 保持改动聚焦，避免顺手修改无关模块。
- 新增外部 HTTP 请求逻辑请复用 `backend/internal/service/netguard.go` 中的安全客户端，避免引入 SSRF 风险。
- 涉及新环境变量、数据库模型或 API 行为变化时，请同步更新 `.env.example` 与 `README.md`。
- 切勿提交真实 API Key、`.env`、证书私钥或编译产物。
