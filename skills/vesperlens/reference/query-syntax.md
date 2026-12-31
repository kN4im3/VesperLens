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

来源标注：**平台代码**是翻译器/预设里实际生成的写法；**官方文档**是 ZoomEye 官方发布的查询语法（`zoomeye.ai/agent.md`、`zoomeye.ai/llms/syntax.md`）；**官方前端**是读 Quake 网站前端代码得到的：Quake 的帮助正文由服务端动态返回、拿不到，但官方前端自己拼查询时用的写法可以确定它接受什么。

| | Quake | FOFA | ZoomEye |
| --- | --- | --- | --- |
| 与 | `AND`（平台代码；官方前端） | `&&`（平台代码） | `&&`（平台代码；官方文档） |
| 或 | `OR`（官方前端）：`domain:"a.com" OR domain:"b.com"` | `\|\|`（平台预设）：`(protocol="http" \|\| protocol="https")` | `\|\|`（官方文档）：`service="ssh" \|\| service="http"` |
| 排除 | `NOT`（见下节）：`title:"登录" AND NOT title:"管理系统"` | 见 FOFA 官方文档 | `!=`（官方文档）：`country="CN" && subdivisions!="Beijing"` |
| 分组 | `( )`（官方前端）：`port:80 AND (app:"nginx" OR app:"apache")` | `( )`（平台代码） | `( )`（官方文档）：`(country="CN" && port!=80) \|\| (country="US" && title!="404 Not Found")` |
| 字符串值 | 双引号 `"…"` | 双引号 `"…"` | 双引号 `"…"` |
| 数字值 | `port:443`（不加引号） | `port="443"`（加引号） | `port=443`（不加引号） |

细节：

- **Quake**：关键字用**大写**，两边留空格（`a AND b`、`a OR b`）。官方前端拼出的就是这种写法；它对用户输入里的小写 `and` 会自动改成大写，所以别写小写。排除条件用 `NOT`，见下节。
- **ZoomEye**：`=` 是包含/分词模糊匹配（通常不区分大小写），`==` 是精确且区分大小写，两者不要混用；`*` 只能放在引号里的字符串中当通配符（`title="google*"`）。字面值里的引号和括号需要转义，官方没写具体转义符，平台里一般用反斜杠 `\"`。官方还提醒：过于具体的精确查询可能错误地查不到结果，没结果时先放宽条件。
- 平台翻译器里 ZoomEye 用到的字段名（`ip` `port` `domain` `hostname` `title` `http.body` `http.header` `http.header.server` `http.header.status_code` `app` `ssl` `iconhash` `org` `asn` `country` `city` `service`）都已逐个对照官方字段表，全部存在。

查询出错时 `provider_summary[].error` 或 `warnings` 会写明原因，不要原样重试。要写含 OR 的查询时，仍然建议先用 `engines` 指定单个引擎、小范围试一次再放大。

## Quake 的排除查询（NOT）

`NOT` 大写，写在要排除的条件前面，用 `AND` 和其他条件连起来；需要时可以把它括起来。

| 要找什么 | Quake 写法 |
| --- | --- |
| 网页标题包含“登录”但不包含“管理系统” | `title:"登录" AND (NOT title:"管理系统")` |
| 证书含“奇虎”、域名不以 `360.cn` 结尾的域名资产 | `cert:"奇虎" AND NOT domain:*.360.cn AND is_domain:true` |

- 冒号用半角 `:`。
- 通配写法 `domain:*.360.cn` 按例子不加引号；`is_domain:true` 只要域名资产。
- 配合 `filters` 使用时，`query` 只写排除部分，并指定 `engines: ["quake"]`：`filters: {"title": "登录"}` 加 `query: NOT title:"管理系统"`，平台拼成 `title:"登录" AND (NOT title:"管理系统")`。
- `NOT` 是 Quake 的写法，不要照搬给另外两家（ZoomEye 用 `!=`）。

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
