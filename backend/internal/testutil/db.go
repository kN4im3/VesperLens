// Package testutil provides helpers for PostgreSQL-backed integration tests.
//
// Tests are enabled by pointing VESPERLENS_TEST_DSN at a throw-away PostgreSQL database, e.g.
//
//	VESPERLENS_TEST_DSN="postgres://vl_test:vl_test@127.0.0.1:5432/vl_test?sslmode=disable" go test ./...
//
// Without the variable the tests are skipped, unless VESPERLENS_REQUIRE_DB=1 is set (CI), in which
// case a missing DSN is a hard failure so integration coverage can never silently disappear.
package testutil

import (
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"net/url"
	"os"
	"testing"

	"vesperlens/internal/database"

	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

// NewDB returns a migrated database living in its own freshly created schema, which is dropped
// when the test finishes. Every test therefore starts from empty tables and can run in parallel.
func NewDB(t testing.TB) *gorm.DB {
	t.Helper()
	dsn := os.Getenv("VESPERLENS_TEST_DSN")
	if dsn == "" {
		if os.Getenv("VESPERLENS_REQUIRE_DB") == "1" {
			t.Fatal("VESPERLENS_TEST_DSN is required (VESPERLENS_REQUIRE_DB=1)")
		}
		t.Skip("VESPERLENS_TEST_DSN not set; skipping PostgreSQL integration test")
	}

	admin, err := gorm.Open(postgres.Open(dsn), &gorm.Config{Logger: logger.Discard})
	if err != nil {
		t.Fatalf("connect test database: %v", err)
	}

	buf := make([]byte, 6)
	_, _ = rand.Read(buf)
	schema := "t_" + hex.EncodeToString(buf)
	if err := admin.Exec(fmt.Sprintf(`CREATE SCHEMA "%s"`, schema)).Error; err != nil {
		t.Fatalf("create schema: %v", err)
	}

	db, err := gorm.Open(postgres.Open(withSearchPath(dsn, schema)), &gorm.Config{Logger: logger.Discard})
	if err != nil {
		_ = admin.Exec(fmt.Sprintf(`DROP SCHEMA "%s" CASCADE`, schema)).Error
		t.Fatalf("connect with schema: %v", err)
	}
	if err := database.Migrate(db); err != nil {
		t.Fatalf("migrate: %v", err)
	}

	t.Cleanup(func() {
		if sqlDB, err := db.DB(); err == nil {
			_ = sqlDB.Close()
		}
		_ = admin.Exec(fmt.Sprintf(`DROP SCHEMA "%s" CASCADE`, schema)).Error
		if sqlDB, err := admin.DB(); err == nil {
			_ = sqlDB.Close()
		}
	})
	return db
}

// withSearchPath appends search_path to a postgres:// URL DSN.
func withSearchPath(dsn, schema string) string {
	if u, err := url.Parse(dsn); err == nil && u.Scheme != "" {
		q := u.Query()
		q.Set("search_path", schema)
		u.RawQuery = q.Encode()
		return u.String()
	}
	return dsn + " search_path=" + schema
}
