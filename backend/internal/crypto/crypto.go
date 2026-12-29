package crypto

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"io"

	"golang.org/x/crypto/bcrypt"
)

func HashPassword(password string) (string, error) {
	b, err := bcrypt.GenerateFromPassword([]byte(password), bcrypt.DefaultCost)
	if err != nil {
		return "", err
	}
	return string(b), nil
}

func CheckPassword(hash, password string) bool {
	return bcrypt.CompareHashAndPassword([]byte(hash), []byte(password)) == nil
}

func Encrypt(key []byte, plaintext string) (string, error) {
	return EncryptWithAAD(key, plaintext, nil)
}

func EncryptWithAAD(key []byte, plaintext string, aad []byte) (string, error) {
	if plaintext == "" {
		return "", nil
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return "", err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", err
	}
	nonce := make([]byte, gcm.NonceSize())
	if _, err := io.ReadFull(rand.Reader, nonce); err != nil {
		return "", err
	}
	ciphertext := gcm.Seal(nonce, nonce, []byte(plaintext), aad)
	return base64.StdEncoding.EncodeToString(ciphertext), nil
}

func Decrypt(key []byte, encoded string) (string, error) {
	return DecryptWithAAD(key, encoded, nil)
}

func DecryptWithAAD(key []byte, encoded string, aad []byte) (string, error) {
	if encoded == "" {
		return "", nil
	}
	raw, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil {
		return "", err
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return "", err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", err
	}
	nonceSize := gcm.NonceSize()
	if len(raw) < nonceSize {
		return "", errors.New("ciphertext too short")
	}
	nonce, ciphertext := raw[:nonceSize], raw[nonceSize:]
	plain, err := gcm.Open(nil, nonce, ciphertext, aad)
	if err != nil {
		return "", err
	}
	return string(plain), nil
}

func MaskSecret(secret string) string {
	n := len(secret)
	if n == 0 {
		return ""
	}
	if n <= 8 {
		return "****"
	}
	return secret[:4] + "****" + secret[n-4:]
}

// knownDefaultPasswords are the publicly documented initial passwords (current and legacy brand).
var knownDefaultPasswords = []string{"VesperLens@2026", "CyberLens@2026"}

// IsKnownDefaultPassword reports whether pw is one of the publicly documented default passwords.
func IsKnownDefaultPassword(pw string) bool {
	for _, d := range knownDefaultPasswords {
		if pw == d {
			return true
		}
	}
	return false
}
