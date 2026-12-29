# 测绘查询语法速查

## 先用 filters

`search_assets` / `translate_query` / `create_export_task` 的 `filters` 是跨引擎的结构化条件，平台自动翻译。能用 `filters` 表达的，就不要手写语法。下面是**平台翻译器的真实输出**（可用 `translate_query` 自行核对）：

| filters | Quake | FOFA | ZoomEye |
| --- | --- | --- | --- |
| `ip: 1.2.3.0/24` | `ip:"1.2.3.0/24"` | `ip="1.2.3.0/24"` | `ip="1.2.3.0/24"` |
| `domain: example.com`, `port: 443` | `domain:"example.com" AND port:443` | `domain="example.com" && port="443"` | `domain="example.com" && port=443` |
| `title: 后台登录`, `service: http`, `component: nginx` | `title:"后台登录" AND service:"http" AND app:"nginx"` | `title="后台登录" && protocol="http" && app="nginx"` | `title="后台登录" && service="http" && app="nginx"` |
| `country: CN`, `city: 北京`, `asn: AS4134`, `org: 示例公司` | `country:"CN" AND city_cn:"北京" AND asn:4134 AND org:"示例公司"` | `country="CN" && city="北京" && asn="4134" && org="示例公司"` | `country="CN" && city="北京" && asn=4134 && org="示例公司"` |
| `country: 中国`（非 2 位代码） | `country_cn:"中国"` | `country="中国"` | `country="中国"` |

要点：`country` 填 2 位代码（`CN`）或中文名都行；`asn` 可带或不带 `AS` 前缀；多个条件之间是 AND。同时给了 `query` 时，它会以 `(…)` 附加在后面，例如 Quake：`port:8080 AND (body="admin")`。

## 什么时候才需要手写 `query`

`filters` 没有的字段：`body`（响应内容）、`header`、`server`、`status_code`、`cert`、`icon_hash`、`icp`、`host` 等。这时：

1. **用 `engines` 指定一个引擎**，按它的语法写。
2. 或者先看下表，或调用平台的字段表（REST：`GET /api/v1/search/fields`）。

> ⚠️ 没指定 `engines` 时，`query` 会**原样**发给所有启用的引擎。同一串在 Quake、FOFA、ZoomEye 上语法互不兼容（运算符、字段名都不同），不兼容的引擎会报错或给出无关结果。

## 统一字段表 → 各引擎原生字段

来自平台内置的 `fields.json`（`GET /api/v1/search/fields` 可取到最新版本）：

| 统一名 | 含义 | Quake | FOFA | ZoomEye |
| --- | --- | --- | --- | --- |
| `ip` | IP / 网段 | `ip` | `ip` | `ip`（网段用 `cidr`） |
| `port` | 端口 | `port` | `port` | `port` |
| `domain` | 域名 | `domain` | `domain` | `domain` |
| `host` | 主机名 | `hostname` | `host` | `hostname` |
| `title` | 网页标题 | `title` | `title` | `title` |
| `body` | 响应正文 | `response` | `body` | `http.body` |
| `header` | 响应头 | `headers` | `header` | `http.header` |
| `server` | Server 头 | `server` | `server` | `http.header.server` |
| `app` | 组件/产品 | `app` | `app` | `app` |
| `status_code` | HTTP 状态码 | `status_code` | `status_code` | `http.header.status_code` |
| `cert` | 证书 | `cert` | `cert` | `ssl` |
| `icon_hash` | 图标哈希 | `favicon`（**MD5**） | `icon_hash`（**MMH3**） | `iconhash`（MMH3/MD5） |
| `org` | 所属组织 | `org` | `org` | `org` |
| `asn` | 自治系统号 | `asn` | `asn` | `asn` |
| `country` | 国家 | `country` | `country` | `country` |
| `city` | 城市 | `city` | `city` | `city` |
| `protocol` | 服务/协议 | `service` | `protocol` | `service` |
| `icp` | ICP 备案号 | `icp` | `icp` | （不支持） |

注意 `protocol` 这一行：同一个概念在 Quake 和 ZoomEye 叫 `service`，在 FOFA 叫 `protocol`。图标哈希三家算法不同，不能直接互用。

## 运算符

已在平台预设与翻译器里确认的写法：

| | Quake | FOFA | ZoomEye |
| --- | --- | --- | --- |
| 与 | `AND` | `&&` | `&&` |
| 或 | 见 Quake 官方文档 | `||`，如 `(protocol="http" || protocol="https")` | 见 ZoomEye 官方文档 |
| 分组 | `( )` | `( )` | `( )` |
| 字符串值 | 双引号 `"…"` | 双引号 `"…"` | 双引号 `"…"` |
| 数字值 | `port:443`（不加引号） | `port="443"`（加引号） | `port=443`（不加引号） |

没在上表“确认”的运算符不要猜，先 `translate_query` 看平台怎么写，或让用户到引擎官方文档确认。值里的双引号要写成 `\"`。

## 平台内置预设（真实可用的例子）

`GET /api/v1/search/presets` 返回完整列表，每条都有三家各自的写法：

| 预设 | Quake | FOFA |
| --- | --- | --- |
| Nginx Web 资产 | `app:"Nginx" AND port:443 AND country:"CN"` | `app="nginx" && port="443" && country="CN"` |
| 开放 SSH 管理端口 | `service:"ssh" AND port:22` | `protocol="ssh" && port="22"` |
| Redis 6379 | `service:"redis" AND port:6379` | `protocol="redis" && port="6379"` |
| 管理后台登录页 | `title:"后台管理" AND service:"http"` | `title="后台管理" && (protocol="http" \|\| protocol="https")` |

## 查询策略

- 范围越具体越好：`domain` / `org` / `icp` / 企业名下资产，比 `title="login"` 这种泛查询靠谱且结果可管理。
- 缓存只含平台以前查过的内容，所以复用平台已有的查询形态更容易命中；命中不到时见 SKILL.md“缓存为空 ≠ 没有资产”。
