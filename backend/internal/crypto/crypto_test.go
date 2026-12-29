package crypto

import (
	"bytes"
	"testing"
)

func TestEncryptDecryptRoundTrip(t *testing.T) {
	key := bytes.Repeat([]byte("k"), 32)
	plain := "quake-secret-api-key-中文测试-12345"

	enc1, err := Encrypt(key, plain)
	if err != nil {
		t.Fatalf("Encrypt failed: %v", err)
	}
	enc2, err := Encrypt(key, plain)
	if err != nil {
		t.Fatalf("Encrypt second call failed: %v", err)
	}
	if enc1 == enc2 {
		t.Fatal("expected unique ciphertexts due to random GCM nonce")
	}

	dec, err := Decrypt(key, enc1)
	if err != nil {
		t.Fatalf("Decrypt failed: %v", err)
	}
	if dec != plain {
		t.Fatalf("round trip mismatch: got %q want %q", dec, plain)
	}
}

func TestEncryptDecryptEdgeCases(t *testing.T) {
	key := bytes.Repeat([]byte("a"), 32)

	if enc, err := Encrypt(key, ""); err != nil || enc != "" {
		t.Fatalf("expected empty encrypt result, got (%q, %v)", enc, err)
	}
	if dec, err := Decrypt(key, ""); err != nil || dec != "" {
		t.Fatalf("expected empty decrypt result, got (%q, %v)", dec, err)
	}
	if _, err := Encrypt([]byte("short"), "secret"); err == nil {
		t.Fatal("expected error for invalid AES key length")
	}

	enc, err := Encrypt(key, "top-secret")
	if err != nil {
		t.Fatalf("Encrypt failed: %v", err)
	}
	tampered := enc[:len(enc)-2] + "AA"
	if _, err := Decrypt(key, tampered); err == nil {
		t.Fatal("expected decryption failure on tampered ciphertext")
	}
	if _, err := Decrypt(key, "not-base64!!!"); err == nil {
		t.Fatal("expected decryption failure on invalid base64")
	}
}

func TestHashAndCheckPassword(t *testing.T) {
	hash, err := HashPassword("StrongP@ss!2026")
	if err != nil {
		t.Fatalf("HashPassword failed: %v", err)
	}
	if !CheckPassword(hash, "StrongP@ss!2026") {
		t.Fatal("expected CheckPassword to succeed for matching password")
	}
	if CheckPassword(hash, "wrong-password") {
		t.Fatal("expected CheckPassword to fail for non-matching password")
	}
}

func TestMaskSecret(t *testing.T) {
	if got := MaskSecret(""); got != "" {
		t.Fatalf("got %q want empty", got)
	}
	if got := MaskSecret("12345678"); got != "****" {
		t.Fatalf("got %q want ****", got)
	}
	if got := MaskSecret("abcd1234wxyz"); got != "abcd****wxyz" {
		t.Fatalf("got %q want abcd****wxyz", got)
	}
}

func TestEncryptDecryptWithAAD(t *testing.T) {
	key := bytes.Repeat([]byte("z"), 32)
	aadQuake := []byte("vesperlens/provider/quake")
	aadFofa := []byte("vesperlens/provider/fofa")

	enc, err := EncryptWithAAD(key, "quake-key-123", aadQuake)
	if err != nil {
		t.Fatalf("EncryptWithAAD failed: %v", err)
	}

	plain, err := DecryptWithAAD(key, enc, aadQuake)
	if err != nil || plain != "quake-key-123" {
		t.Fatalf("DecryptWithAAD matching AAD got (%q, %v)", plain, err)
	}

	if _, err := DecryptWithAAD(key, enc, aadFofa); err == nil {
		t.Fatal("expected decryption failure when AAD does not match")
	}
	if _, err := Decrypt(key, enc); err == nil {
		t.Fatal("expected decryption failure when AAD is omitted")
	}
}

func TestIsKnownDefaultPassword(t *testing.T) {
	for _, pw := range []string{"VesperLens@2026", "CyberLens@2026"} {
		if !IsKnownDefaultPassword(pw) {
			t.Errorf("%q must be recognised as a public default", pw)
		}
	}
	for _, pw := range []string{"", "vesperlens@2026", "VesperLens@2027", "Totally-Unique-Pass-7"} {
		if IsKnownDefaultPassword(pw) {
			t.Errorf("%q must not be treated as a default", pw)
		}
	}
}
