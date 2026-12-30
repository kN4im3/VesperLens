# vesperlens-mcp

让本地 AI Agent（Claude Code、Claude Desktop、Cursor 等支持 MCP 的客户端）通过**个人 API Token**查询 VesperLens 平台。
它是一个独立的小程序（stdio 传输），只调用平台的 REST API，自身不保存任何数据。

## 安全模型（先看这个）

| | |
| --- | --- |
| **只读、默认零积分** | 检索与导出默认 `cache_only`：只查平台本地缓存，不访问上游引擎、不访问目标。导出任务永远是只读缓存。 |
| **实时查询是双重开关** | 需要 ① 创建 Token 时勾选「允许实时查询」，并且 ② 启动 MCP 时设置 `VESPERLENS_ALLOW_LIVE=true`，且 Agent 在该次调用里显式传 `live: true`。三者缺一不可。 |
| **工具面固定且很窄** | 没有用户/设置/引擎密钥/LLM/改密/建令牌类工具；平台侧对 Token 还有一份默认拒绝的路由白名单作为第二道防线。 |
| **结果是不可信数据** | 页面标题、横幅、备案名等可能由攻击者任意构造（提示注入）。每个结果都带 `untrusted_data` 标记和说明，去掉了 `raw_data`、单字段限长 300 字、清除控制字符与双向文字覆盖符、单次结果限 60 KB。 |
| **令牌不外泄** | 拒绝通过明文 http 连接非本机地址；不跟随任何重定向；令牌只出现在 `Authorization` 头里，不写日志、不进错误信息。 |

## 安装

### 方式一：下载预编译二进制（推荐）

到仓库的 **Releases** 页面，下载标题为 `vesperlens-mcp x.y.z` 的版本中与你系统对应的压缩包（`linux`/`darwin`(macOS)/`windows`，`amd64`/`arm64`），校验后解压：

```bash
# 校验（Linux）；macOS 用 shasum -a 256 -c SHA256SUMS --ignore-missing
sha256sum -c SHA256SUMS --ignore-missing

tar -xzf vesperlens-mcp_<版本>_<系统>_<架构>.tar.gz
sudo install vesperlens-mcp_*/vesperlens-mcp /usr/local/bin/vesperlens-mcp
vesperlens-mcp --version
```

二进制**没有代码签名**：macOS 若用浏览器下载，可能提示“无法验证开发者”，执行
`xattr -d com.apple.quarantine /usr/local/bin/vesperlens-mcp` 即可（用 curl 下载不会有这个标记）；Windows 可能出现 SmartScreen 提示。
不放心的话请用方式二自行编译，并用 `SHA256SUMS` 核对下载文件。

### 方式二：从源码编译

需要 Go 1.25+：

```bash
cd mcp
go build -ldflags "-s -w -X main.version=$(git describe --tags --always)" -o vesperlens-mcp .
```

交叉编译示例：`GOOS=darwin GOARCH=arm64 go build -o vesperlens-mcp .`。把生成的二进制放到固定位置（下面以 `/usr/local/bin/vesperlens-mcp` 为例）。

## 创建令牌

登录平台 → **设置 → API Token 与 MCP**（右上角账号菜单也可进入）→ 新建令牌。建议：名称写清楚用途（如 `claude-code-laptop`）、有效期尽量短、**不要**勾选「允许实时查询」（除非你确实要让 Agent 花积分）。令牌只显示一次。

## 配置客户端

环境变量：

| 变量 | 说明 |
| --- | --- |
| `VESPERLENS_URL` | 平台地址，如 `https://vesperlens.example.com`（必填；非本机地址必须是 https） |
| `VESPERLENS_TOKEN` | 个人 API Token，以 `vl_` 开头（必填） |
| `VESPERLENS_ALLOW_LIVE` | `true` 时允许 Agent 请求实时查询（默认关闭） |
| `VESPERLENS_ALLOW_INSECURE_HTTP` | `true` 时允许通过明文 http 连接非本机地址（仅限可信内网，不推荐） |

