package provider

import (
	"errors"
	"net/url"
	"regexp"
	"strings"
)

// FOFA takes its API key and account email in the query string, and Go's transport errors quote the
// request URL. These errors are stored and shown to users, so the URL is removed from them.
var (
	urlInText        = regexp.MustCompile(`(?i)\b(?:https?|socks5h?)://[^\s"]+`)
	credentialInText = regexp.MustCompile(`(?i)\b(key|email)=[^&\s"]+`)
)

type redactedError struct {
	msg   string
	cause error
}

func (e *redactedError) Error() string { return e.msg }
func (e *redactedError) Unwrap() error { return e.cause }

// redactRequestError drops the request URL from an error returned by http.Client.Do, keeping the
// underlying cause for errors.Is and errors.As.
func redactRequestError(err error) error {
	var urlErr *url.Error
	if errors.As(err, &urlErr) {
		err = urlErr.Err
	}
	msg := urlInText.ReplaceAllString(err.Error(), "[URL]")
	return &redactedError{msg: credentialInText.ReplaceAllString(msg, "$1=****"), cause: err}
}

// redactSecret removes a key that an upstream repeated back in its response.
func redactSecret(text, secret string) string {
	if secret == "" {
		return text
	}
	text = strings.ReplaceAll(text, secret, "****")
	return strings.ReplaceAll(text, url.QueryEscape(secret), "****")
}
