package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/url"
	"strings"
	"time"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

// CheckConfig is what `vesperlens-mcp --check` verifies; it mirrors the environment the server would run with.
type CheckConfig struct {
	URL               string
	Token             string
	AllowInsecureHTTP bool
	AllowLive         bool
	Version           string
}

type checker struct {
	out         io.Writer
	fails, warn int
}

func (c *checker) ok(format string, a ...any)   { fmt.Fprintf(c.out, "  ✓ "+format+"\n", a...) }
func (c *checker) info(format string, a ...any) { fmt.Fprintf(c.out, "    "+format+"\n", a...) }
func (c *checker) warning(format string, a ...any) {
	c.warn++
	fmt.Fprintf(c.out, "  ! "+format+"\n", a...)
}
func (c *checker) fail(format string, a ...any) {
	c.fails++
	fmt.Fprintf(c.out, "  ✗ "+format+"\n", a...)
}
func (c *checker) section(title string) { fmt.Fprintf(c.out, "\n%s\n", title) }

func str(m map[string]any, k string) string {
	if v, ok := m[k]; ok && v != nil {
		return fmt.Sprint(v)
	}
	return ""
}

func asMap(v any) map[string]any { m, _ := v.(map[string]any); return m }

// RunCheck verifies configuration, connectivity, authentication and the token's boundaries, printing a
// human-readable report to out. It performs only read-only requests and a cache-only search (0 credits),
// never contacts an upstream engine, and never prints the token. It returns the process exit code.
func RunCheck(ctx context.Context, out io.Writer, cfg CheckConfig) int {
	c := &checker{out: out}
	fmt.Fprintf(out, "vesperlens-mcp %s 自检\n", cfg.Version)

	// 1. Configuration -------------------------------------------------------------------------
	c.section("1. 配置")
	base, err := ValidateBaseURL(cfg.URL, cfg.AllowInsecureHTTP)
	if err != nil {
		c.fail("%v", err)
		return c.finish()
	}
	c.ok("平台地址：%s", base)
	if u, _ := url.Parse(base); u != nil && u.Scheme == "http" && !isLoopbackHost(u.Hostname()) {
		c.warning("正在使用明文 http：令牌会以明文传输，仅限可信内网")
	}
	token, err := ValidateToken(cfg.Token)
	if err != nil {
		c.fail("%v", err)
		return c.finish()
	}
	c.ok("令牌格式正确（vl_ 开头，共 %d 个字符，内容不会被显示）", len(token))
	if cfg.AllowLive {
		c.warning("本地已设置 VESPERLENS_ALLOW_LIVE=true：Agent 在单次调用里传 live 时可能消耗引擎积分（令牌本身也需要开启「允许实时查询」才会生效）")
	} else {
		c.ok("实时查询：已关闭（默认），Agent 只能查本地缓存，不消耗积分")
	}

	client := NewClient(base, token, "vesperlens-mcp/"+cfg.Version+" (check)", 30*time.Second)

	// 2. Connectivity & authentication ------------------------------------------------------------
	c.section("2. 连接与认证")
	me, err := client.Get(ctx, "/auth/me", nil)
	if err != nil {
		c.fail("%v", err)
		var ae *APIError
		if errors.As(err, &ae) && ae.Status == 401 {
			c.info("提示：令牌只在创建时显示一次，丢失后请重新创建。")
		}
		return c.finish()
	}
	u := asMap(me)
	name := str(u, "display_name")
	if name == "" {
		name = str(u, "username")
	}
	c.ok("已连接并通过认证：%s（用户名 %s，角色 %s）", name, str(u, "username"), str(u, "role"))
	if str(u, "active") == "false" {
		c.fail("该账号已被禁用")
	}
	if lim := str(u, "daily_query_limit"); lim != "" && lim != "0" {
		c.info("该账号每日实时查询限额：%s 次（缓存命中不计入）", lim)
	}

	// 3. The token must stay inside its sandbox ----------------------------------------------------
	c.section("3. 令牌权限边界")
	_, err = client.Get(ctx, "/users", nil)
	var ae *APIError
	switch {
	case errors.As(err, &ae) && ae.Status == 403 && ae.Reason == "api_token_route_forbidden":
		c.ok("管理类接口（/users）被正确拒绝：令牌被限制在只读白名单内")
	case err == nil:
		c.fail("令牌竟然能访问管理类接口（/users）！这与预期的只读白名单不符，请不要使用该令牌并联系平台管理员")
	case errors.As(err, &ae) && ae.Status == 403:
		c.warning("管理类接口返回了 403，但不是预期的「令牌路由被禁止」（%s）：平台版本可能较旧，请确认已升级到支持 API Token 的版本", ae.Message)
	default:
		c.warning("无法确认令牌边界：%v", err)
	}

	// 4. Read-only data ------------------------------------------------------------------------
	c.section("4. 只读数据")
	var usable []string
	if data, err := client.Get(ctx, "/providers", nil); err != nil {
		c.fail("读取测绘引擎列表失败：%v", err)
	} else if list, ok := data.([]any); ok {
		var enabled, noKey []string
		for _, it := range list {
			p := asMap(it)
			if str(p, "enabled") != "true" {
				continue
			}
			label := str(p, "display_name")
			if label == "" {
				label = str(p, "name")
			}
			if str(p, "has_key") == "true" {
				enabled = append(enabled, label)
				usable = append(usable, str(p, "name"))
			} else {
				noKey = append(noKey, label)
			}
		}
		switch {
		case len(enabled) > 0:
			c.ok("可用的测绘引擎：%s", strings.Join(enabled, "、"))
		default:
			c.warning("平台没有可用的测绘引擎（需要管理员启用并配置 API Key）；资产检索将无法使用，企业/备案查询不受影响")
		}
		if len(noKey) > 0 {
			c.warning("已启用但没有 API Key：%s", strings.Join(noKey, "、"))
		}
	}
	if data, err := client.Get(ctx, "/enterprises", pageQuery()); err != nil {
		c.fail("读取企业列表失败：%v", err)
	} else {
		c.ok("企业库：共 %s 家", str(asMap(data), "total"))
	}
	if data, err := client.Get(ctx, "/icp", pageQuery()); err != nil {
		c.fail("读取 ICP 备案失败：%v", err)
	} else {
		c.ok("ICP 备案：共 %s 条", str(asMap(data), "total"))
	}
	if data, err := client.Get(ctx, "/credits/summary", url.Values{"days": {"1"}}); err != nil {
		c.fail("读取积分概况失败：%v", err)
	} else {
		d := asMap(data)
		c.ok("积分：今日消耗 %s，今日缓存节省 %s", str(d, "today_credits"), str(d, "today_saved_credits"))
	}

	// 5. Cache-only search ----------------------------------------------------------------------
	c.section("5. 缓存检索（0 积分）")
	if len(usable) == 0 {
		c.info("已跳过：没有可用的测绘引擎")
	} else {
		body := map[string]any{
			"providers":  []string{usable[0]},
			"structured": map[string]string{"port": "443"},
			"page":       1,
			"page_size":  1,
			"cache_only": true,
		}
		data, err := client.Post(ctx, "/search", body)
		if err != nil {
			c.fail("缓存检索失败：%v", err)
		} else {
			d := asMap(data)
			n := 0
			if a, ok := d["assets"].([]any); ok {
				n = len(a)
			}
			if n > 0 {
				c.ok("缓存检索正常（引擎 %s，命中缓存，总数约 %s 条）", usable[0], str(d, "total"))
			} else {
				c.ok("缓存检索接口正常，但该查询没有缓存结果（新平台或没人查过 port=443 时很正常，不代表有问题）")
			}
		}
	}

	// 6. The MCP server itself --------------------------------------------------------------------
	c.section("6. MCP 服务")
	if n, err := countTools(ctx, client, cfg); err != nil {
		c.fail("MCP 服务自检失败：%v", err)
	} else {
		c.ok("MCP 协议握手成功，已注册 %d 个工具", n)
	}

	return c.finish()
}

