package provider

import (
	"fmt"
	"strings"
)

func escapeQuote(s string) string {
	return strings.ReplaceAll(strings.TrimSpace(s), `"`, `\"`)
}

func TranslateToQuake(sq StructuredQuery) string {
	if !sq.HasStructuredFields() {
		return strings.TrimSpace(sq.RawQuery)
	}
	var parts []string
	if v := escapeQuote(sq.IP); v != "" {
		parts = append(parts, fmt.Sprintf(`ip:"%s"`, v))
	}
	if v := escapeQuote(sq.Domain); v != "" {
		parts = append(parts, fmt.Sprintf(`domain:"%s"`, v))
	}
	if v := strings.TrimSpace(sq.Port); v != "" {
		parts = append(parts, fmt.Sprintf(`port:%s`, v))
	}
	if v := escapeQuote(sq.Title); v != "" {
		parts = append(parts, fmt.Sprintf(`title:"%s"`, v))
	}
	if v := escapeQuote(sq.Service); v != "" {
		parts = append(parts, fmt.Sprintf(`service:"%s"`, v))
	}
	if v := escapeQuote(sq.Component); v != "" {
		parts = append(parts, fmt.Sprintf(`app:"%s"`, v))
	}
	if v := escapeQuote(sq.Country); v != "" {
		if len(v) == 2 {
			parts = append(parts, fmt.Sprintf(`country:"%s"`, strings.ToUpper(v)))
		} else {
			parts = append(parts, fmt.Sprintf(`country_cn:"%s"`, v))
		}
	}
	if v := escapeQuote(sq.City); v != "" {
		parts = append(parts, fmt.Sprintf(`city_cn:"%s"`, v))
	}
	if v := strings.TrimSpace(sq.ASN); v != "" {
		parts = append(parts, fmt.Sprintf(`asn:%s`, strings.TrimPrefix(strings.ToUpper(v), "AS")))
	}
	if v := escapeQuote(sq.Org); v != "" {
		parts = append(parts, fmt.Sprintf(`org:"%s"`, v))
	}
	if raw := strings.TrimSpace(sq.RawQuery); raw != "" {
		parts = append(parts, fmt.Sprintf("(%s)", raw))
	}
	return strings.Join(parts, " AND ")
}

func TranslateToZoomEye(sq StructuredQuery) string {
	if !sq.HasStructuredFields() {
		return strings.TrimSpace(sq.RawQuery)
	}
	var parts []string
	if v := escapeQuote(sq.IP); v != "" {
		parts = append(parts, fmt.Sprintf(`ip="%s"`, v))
	}
	if v := escapeQuote(sq.Domain); v != "" {
		parts = append(parts, fmt.Sprintf(`domain="%s"`, v))
	}
	if v := strings.TrimSpace(sq.Port); v != "" {
		parts = append(parts, fmt.Sprintf(`port=%s`, v))
	}
	if v := escapeQuote(sq.Title); v != "" {
		parts = append(parts, fmt.Sprintf(`title="%s"`, v))
	}
	if v := escapeQuote(sq.Service); v != "" {
		parts = append(parts, fmt.Sprintf(`service="%s"`, v))
	}
	if v := escapeQuote(sq.Component); v != "" {
		parts = append(parts, fmt.Sprintf(`app="%s"`, v))
	}
	if v := escapeQuote(sq.Country); v != "" {
		parts = append(parts, fmt.Sprintf(`country="%s"`, v))
	}
	if v := escapeQuote(sq.City); v != "" {
		parts = append(parts, fmt.Sprintf(`city="%s"`, v))
	}
	if v := strings.TrimSpace(sq.ASN); v != "" {
		parts = append(parts, fmt.Sprintf(`asn=%s`, strings.TrimPrefix(strings.ToUpper(v), "AS")))
	}
	if v := escapeQuote(sq.Org); v != "" {
		parts = append(parts, fmt.Sprintf(`org="%s"`, v))
	}
	if raw := strings.TrimSpace(sq.RawQuery); raw != "" {
		parts = append(parts, fmt.Sprintf("(%s)", raw))
	}
	return strings.Join(parts, " && ")
}

