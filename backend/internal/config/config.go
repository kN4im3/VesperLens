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

	dataDir := getEnvAny("./data", "VESPERLENS_DATA_DIR", "CYBERLENS_DATA_DIR")
	_ = os.MkdirAll(dataDir, 0o750)

	jwtSecret := getEnvAny(loadOrCreateSecret(filepath.Join(dataDir, ".jwt_secret")), "VESPERLENS_JWT_SECRET", "CYBERLENS_JWT_SECRET")
	encRaw := getEnvAny(loadOrCreateSecret(filepath.Join(dataDir, ".enc_key")), "VESPERLENS_ENC_KEY", "CYBERLENS_ENC_KEY")
	encKey := sha256.Sum256([]byte(encRaw))

	expireHours, err := strconv.Atoi(getEnvAny("24", "VESPERLENS_JWT_EXPIRE_HOURS", "CYBERLENS_JWT_EXPIRE_HOURS"))
	if err != nil || expireHours <= 0 {
		expireHours = 24
	}

	originsRaw := getEnvAny("http://localhost:5173,http://127.0.0.1:5173,http://localhost:8088", "VESPERLENS_CORS_ORIGINS", "CYBERLENS_CORS_ORIGINS")
	var origins []string
	for _, o := range strings.Split(originsRaw, ",") {
		o = strings.TrimSpace(o)
		if o != "" {
			origins = append(origins, o)
		}
	}

	var trustedProxies []string
	if tpRaw := getEnvAny("", "VESPERLENS_TRUSTED_PROXIES", "CYBERLENS_TRUSTED_PROXIES"); tpRaw != "" {
		for _, p := range strings.Split(tpRaw, ",") {
			p = strings.TrimSpace(p)
			if p != "" {
				trustedProxies = append(trustedProxies, p)
			}
		}
	}

	return &Config{
		ServerAddr:       getEnvAny(":8088", "VESPERLENS_ADDR", "CYBERLENS_ADDR"),
		DataDir:          dataDir,
		DBDSN:            getEnvAny("", "VESPERLENS_DB_DSN", "CYBERLENS_DB_DSN"),
		DBHost:           getEnvAny("127.0.0.1", "VESPERLENS_DB_HOST", "CYBERLENS_DB_HOST"),
		DBPort:           getEnvAny("5432", "VESPERLENS_DB_PORT", "CYBERLENS_DB_PORT"),
		DBUser:           getEnvAny("vesperlens", "VESPERLENS_DB_USER", "CYBERLENS_DB_USER"),
		DBPassword:       getEnvAny("VesperLens@2026", "VESPERLENS_DB_PASSWORD", "CYBERLENS_DB_PASSWORD"),
		DBName:           getEnvAny("vesperlens", "VESPERLENS_DB_NAME", "CYBERLENS_DB_NAME"),
		DBSSLMode:        getEnvAny("disable", "VESPERLENS_DB_SSLMODE", "CYBERLENS_DB_SSLMODE"),
		DBTimeZone:       getEnvAny("Asia/Shanghai", "VESPERLENS_DB_TIMEZONE", "CYBERLENS_DB_TIMEZONE"),
		JWTSecret:        jwtSecret,
		JWTExpireHours:   expireHours,
		EncryptionKey:    encKey[:],
		CORSAllowOrigins: origins,
		TrustedProxies:   trustedProxies,
		DefaultAdminUser: getEnvAny("admin", "VESPERLENS_ADMIN_USER", "CYBERLENS_ADMIN_USER"),
		DefaultAdminPass: getEnvAny("VesperLens@2026", "VESPERLENS_ADMIN_PASS", "CYBERLENS_ADMIN_PASS"),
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

func getEnvAny(fallback string, keys ...string) string {
	for _, key := range keys {
		if v := strings.TrimSpace(os.Getenv(key)); v != "" {
			return v
		}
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