func pageQuery() url.Values { return url.Values{"page": {"1"}, "page_size": {"1"}} }

func countTools(ctx context.Context, client *Client, cfg CheckConfig) (int, error) {
	server := NewServer(client, Config{AllowLive: cfg.AllowLive}, cfg.Version)
	t1, t2 := mcp.NewInMemoryTransports()
	ss, err := server.Connect(ctx, t1, nil)
	if err != nil {
		return 0, err
	}
	defer ss.Close()
	cs, err := mcp.NewClient(&mcp.Implementation{Name: "check", Version: cfg.Version}, nil).Connect(ctx, t2, nil)
	if err != nil {
		return 0, err
	}
	defer cs.Close()
	n := 0
	for _, err := range cs.Tools(ctx, nil) {
		if err != nil {
			return 0, err
		}
		n++
	}
	return n, nil
}

func (c *checker) finish() int {
	fmt.Fprintln(c.out)
	switch {
	case c.fails > 0:
		fmt.Fprintf(c.out, "结果：未通过（%d 项失败，%d 项提示）。请先修复带 ✗ 的项。\n", c.fails, c.warn)
		return 1
	case c.warn > 0:
		fmt.Fprintf(c.out, "结果：通过，但有 %d 项提示（带 !），建议看一眼。\n", c.warn)
	default:
		fmt.Fprintln(c.out, "结果：全部通过。可以把它配置到 Claude Code 等客户端了。")
	}
	return 0
}