**Claude Code：**

```bash
claude mcp add vesperlens \
  --env VESPERLENS_URL=https://vesperlens.example.com \
  --env VESPERLENS_TOKEN=vl_xxxxxxxx \
  -- /usr/local/bin/vesperlens-mcp
```

**Claude Desktop / Cursor 等**（`claude_desktop_config.json`、`.cursor/mcp.json` 同一结构）：

```json
{
  "mcpServers": {
    "vesperlens": {
      "command": "/usr/local/bin/vesperlens-mcp",
      "env": {
        "VESPERLENS_URL": "https://vesperlens.example.com",
        "VESPERLENS_TOKEN": "vl_xxxxxxxx"
      }
    }
  }
}
```

其它支持 stdio MCP 的客户端同理：命令填二进制路径，通过环境变量传入地址与令牌，配置写法以该客户端文档为准。

> 令牌放在客户端配置文件里，请保证该文件只有你自己可读，不要提交到 Git。

配套的使用手册见 [`skills/vesperlens/SKILL.md`](../skills/vesperlens/SKILL.md)，把整个 `skills/vesperlens` 目录放进客户端的 skills 目录（如 `~/.claude/skills/`）即可让 Agent 学会如何正确使用这些工具。

### 自检

配置好后，先运行一次自检，再交给 Agent 用（环境变量与上面注册时填的一致；令牌用 `read -rs` 输入，不会进 shell 历史）：

```bash
export VESPERLENS_URL=https://你的平台域名
read -rs VESPERLENS_TOKEN; export VESPERLENS_TOKEN
vesperlens-mcp --check
```

它只发只读请求和一次**仅缓存**检索（0 积分，不联系上游引擎），依次检查：地址与令牌格式、能否连上并通过认证、令牌是否被限制在只读白名单内（管理类接口应被拒绝，若竟然能访问会判失败）、可用的测绘引擎、企业库/备案/积分读取、缓存检索，以及 MCP 协议握手。通过时退出码为 0，有 `✗` 时为 1；报告里不会出现令牌。

## 工具

| 工具 | 用途 |
| --- | --- |
| `search_assets` | 检索资产（`query` 语法或 `filters` 结构化筛选；默认只查缓存） |
| `translate_query` | 把结构化筛选翻译成 Quake / ZoomEye / FOFA 语法 |
| `list_enterprises` / `get_enterprise` | 企业检索与详情 |
| `get_enterprise_graph` | 股权/投资关系图（层级、最小持股比例、方向） |
| `list_enterprise_assets` | 企业名下资产 |
| `query_icp` | ICP 备案 |
| `get_account_status` | 账号、近期积分消耗/节省、已配置引擎 |
| `create_export_task` / `list_export_tasks` | 异步导出（仅缓存；文件需在网页端下载） |

## 发布（维护者）

打一个形如 `mcp-vX.Y.Z`（预发布如 `mcp-vX.Y.Z-rc.1`）的 tag 并推送，`.github/workflows/release-mcp.yml` 会先跑测试，再用
`mcp/scripts/package.sh` 构建 5 个平台的压缩包与 `SHA256SUMS`，并创建 GitHub Release。版本号必须是严格的语义化版本，否则脚本会拒绝。

```bash
git tag mcp-v0.1.0 && git push origin mcp-v0.1.0
```

CI 会在每个 PR 里用同一个脚本演练一遍打包，所以发布流程坏了会在 PR 阶段就发现。

## 开发

```bash
cd mcp
gofmt -l . && go vet ./... && go test -race -count=1 ./...
```

测试覆盖：URL/令牌校验、重定向拒绝、错误映射、响应体积上限、结果净化与截断，以及通过内存传输对假平台调用每个工具（验证默认缓存、实时开关、输入校验与限幅）。
