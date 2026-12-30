# Stage 1: Build React + Vite frontend
FROM node:22-alpine AS frontend-builder
WORKDIR /app/frontend
COPY frontend/package*.json ./
# @carbon/react ships an install-time telemetry collector (@ibm/telemetry-js); keep the build from reporting out.
ENV IBM_TELEMETRY_DISABLED=true
RUN npm ci
COPY frontend/ ./
RUN npm run build

# Stage 2: Build Go backend binary
FROM golang:1.25-alpine AS backend-builder
WORKDIR /app/backend
ENV GOPROXY=https://goproxy.cn,direct
COPY backend/go.mod backend/go.sum ./
RUN go mod download
COPY backend/ ./
RUN CGO_ENABLED=0 GOOS=linux go build -ldflags="-s -w" -o /vesperlens ./cmd/server

# Stage 3: Minimal production runtime (single container serving API + SPA)
FROM alpine:3.21
RUN apk add --no-cache ca-certificates tzdata
WORKDIR /app
COPY --from=backend-builder /vesperlens /app/vesperlens
COPY --from=frontend-builder /app/frontend/dist /app/static

ENV GIN_MODE=release \
    VESPERLENS_ADDR=:8088 \
    VESPERLENS_DATA_DIR=/app/data \
    VESPERLENS_STATIC_DIR=/app/static

VOLUME ["/app/data"]
EXPOSE 8088
ENTRYPOINT ["/app/vesperlens"]
