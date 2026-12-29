# MCP 工具参考

所有工具都带 `untrusted_data: true` 与说明；返回体是 `{"notice","untrusted_data","hints?","truncated?","omitted_items?","data"}`，真正的内容在 `data` 里。`raw_data` 已被去掉，单个字符串最长 300 字（超出以 `…[已截断]` 结尾），单次返回最大约 60 KB。

分页参数统一：`page` 从 1 开始（最大 1000），`page_size` 默认 20、**最大 50**。超出范围会被自动收敛，不会报错。

## search_assets：检索资产

默认只查本地缓存（0 积分，不访问目标）。

| 参数 | 类型 | 说明 |
| --- | --- | --- |
| `query` | string | 原始测绘语法。**会原样发给所有被查询的引擎**，见 [query-syntax.md](query-syntax.md) |
| `filters` | object | 结构化条件，平台自动翻译成各引擎语法：`ip` `domain` `port` `title` `service` `component` `country` `city` `asn` `org`（都是字符串，可只填部分）。与 `query` 至少填一个；两者同时给时，`query` 会作为附加条件 AND 进去 |
| `engines` | string[] | `quake` / `zoomeye` / `fofa`，大小写不敏感。不填 = 平台已启用的全部引擎（聚合）。填一个 = 单引擎 |
| `page` `page_size` | int | 见上 |
| `live` | bool | 仅当服务端设置了 `VESPERLENS_ALLOW_LIVE=true` 时才有效，会消耗积分；默认别用 |

`data` 里的关键字段：

| 字段 | 含义 |
| --- | --- |
| `assets[]` | 资产列表，字段见下表 |
| `total` | 命中总数。单引擎时是该引擎的命中数；聚合时是各引擎命中数之和或去重后的条数。只用来判断规模，不是精确的资产数 |
| `max_provider_total` | 单个引擎里最大的命中数 |
| `browsable_limit` | 聚合模式下最多能翻到的条数窗口；超过它的深页拿不到 |
| `from_cache` `cached_at` `cached_count` | 是否来自缓存、缓存时间、缓存命中条数 |
| `facets` | `countries` `ports` `services` `products` 的分布（`{key,count}`），先看它判断规模 |
| `provider_summary[]` | 每个引擎一项：`provider` `total` `duration_ms` `error`（该引擎失败的原因）`from_cache` `cached_at` `cached_count`，以及 **`query_used`：该引擎实际执行的查询语句**，用它核对翻译/写法是否符合预期 |
| `warnings[]` | 引擎报错（如语法错误）、查询为空、翻页到达上限，以及缓存未命中时的“仅缓存模式：本地缓存中没有该查询的结果”，**要读**，别只看 `assets` |

单条 `assets[]`：`ip` `port` `transport` `domain` `host` `url` `service` `protocol` `title` `status_code` `product` `version` `os` `components[]` `banner` `headers` `ssl` `icp` `country` `province` `city` `isp` `asn` `org` `updated_at` `sources[]`（来自哪些引擎，用来去重和判断可信度）。`title`/`banner`/`headers`/`ssl` 都是目标自己提供的**不可信文本**。

## translate_query：翻译查询语法

参数：`filters`（同上，至少一项）。返回 `{"quake":"…","fofa":"…","zoomeye":"…"}`。只做翻译，不查询、不花积分。

## list_enterprises：企业列表

参数：`q`（名称/统一社会信用代码/法人/地区/标签模糊匹配）、`page`、`page_size`。返回 `{items[], total, page, page_size}`；每个企业含 `id` `name` `credit_code` `legal_person` `reg_capital` `status` `industry` `region` `website` `tags` `notes` `source`，以及计数 `parent_count` `subsidiary_count` `icp_count` `asset_count`。

## get_enterprise：企业详情

参数：`id`（来自 list_enterprises，正整数）。返回 `{enterprise, relations[], icp_records[], asset_count}`：企业本身、与上下级企业的关系（持股比例等）、关联的 ICP 备案记录、已归属资产数。

## get_enterprise_graph：股权/投资关系图

| 参数 | 说明 |
| --- | --- |
| `id` | 根企业 id |
| `depth` | 层级，默认 3，范围 1–5 |
| `min_ratio` | 最小持股比例，**百分数**（50 表示 ≥50%），默认 0，范围 0–100 |
| `direction` | `down` = 子公司/对外投资；`up` = 股东；`both`（默认） |

返回 `{root_id, nodes[], edges[]}`：节点有 `id` `name` `credit_code` `legal_person` `status` `region` 和 `depth`（根为 0，**向下为正、向上为负**）以及各计数；边有 `parent_id` `child_id` `relation_type`（`investment`/`branch`/`affiliate`）`holding_ratio`（百分数）`invest_amount`。图太大被截断时，只保留离根最近的节点和两端都保留的边，并在 `omitted_items` 里说明；要更完整请减小 `depth` 或提高 `min_ratio`。

## list_enterprise_assets：企业名下资产

参数：`id`、`q`（在该企业资产内过滤）、`page`、`page_size`。条目含 `ip` `port` `domain` `url` `title` `service` `product` `icp` `org` `country` `city` `sources` 以及 `matched_via`（这条资产是通过什么线索归到该企业的）。

## query_icp：ICP 备案

参数：`q`（备案主体、备案号、域名模糊匹配）、`enterprise_id`（只看某企业）、`source`（数据来源，如 `manual` `import` `icp_api` `cyberspace`）、`page`、`page_size`。条目含 `company_name` `domain` `main_license`（主体备案号）`service_license`（网站备案号）`site_name` `company_type` `audit_time` `source` `enterprise_id`。

## get_account_status：账号与额度

参数：`days`（积分统计天数，默认 14，最大 90）。返回 `{me, credits, providers}`：账号角色、今日/本月/累计积分与缓存节省、按引擎/来源的分布，以及已配置的引擎。**不会**去问上游引擎的剩余额度（那需要实时权限）。

## create_export_task / list_export_tasks：异步导出

`create_export_task` 参数：`engines`（必填，至少一个）、`query` 或 `filters`（至少一个）、`format`（`xlsx` `csv` `json` `ip_port` `urls`，默认 `csv`）、`target_count`（每个引擎的条数上限，默认 200，最大 2000）。永远 `cache_only`。**会留下任务记录，创建前先问用户。** 返回任务（`id` `status` `provider` `query` `format` `target_count` `estimated_cost` …），状态 `pending → running → completed/failed`。`list_export_tasks` 返回最近的任务。MCP 不能下载文件，见 [rest-api.md](rest-api.md) 或让用户在网页端下载。
