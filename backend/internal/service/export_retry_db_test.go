package service

import (
	"context"
	"encoding/json"
	"testing"
	"time"

	"vesperlens/internal/config"
	"vesperlens/internal/model"
	"vesperlens/internal/provider"
	"vesperlens/internal/testutil"

	"gorm.io/gorm"
)

// newStoppedExportSvc never runs a job: every worker slot is taken and the service is shutting
// down, so a created task is marked failed without reaching the search service or any engine.
func newStoppedExportSvc(t *testing.T) (*ExportTaskService, *gorm.DB) {
	t.Helper()
	db := testutil.NewDB(t)
	cfg := &config.Config{DataDir: t.TempDir()}
	reg := provider.NewRegistry()
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	s := NewExportTaskService(ctx, db, cfg, reg, NewProviderService(db, cfg, reg), nil)
	for i := 0; i < cap(s.sem); i++ {
		s.sem <- struct{}{}
	}
	return s, db
}

func waitForFailedTask(t *testing.T, db *gorm.DB, id uint) model.ExportTask {
	t.Helper()
	for deadline := time.Now().Add(5 * time.Second); time.Now().Before(deadline); time.Sleep(10 * time.Millisecond) {
		var task model.ExportTask
		if err := db.First(&task, id).Error; err != nil {
			t.Fatal(err)
		}
		if task.Status == "failed" {
			return task
		}
	}
	t.Fatalf("task %d never failed", id)
	return model.ExportTask{}
}

func TestRetryExportTaskKeepsTheOriginalLimits(t *testing.T) {
	s, db := newStoppedExportSvc(t)
	owner := mustUser(t, db, "exporter", "Exporter-Pass-1", model.RoleAnalyst, true)
	other := mustUser(t, db, "someone", "Someone-Pass-1", model.RoleAnalyst, true)

	first, err := s.CreateTask(owner, CreateExportTaskInput{
		Providers: []string{"quake"},
		Query:     `domain:"example.com"`,
		SubType:   "v4",
		Format:    "csv",
		CacheOnly: true,
	})
	if err != nil {
		t.Fatal(err)
	}
	waitForFailedTask(t, db, first.ID)

	if _, err := s.RetryTask(other, first.ID); err == nil {
		t.Fatal("another analyst retried someone else's task")
	}

	again, err := s.RetryTask(owner, first.ID)
	if err != nil {
		t.Fatal(err)
	}
	stored := waitForFailedTask(t, db, again.ID)
	var in CreateExportTaskInput
	if err := json.Unmarshal([]byte(stored.RequestJSON), &in); err != nil {
		t.Fatal(err)
	}
	if !in.CacheOnly || in.ForceLive || in.SubType != "v4" || in.Query != `domain:"example.com"` {
		t.Fatalf("retry changed the request: %+v", in)
	}

	list, err := s.ListTasks(owner, 10)
	if err != nil || len(list) != 2 || !list[0].Retryable {
		t.Fatalf("expected two retryable tasks, got %+v (%v)", list, err)
	}

	// Rows written before the request was recorded must not be guessed at.
	if err := db.Model(&model.ExportTask{}).Where("id = ?", first.ID).Update("request_json", "").Error; err != nil {
		t.Fatal(err)
	}
	if _, err := s.RetryTask(owner, first.ID); err == nil {
		t.Fatal("retried a task with no recorded request")
	}
}

func TestRetryExportTaskOnlyWhenFailed(t *testing.T) {
	s, db := newStoppedExportSvc(t)
	owner := mustUser(t, db, "exporter", "Exporter-Pass-1", model.RoleAnalyst, true)
	task := &model.ExportTask{UserID: owner.ID, Provider: "quake", Query: "x", Format: "csv", Status: "completed", RequestJSON: `{}`}
	if err := db.Create(task).Error; err != nil {
		t.Fatal(err)
	}
	if _, err := s.RetryTask(owner, task.ID); err == nil {
		t.Fatal("retried a completed task")
	}
}
