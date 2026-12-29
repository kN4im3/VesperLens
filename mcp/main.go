// Command vesperlens-mcp exposes a VesperLens platform to local AI agents over the Model Context
// Protocol (stdio transport). It is a thin, read-mostly client of the platform's REST API and holds no
// state or secrets of its own beyond the personal API token it is started with.
package main

import (
	"context"
	"fmt"
	"log"
	"os"
	"os/signal"
	"strings"
	"syscall"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

// version is overridden at build time: go build -ldflags "-X main.version=1.2.3".
var version = "dev"

func envBool(name string) bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv(name))) {
	case "1", "true", "yes", "on":
		return true
	}
	return false
}

func run() error {
	// stdout carries the protocol; anything else must go to stderr.
	log.SetOutput(os.Stderr)
	log.SetFlags(0)
	log.SetPrefix("vesperlens-mcp: ")

	for _, a := range os.Args[1:] {
		if a == "--version" || a == "-version" || a == "version" {
			fmt.Println(version)
			return nil
		}
		if a == "--check" || a == "-check" || a == "check" {
			os.Exit(RunCheck(context.Background(), os.Stdout, CheckConfig{
				URL:               os.Getenv("VESPERLENS_URL"),
				Token:             os.Getenv("VESPERLENS_TOKEN"),
				AllowInsecureHTTP: envBool("VESPERLENS_ALLOW_INSECURE_HTTP"),
				AllowLive:         envBool("VESPERLENS_ALLOW_LIVE"),
				Version:           version,
			}))
		}
		if a == "--help" || a == "-h" {
			fmt.Fprint(os.Stderr, "vesperlens-mcp — VesperLens 的 MCP 服务（stdio）\n\n"+
				"用法：\n"+
				"  vesperlens-mcp           作为 MCP 服务运行（由客户端启动，通过 stdin/stdout 通信）\n"+
				"  vesperlens-mcp --check   自检：验证地址、令牌、连通性与权限边界，不消耗积分\n"+
				"  vesperlens-mcp --version 显示版本\n\n"+
				"环境变量：\n"+
				"  VESPERLENS_URL                 平台地址，如 https://vesperlens.example.com（必填）\n"+
				"  VESPERLENS_TOKEN               个人 API Token（以 vl_ 开头，必填）\n"+
				"  VESPERLENS_ALLOW_LIVE          true 时允许 Agent 请求实时查询（消耗积分；Token 也需开启 allow_live，默认关闭）\n"+
				"  VESPERLENS_ALLOW_INSECURE_HTTP true 时允许通过明文 http 连接非本机地址（不推荐）\n")
			return nil
		}
	}

	base, err := ValidateBaseURL(os.Getenv("VESPERLENS_URL"), envBool("VESPERLENS_ALLOW_INSECURE_HTTP"))
	if err != nil {
		return err
	}
	token, err := ValidateToken(os.Getenv("VESPERLENS_TOKEN"))
	if err != nil {
		return err
	}

	client := NewClient(base, token, "vesperlens-mcp/"+version, 0)
	server := NewServer(client, Config{AllowLive: envBool("VESPERLENS_ALLOW_LIVE")}, version)

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	return server.Run(ctx, &mcp.StdioTransport{})
}

func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, "vesperlens-mcp:", err)
		os.Exit(1)
	}
}
