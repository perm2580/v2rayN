#!/bin/sh
# v2rayN.WebAPI entrypoint
# - Runs as root, drops to UID 10001 for the main process
# - Configures HTTP + optional HTTPS endpoints
# - Generates self-signed certificate if HTTPS enabled and no certs provided
# - Falls back to HTTP-only if HTTPS certs unavailable
set -eu

SOURCE_VER="${V2RAYN_SOURCE_VERSION:-unknown}"
BUILD_VER="${V2RAYN_BUILD_VERSION:-unknown}"

echo ""
echo "================================================"
echo "  v2rayND Docker"
echo "  Source version : ${SOURCE_VER}"
echo "  Build version  : ${BUILD_VER}"
echo "================================================"
echo ""

# ========== Ports ==========
HTTP_PORT="${V2RAYN_WEB_HTTP_PORT:-9777}"
HTTPS_PORT="${V2RAYN_WEB_HTTPS_PORT:-9888}"
HTTPS_ENABLED="${V2RAYN_WEB_HTTPS_ENABLED:-false}"
PROXY_PORT="${V2RAYN_WEB_PROXY_PORT:-9666}"

# ========== Data ==========
DATA_DIR="${V2RAYN_DATA_HOME:-/data}"
FLAG_FILE="${V2RAYN_WEB_HTTPS_FLAG_FILE:-${DATA_DIR}/https.enabled}"

mkdir -p "$DATA_DIR"
chown 10001:10001 "$DATA_DIR" 2>/dev/null || true

# WebUI persists the HTTPS switch here; it survives container recreation.
if [ -f "$FLAG_FILE" ]; then
    FLAG_VALUE=$(tr -d '[:space:]' < "$FLAG_FILE" | tr 'A-Z' 'a-z')
    if [ "$FLAG_VALUE" = "true" ] || [ "$FLAG_VALUE" = "false" ]; then
        HTTPS_ENABLED="$FLAG_VALUE"
    fi
fi

# ========== Certs ==========
CERTS_DIR="${V2RAYN_WEB_CERTS_DIR:-/certs}"
CERT_FILE="${V2RAYN_WEB_CERT_FILE:-${CERTS_DIR}/cert.pem}"
KEY_FILE="${V2RAYN_WEB_KEY_FILE:-${CERTS_DIR}/key.pem}"

mkdir -p "$CERTS_DIR"
chown -R 10001:10001 "$CERTS_DIR"

# ========== HTTPS Setup ==========
HTTPS_ACTIVE=false

if [ "$HTTPS_ENABLED" = "true" ]; then
    if [ -f "$CERT_FILE" ] && [ -f "$KEY_FILE" ]; then
        echo "[entrypoint] HTTPS ON - Using existing certificates: ${CERT_FILE}"
        HTTPS_ACTIVE=true
    else
        echo "[entrypoint] HTTPS ON - Generating self-signed certificate (10 years)..."
        if command -v openssl >/dev/null 2>&1; then
            openssl req -x509 -nodes -days 3650 -newkey rsa:2048 \
                -keyout "$KEY_FILE" -out "$CERT_FILE" \
                -subj "/C=CN/ST=Home/L=Home/O=v2rayN/OU=WebUI/CN=localhost" 2>/dev/null \
                && chown 10001:10001 "$CERT_FILE" "$KEY_FILE" \
                && echo "[entrypoint] Self-signed certificate generated at ${CERTS_DIR}" \
                && HTTPS_ACTIVE=true \
                || echo "[entrypoint] WARNING: Certificate generation failed, falling back to HTTP-only"
        else
            echo "[entrypoint] WARNING: openssl not found, falling back to HTTP-only"
        fi
    fi
else
    echo "[entrypoint] HTTPS OFF (default)"
fi

# ========== Configure Kestrel ==========
unset ASPNETCORE_URLS

if [ "$HTTPS_ACTIVE" = "true" ]; then
    export Kestrel__Endpoints__http__Url="http://0.0.0.0:${HTTP_PORT}"
    export Kestrel__Endpoints__https__Url="https://0.0.0.0:${HTTPS_PORT}"
    export Kestrel__Endpoints__https__Certificate__Path="${CERT_FILE}"
    export Kestrel__Endpoints__https__Certificate__KeyPath="${KEY_FILE}"
else
    export Kestrel__Endpoints__http__Url="http://0.0.0.0:${HTTP_PORT}"
fi

# ========== Start ==========
echo "[entrypoint] Starting v2rayN.WebAPI..."
echo "[entrypoint]   HTTP  : http://0.0.0.0:${HTTP_PORT}"
if [ "$HTTPS_ACTIVE" = "true" ]; then
    echo "[entrypoint]   HTTPS : https://0.0.0.0:${HTTPS_PORT}"
else
    echo "[entrypoint]   HTTPS : OFF"
fi
echo "[entrypoint]   SOCKS5: 0.0.0.0:${PROXY_PORT} (TCP+UDP)"
echo ""

# Drop privileges to 10001 if running as root
if [ "$(id -u)" = "0" ]; then
    if command -v gosu >/dev/null 2>&1; then
        exec gosu 10001:10001 /app/v2rayN.WebAPI "$@"
    else
        exec su-exec 10001:10001 /app/v2rayN.WebAPI "$@"
    fi
else
    exec /app/v2rayN.WebAPI "$@"
fi
