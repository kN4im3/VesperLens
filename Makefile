.PHONY: build-all build-mcp run-prod test clean

build-all:
	cd frontend && npm install && npm run build
	rm -rf backend/static && cp -r frontend/dist backend/static
	cd backend && go build -ldflags="-s -w" -o bin/vesperlens ./cmd/server
	@echo "Build complete! Run: cd backend && ./bin/vesperlens (serves both API & Web UI on :8088)"

# The MCP server for local AI agents (see mcp/README.md).
build-mcp:
	cd mcp && go build -ldflags="-s -w" -o bin/vesperlens-mcp .

run-prod: build-all
	cd backend && GIN_MODE=release ./bin/vesperlens

# Set VESPERLENS_TEST_DSN to also run the PostgreSQL integration tests (see CONTRIBUTING.md).
test:
	cd backend && gofmt -l . | (! grep .) && go vet ./... && go test -race -count=1 ./...
	cd mcp && gofmt -l . | (! grep .) && go vet ./... && go test -race -count=1 ./...
	cd frontend && npm run build

clean:
	rm -rf backend/bin backend/static frontend/dist mcp/bin
