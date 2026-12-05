#!/bin/sh
# v2rayN.WebAPI entrypoint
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
HTTPS_ENABLED="${V2RAYN_WEB_HTTPS_ENABLED:-true}"
PROXY_PORT="${V2RAYN_WEB_PROXY_PORT:-9666}"

# ========== Certs ==========
CERTS_DIR="${V2RAYN_WEB_CERTS_DIR:-/certs}"
CERT_FILE="${V2RAYN_WEB_CERT_FILE:-${CERTS_DIR}/cert.pem}"
KEY_FILE="${V2RAYN_WEB_KEY_FILE:-${CERTS_DIR}/key.pem}"

mkdir -p "$CERTS_DIR"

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
                && echo "[entrypoint] Self-signed certificate generated at ${CERTS_DIR}" \
                && HTTPS_ACTIVE=true \
                || echo "[entrypoint] WARNING: Certificate generation failed, falling back to HTTP-only"
        else
            echo "[entrypoint] WARNING: openssl not found, falling back to HTTP-only"
        fi
    fi
else
    echo "[entrypoint] HTTPS OFF (V2RAYN_WEB_HTTPS_ENABLED=false)"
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
    echo "[entrypoint]   HTTPS : https://0.0.0.0:${HTTPS_PORT} (self-signed ok for LAN)"
else
    echo "[entrypoint]   HTTPS : OFF"
    echo "[entrypoint]   TIP   : Set V2RAYN_WEB_HTTPS_ENABLED=true + mount certs to /certs to enable"
fi
echo "[entrypoint]   SOCKS5: 0.0.0.0:${PROXY_PORT} (TCP+UDP)"
echo ""

exec /app/v2rayN.WebAPI "$@"
