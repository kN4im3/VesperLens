package database

import (
	"fmt"

	"vesperlens/internal/model"

	"gorm.io/gorm"
)

// scrubStoredSecrets removes credentials that earlier versions wrote into error messages. It is
// idempotent and runs with every migration.
func scrubStoredSecrets(db *gorm.DB) error {
	// Old webhook delivery errors quote the webhook URL, or a response body that repeats its path.
	if err := db.Model(&model.MonitorAlert{}).
		Where("notify_error <> '' AND notify_error NOT LIKE ?", model.DeliveryErrorPrefix+"%").
		UpdateColumn("notify_error", model.DeliveryErrorPrefix+"历史错误详情已清除").Error; err != nil {
		return err
	}

	// Old FOFA errors quote the request URL, whose query string holds the API key. In JSON columns
	// the query's "&" is written as \u0026.
	const fofaQuery = `(/api/v1/(search/all|info/my)\?)([^"\\[:space:]]|\\u0026)*`
	for _, c := range []struct{ table, column string }{
		{"monitor_tasks", "last_error"},
		{"query_histories", "error_msg"},
		{"export_tasks", "error_msg"},
		{"ai_messages", "tool_calls_json"},
	} {
		stmt := fmt.Sprintf(`UPDATE %[1]s SET %[2]s = regexp_replace(%[2]s, ?, '\1****', 'g') WHERE %[2]s ~ ?`, c.table, c.column)
		if err := db.Exec(stmt, fofaQuery, `/api/v1/(search/all|info/my)\?[^*]`).Error; err != nil {
			return err
		}
	}
	return nil
}
