package config

import (
	"bufio"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

type Config struct {
	ServerAddr       string
	DataDir          string
	DBDSN            string // Optional full PostgreSQL DSN / URL; overrides individual DB_* fields
	DBHost           string
	DBPort           string
	DBUser           string
	DBPassword       string
	DBName           string
	DBSSLMode        string
	DBTimeZone       string
	JWTSecret        string
	JWTExpireHours   int
	EncryptionKey    []byte // 32 bytes for AES-256-GCM
	CORSAllowOrigins []string
	TrustedProxies   []string
	DefaultAdminUser string
	DefaultAdminPass string
	GinMode          string
}

func (c *Config) PostgresDSN() string {
	if strings.TrimSpace(c.DBDSN) != "" {
		return strings.TrimSpace(c.DBDSN)
	}
	return fmt.Sprintf(
		"host=%s user=%s password=%s dbname=%s port=%s sslmode=%s TimeZone=%s",
		c.DBHost, c.DBUser, c.DBPassword, c.DBName, c.DBPort, c.DBSSLMode, c.DBTimeZone,
	)
}

func Load() *Config {
	loadDotEnv(".env")

	dataDir := getEnv("CYBERLENS_DATA_DIR", "./data")
	_ = os.MkdirAll(dataDir, 0o750)

	jwtSecret := getEnv("CYBERLENS_JWT_SECRET", loadOrCreateSecret(filepath.Join(dataDir, ".jwt_secret")))
	encRaw := getEnv("CYBERLENS_ENC_KEY", loadOrCreateSecret(filepath.Join(dataDir, ".enc_key")))
	encKey := sha256.Sum256([]byte(encRaw))

	expireHours, err := strconv.Atoi(getEnv("CYBERLENS_JWT_EXPIRE_HOURS", "24"))
	if err != nil || expireHours <= 0 {
		expireHours = 24
	}

	originsRaw := getEnv("CYBERLENS_CORS_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173,http://localhost:8088")
	var origins []string
	for _, o := range strings.Split(originsRaw, ",") {
		o = strings.TrimSpace(o)
		if o != "" {
			origins = append(origins, o)
		}
	}

	var trustedProxies []string
	if tpRaw := getEnv("CYBERLENS_TRUSTED_PROXIES", ""); tpRaw != "" {
		for _, p := range strings.Split(tpRaw, ",") {
			p = strings.TrimSpace(p)
			if p != "" {
				trustedProxies = append(trustedProxies, p)
			}
		}
	}

	return &Config{
		ServerAddr:       getEnv("CYBERLENS_ADDR", ":8088"),
		DataDir:          dataDir,
		DBDSN:            getEnv("CYBERLENS_DB_DSN", ""),
		DBHost:           getEnv("CYBERLENS_DB_HOST", "127.0.0.1"),
		DBPort:           getEnv("CYBERLENS_DB_PORT", "5432"),
		DBUser:           getEnv("CYBERLENS_DB_USER", "cyberlens"),
		DBPassword:       getEnv("CYBERLENS_DB_PASSWORD", "CyberLens@2026"),
		DBName:           getEnv("CYBERLENS_DB_NAME", "cyberlens"),
		DBSSLMode:        getEnv("CYBERLENS_DB_SSLMODE", "disable"),
		DBTimeZone:       getEnv("CYBERLENS_DB_TIMEZONE", "Asia/Shanghai"),
		JWTSecret:        jwtSecret,
		JWTExpireHours:   expireHours,
		EncryptionKey:    encKey[:],
		CORSAllowOrigins: origins,
		TrustedProxies:   trustedProxies,
		DefaultAdminUser: getEnv("CYBERLENS_ADMIN_USER", "admin"),
		DefaultAdminPass: getEnv("CYBERLENS_ADMIN_PASS", "CyberLens@2026"),
		GinMode:          getEnv("GIN_MODE", "debug"),
	}
}

func loadDotEnv(path string) {
	f, err := os.Open(path)
	if err != nil {
		return
	}
	defer f.Close()
	sc := bufio.NewScanner(f)
	for sc.Scan() {
		line := strings.TrimSpace(sc.Text())
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		k, v, ok := strings.Cut(line, "=")
		if !ok {
			continue
		}
		k = strings.TrimSpace(k)
		v = strings.Trim(strings.TrimSpace(v), `"'`)
		if k != "" && os.Getenv(k) == "" {
			_ = os.Setenv(k, v)
		}
	}
}

func getEnv(key, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return fallback
}

func loadOrCreateSecret(path string) string {
	if b, err := os.ReadFile(path); err == nil {
		if s := strings.TrimSpace(string(b)); len(s) >= 32 {
			return s
		}
	}
	buf := make([]byte, 32)
	_, _ = rand.Read(buf)
	secret := hex.EncodeToString(buf)
	_ = os.WriteFile(path, []byte(secret), 0o600)
	return secret
}
