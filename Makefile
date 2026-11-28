.PHONY: build-all run-prod test clean

build-all:
	cd frontend && npm install && npm run build
	rm -rf backend/static && cp -r frontend/dist backend/static
	cd backend && go build -ldflags="-s -w" -o bin/cyberlens ./cmd/server
	@echo "Build complete! Run: cd backend && ./bin/cyberlens (serves both API & Web UI on :8088)"

run-prod: build-all
	cd backend && GIN_MODE=release ./bin/cyberlens

test:
	cd backend && go test -v ./...
	cd frontend && npm run build

clean:
	rm -rf backend/bin backend/static frontend/dist