func TranslateToFOFA(sq StructuredQuery) string {
	if !sq.HasStructuredFields() {
		return strings.TrimSpace(sq.RawQuery)
	}
	var parts []string
	if v := escapeQuote(sq.IP); v != "" {
		parts = append(parts, fmt.Sprintf(`ip="%s"`, v))
	}
	if v := escapeQuote(sq.Domain); v != "" {
		parts = append(parts, fmt.Sprintf(`domain="%s"`, v))
	}
	if v := strings.TrimSpace(sq.Port); v != "" {
		parts = append(parts, fmt.Sprintf(`port="%s"`, v))
	}
	if v := escapeQuote(sq.Title); v != "" {
		parts = append(parts, fmt.Sprintf(`title="%s"`, v))
	}
	if v := escapeQuote(sq.Service); v != "" {
		parts = append(parts, fmt.Sprintf(`protocol="%s"`, v))
	}
	if v := escapeQuote(sq.Component); v != "" {
		parts = append(parts, fmt.Sprintf(`app="%s"`, v))
	}
	if v := escapeQuote(sq.Country); v != "" {
		parts = append(parts, fmt.Sprintf(`country="%s"`, strings.ToUpper(v)))
	}
	if v := escapeQuote(sq.City); v != "" {
		parts = append(parts, fmt.Sprintf(`city="%s"`, v))
	}
	if v := strings.TrimSpace(sq.ASN); v != "" {
		parts = append(parts, fmt.Sprintf(`asn="%s"`, strings.TrimPrefix(strings.ToUpper(v), "AS")))
	}
	if v := escapeQuote(sq.Org); v != "" {
		parts = append(parts, fmt.Sprintf(`org="%s"`, v))
	}
	if raw := strings.TrimSpace(sq.RawQuery); raw != "" {
		parts = append(parts, fmt.Sprintf("(%s)", raw))
	}
	return strings.Join(parts, " && ")
}

func DefaultPresets() []PresetQuery {
	return []PresetQuery{
		{
			Name:        "Nginx Web 资产",
			Category:    "Web 服务",
			Description: "检索中国区域开放 443 端口的 Nginx 服务",
			QuakeQuery:  `app:"Nginx" AND port:443 AND country:"CN"`,
			ZoomQuery:   `app="Nginx" && port=443 && country="CN"`,
			FOFAQuery:   `app="nginx" && port="443" && country="CN"`,
			Structured:  StructuredQuery{Component: "Nginx", Port: "443", Country: "CN"},
		},
		{
			Name:        "Spring Boot 暴露面",
			Category:    "开发框架",
			Description: "排查公网暴露的 Spring Boot 应用资产",
			QuakeQuery:  `app:"SpringBoot框架" AND service:"http"`,
			ZoomQuery:   `app="Spring Boot" && service="http"`,
			FOFAQuery:   `app="Spring-Framework" && protocol="http"`,
			Structured:  StructuredQuery{Component: "SpringBoot", Service: "http"},
		},
		{
			Name:        "开放 SSH 管理端口",
			Category:    "运维服务",
			Description: "检索暴露在 22 端口的 OpenSSH 服务",
			QuakeQuery:  `service:"ssh" AND port:22`,
			ZoomQuery:   `service="ssh" && port=22`,
			FOFAQuery:   `protocol="ssh" && port="22"`,
			Structured:  StructuredQuery{Service: "ssh", Port: "22"},
		},
		{
			Name:        "Redis 未授权风险面",
			Category:    "数据库",
			Description: "检索默认 6379 端口运行的 Redis 服务",
			QuakeQuery:  `service:"redis" AND port:6379`,
			ZoomQuery:   `service="redis" && port=6379`,
			FOFAQuery:   `protocol="redis" && port="6379"`,
			Structured:  StructuredQuery{Service: "redis", Port: "6379"},
		},
		{
			Name:        "Kubernetes API Server",
			Category:    "云原生",
			Description: "检索 6443 端口暴露的 Kubernetes API 节点",
			QuakeQuery:  `port:6443 AND app:"Kubernetes"`,
			ZoomQuery:   `port=6443 && app="Kubernetes"`,
			FOFAQuery:   `port="6443" && app="Kubernetes"`,
			Structured:  StructuredQuery{Port: "6443", Component: "Kubernetes"},
		},
		{
			Name:        "管理后台登录页",
			Category:    "敏感资产",
			Description: "检索标题包含管理系统的 Web 入口",
			QuakeQuery:  `title:"后台管理" AND service:"http"`,
			ZoomQuery:   `title="后台管理" && service="http"`,
			FOFAQuery:   `title="后台管理" && (protocol="http" || protocol="https")`,
			Structured:  StructuredQuery{Title: "后台管理", Service: "http"},
		},
	}
}
