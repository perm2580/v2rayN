#!/bin/sh
# v2rayN.WebAPI entrypoint
# - Ensures SSL certificates exist (generates self-signed if missing)
# - Configures Kestrel HTTP + HTTPS endpoints
# - Starts v2rayN.WebAPI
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

CERTS_DIR="${V2RAYN_WEB_CERTS_DIR:-/certs}"
CERT_FILE="${V2RAYN_WEB_CERT_FILE:-${CERTS_DIR}/cert.pem}"
KEY_FILE="${V2RAYN_WEB_KEY_FILE:-${CERTS_DIR}/key.pem}"
HTTP_PORT="${V2RAYN_WEB_HTTP_PORT:-9777}"
HTTPS_PORT="${V2RAYN_WEB_HTTPS_PORT:-9888}"

mkdir -p "$CERTS_DIR"

if [ -f "$CERT_FILE" ] && [ -f "$KEY_FILE" ]; then
    echo "[entrypoint] Using existing certificates: ${CERT_FILE}"
else
    echo "[entrypoint] Generating self-signed certificate (10 years)..."
    if command -v openssl >/dev/null 2>&1; then
        openssl req -x509 -nodes -days 3650 -newkey rsa:2048 \
            -keyout "$KEY_FILE" -out "$CERT_FILE" \
            -subj "/C=CN/ST=Home/L=Home/O=v2rayN/OU=WebUI/CN=localhost" \
            -addext "subjectAltName=DNS:localhost,DNS:*.local,IP:0.0.0.0,IP:127.0.0.1" 2>/dev/null \
            || openssl req -x509 -nodes -days 3650 -newkey rsa:2048 \
                -keyout "$KEY_FILE" -out "$CERT_FILE" \
                -subj "/C=CN/ST=Home/L=Home/O=v2rayN/OU=WebUI/CN=localhost"
        echo "[entrypoint] Self-signed certificate generated at ${CERTS_DIR}"
    else
        echo "[entrypoint] ERROR: openssl not found and no certificates provided."
        exit 1
    fi
fi

export Kestrel__Endpoints__http__Url="http://0.0.0.0:${HTTP_PORT}"
export Kestrel__Endpoints__https__Url="https://0.0.0.0:${HTTPS_PORT}"
export Kestrel__Endpoints__https__Certificate__Path="${CERT_FILE}"
export Kestrel__Endpoints__https__Certificate__KeyPath="${KEY_FILE}"
unset ASPNETCORE_URLS

echo "[entrypoint] Starting v2rayN.WebAPI..."
echo "[entrypoint]   HTTP  : http://0.0.0.0:${HTTP_PORT}"
echo "[entrypoint]   HTTPS : https://0.0.0.0:${HTTPS_PORT}"
echo "[entrypoint]   SOCKS5: 0.0.0.0:${V2RAYN_WEB_PROXY_PORT:-9666}"

exec /app/v2rayN.WebAPI "$@"
