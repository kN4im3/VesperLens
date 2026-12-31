package service

import (
	"context"
	"crypto/tls"
	"errors"
	"net"
	"net/url"
	"syscall"

	"vesperlens/internal/model"
)

// deliveryError turns a failed webhook request into a message that is safe to store and to show to
// any user. Go's transport errors quote the request URL (and sometimes a redirect target), and a
// response body may repeat the request path, so the message is chosen from a fixed set instead of
// being filtered out of the original text.
func deliveryError(err error) error {
	var (
		netErr  net.Error
		dnsErr  *net.DNSError
		certErr *tls.CertificateVerificationError
		blocked *blockedDestinationError
	)
	reason := "网络请求失败"
	switch {
	case errors.As(err, &blocked):
		reason = blocked.Error()
	case errors.Is(err, context.Canceled):
		reason = "请求已取消"
	case errors.Is(err, context.DeadlineExceeded), errors.As(err, &netErr) && netErr.Timeout():
		reason = "请求超时"
	case errors.As(err, &dnsErr):
		reason = "无法解析目标主机"
	case errors.Is(err, syscall.ECONNREFUSED):
		reason = "连接被拒绝"
	case errors.As(err, &certErr):
		reason = "TLS 证书校验失败"
	default:
		var urlErr *url.Error
		if errors.As(err, &urlErr) && urlErr.Op == "parse" {
			reason = "无效的 URL 格式"
		}
	}
	return errors.New(model.DeliveryErrorPrefix + reason)
}
