package service

import (
	"bytes"
	"context"
	"crypto/md5"
	"encoding/base64"
	"encoding/binary"
	"encoding/hex"
	"fmt"
	"io"
	"math/bits"
	"net/http"
	"strings"
	"time"
)

type FaviconHashResult struct {
	SourceURL    string `json:"source_url,omitempty"`
	SizeBytes    int    `json:"size_bytes"`
	MMH3         int32  `json:"mmh3"`
	MD5          string `json:"md5"`
	FOFAQuery    string `json:"fofa_query"`
	QuakeQuery   string `json:"quake_query"`
	ZoomEyeQuery string `json:"zoomeye_query"`
	ShodanQuery  string `json:"shodan_query"`
}

func ComputeFaviconHashes(raw []byte, sourceURL string) FaviconHashResult {
	md5Sum := md5.Sum(raw)
	md5Hex := hex.EncodeToString(md5Sum[:])

	// Standard FOFA / Shodan favicon hash: MurmurHash3_x86_32 of RFC2045 Base64 (76-char lines with trailing \n)
	b64WithNewlines := encodeBase64Lines76(raw)
	mmh3Val := murmurHash3_32(b64WithNewlines, 0)

	return FaviconHashResult{
		SourceURL:    sourceURL,
		SizeBytes:    len(raw),
		MMH3:         mmh3Val,
		MD5:          md5Hex,
		FOFAQuery:    fmt.Sprintf(`icon_hash="%d"`, mmh3Val),
		QuakeQuery:   fmt.Sprintf(`favicon:"%s"`, md5Hex),
		ZoomEyeQuery: fmt.Sprintf(`iconhash="%d"`, mmh3Val),
		ShodanQuery:  fmt.Sprintf(`http.favicon.hash:%d`, mmh3Val),
	}
}

func (s *ProviderService) FetchFaviconAndHash(ctx context.Context, targetURL string) (*FaviconHashResult, error) {
	targetURL = strings.TrimSpace(targetURL)
	if targetURL == "" {
		return nil, fmt.Errorf("请输入目标网站 URL 或图标地址")
	}
	if !strings.HasPrefix(targetURL, "http://") && !strings.HasPrefix(targetURL, "https://") {
		targetURL = "https://" + targetURL
	}
	u, err := ValidateExternalURL(targetURL, false)
	if err != nil {
		return nil, fmt.Errorf("无效或不安全的 URL 地址: %w", err)
	}
	if u.Path == "" || u.Path == "/" {
		u.Path = "/favicon.ico"
	}

	candidate := u.String()
	if _, err := ValidateExternalURL(candidate, false); err != nil {
		return nil, fmt.Errorf("无效或不安全的 URL 地址: %w", err)
	}

	proxyURL := s.GetSetting("proxy_url", "")
	client, err := NewSafeHTTPClient(15*time.Second, true, false, proxyURL)
	if err != nil {
		return nil, err
	}
	defer client.CloseIdleConnections()

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, candidate, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "Mozilla/5.0 (compatible; VesperLens/1.0)")

	resp, err := client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("获取图标失败: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode >= 400 {
		return nil, fmt.Errorf("目标返回 HTTP %d，请确认图标路径是否正确", resp.StatusCode)
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, 2<<20))
	if err != nil {
		return nil, fmt.Errorf("读取图标内容失败: %w", err)
	}
	if len(data) == 0 {
		return nil, fmt.Errorf("获取到的图标内容为空")
	}

	res := ComputeFaviconHashes(data, u.String())
	return &res, nil
}

// encodeBase64Lines76 matches Python's codecs.encode(data, "base64") which inserts \n every 76 chars.
func encodeBase64Lines76(data []byte) []byte {
	encoded := base64.StdEncoding.EncodeToString(data)
	var buf bytes.Buffer
	for i := 0; i < len(encoded); i += 76 {
		end := i + 76
		if end > len(encoded) {
			end = len(encoded)
		}
		buf.WriteString(encoded[i:end])
		buf.WriteByte('\n')
	}
	return buf.Bytes()
}

// murmurHash3_32 implements signed 32-bit MurmurHash3_x86_32 matching Python mmh3.hash().
func murmurHash3_32(data []byte, seed uint32) int32 {
	const (
		c1 uint32 = 0xcc9e2d51
		c2 uint32 = 0x1b873593
	)
	h1 := seed
	nblocks := len(data) / 4

	for i := 0; i < nblocks; i++ {
		k1 := binary.LittleEndian.Uint32(data[i*4 : i*4+4])
		k1 *= c1
		k1 = bits.RotateLeft32(k1, 15)
		k1 *= c2

		h1 ^= k1
		h1 = bits.RotateLeft32(h1, 13)
		h1 = h1*5 + 0xe6546b64
	}

	tail := data[nblocks*4:]
	var k1 uint32
	switch len(tail) {
	case 3:
		k1 ^= uint32(tail[2]) << 16
		fallthrough
	case 2:
		k1 ^= uint32(tail[1]) << 8
		fallthrough
	case 1:
		k1 ^= uint32(tail[0])
		k1 *= c1
		k1 = bits.RotateLeft32(k1, 15)
		k1 *= c2
		h1 ^= k1
	}

	h1 ^= uint32(len(data))
	h1 ^= h1 >> 16
	h1 *= 0x85ebca6b
	h1 ^= h1 >> 13
	h1 *= 0xc2b2ae35
	h1 ^= h1 >> 16

	return int32(h1)
}
