package database

// Test-only exports so the external test package can exercise unexported seeding helpers.
var (
	SeedDefaults              = seedDefaults
	WarnDefaultAdminPasswords = warnDefaultAdminPasswords
)
