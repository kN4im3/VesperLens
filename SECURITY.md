# 安全政策（Security Policy）

## 合法授权使用声明

VesperLens 仅用于**经明确授权**的网络安全评估、资产暴露面盘点、企业自身测绘与防御研究。严禁在未获得合法授权的情况下对任何第三方系统、网络或资产进行扫描、测绘或攻击性用途。使用者须自行承担因违规使用产生的一切法律责任。

## 漏洞反馈

如发现本项目的安全漏洞（包括但不限于鉴权绕过、SSRF、密钥泄露、注入风险等），请勿在公开 Issue 中直接披露可利用细节。请通过 GitHub **Security Advisories（Private vulnerability reporting）** 或联系仓库维护者私下提交报告，并尽量附带：

- 漏洞影响范围与受影响版本/提交哈希
- 最小可复现步骤
- 潜在影响与建议修复思路

## 安全设计与运维建议

1. **主密钥与敏感凭据**：
   - 第三方测绘引擎 API Key、外部 ICP Token 与大模型 API Key 均通过 **AES-256-GCM（带 AAD）** 加密后存入 PostgreSQL。
   - 请务必设置并备份 `VESPERLENS_ENC_KEY`（或持久化备份 `./data/.enc_key`）与 `VESPERLENS_JWT_SECRET`。
   - 切勿将 `.env`、`./data/`、`./certs/`、`*.key`、`*.pem` 提交到版本库。
2. **默认拒绝内网请求（SSRF 防护）**：
   - Webhook 推送、Favicon URL 抓取与大模型端点默认拒绝回环、私网、链路本地及保留域名请求。
   - 仅在确需对接本地 Ollama / 内网 vLLM 或内网通知网关时，才显式开启 `VESPERLENS_ALLOW_PRIVATE_LLM=true` 或 `VESPERLENS_ALLOW_PRIVATE_WEBHOOKS=true`。
   - 大模型 HTTP 客户端严格禁止重定向，防止 `Authorization` / `x-api-key` 请求头跨站泄露。
3. **默认绑定本地回环**：
   - `docker-compose.yml` 默认将 Web 服务与 PostgreSQL 均绑定到 `127.0.0.1`，建议配合反向代理（Caddy / Nginx）及防火墙对外提供 HTTPS 服务。
4. **生产账号与数据库口令**：
   - 部署前请务必替换 `.env` 中的默认管理员密码 `VESPERLENS_ADMIN_PASS` 与数据库密码 `VESPERLENS_DB_PASSWORD`。
5. **个人 API Token**：
   - 令牌只存 SHA-256 哈希，明文仅在创建时返回一次；创建需重新输入登录密码，防止仅凭被盗的浏览器会话就生成长期凭据。
   - 令牌只能访问只读接口白名单（默认拒绝），不能创建/管理令牌、修改密码或访问管理、AI 与写入接口；默认仅读取本地缓存，需显式授予「允许实时查询」才会触发上游引擎调用。
   - 账号被禁用、删除或被管理员重置密码时，其令牌自动吊销；用户自行修改密码不会吊销令牌（令牌可在「API Token」页单独吊销），怀疑泄露时请直接吊销。
   - 若令牌泄露：吊销该令牌即可；如怀疑账号本身已被入侵，请让管理员重置密码（会同时吊销该用户的全部令牌与会话）。
