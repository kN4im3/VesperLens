package service

import "testing"

func TestComputeFaviconHashes(t *testing.T) {
	// Known vector: empty/simple bytes should deterministically produce non-empty MD5 & valid queries
	res := ComputeFaviconHashes([]byte("vesperlens-favicon-test"), "https://example.com/favicon.ico")
	if res.MD5 == "" || len(res.MD5) != 32 {
		t.Fatalf("invalid md5: %s", res.MD5)
	}
	if res.FOFAQuery == "" || res.QuakeQuery == "" || res.ZoomEyeQuery == "" {
		t.Fatalf("expected non-empty queries: %+v", res)
	}
}
