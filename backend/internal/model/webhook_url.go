package model

import (
	"encoding/json"
	"net/url"
	"strings"
)

// WebhookURL is a notification webhook address. It is a credential: anyone holding it can post to
// the chat group behind it. The database and the sender use the real value (string(u)); every JSON
// encoding, and therefore every API response, gets the masked form.
type WebhookURL string

const webhookMask = "****"

// DeliveryErrorPrefix starts every webhook delivery error that is safe to show. Stored errors
// without it predate the sanitising and are cleared by the database migration.
const DeliveryErrorPrefix = "投递失败: "

// Hosts of the supported chat bots, where the token is in the path or query and the host is public.
// Any other host is hidden too, because some services put the token in a subdomain.
var publicWebhookHosts = map[string]bool{
	"open.feishu.cn":      true,
	"open.larksuite.com":  true,
	"oapi.dingtalk.com":   true,
	"qyapi.weixin.qq.com": true,
}

// Masked returns a display form that carries no part of the credential.
func (w WebhookURL) Masked() string {
	if w == "" {
		return ""
	}
	u, err := url.Parse(strings.TrimSpace(string(w)))
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") {
		return webhookMask
	}
	if host := strings.ToLower(u.Hostname()); publicWebhookHosts[host] {
		return u.Scheme + "://" + host + "/" + webhookMask
	}
	return u.Scheme + "://" + webhookMask
}

// MarshalJSON implements json.Marshaler.
func (w WebhookURL) MarshalJSON() ([]byte, error) {
	return json.Marshal(w.Masked())
}

// IsMaskedWebhookURL reports whether s looks like a masked value echoed back by a client, which
// must never be saved over the real address.
func IsMaskedWebhookURL(s string) bool {
	return strings.Contains(s, webhookMask)
}
