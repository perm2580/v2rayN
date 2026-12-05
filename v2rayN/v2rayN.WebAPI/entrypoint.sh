#!/bin/sh
# v2rayN.WebAPI entrypoint
# - Ensures SSL certificates exist (generates self-signed if missing)
# - Configures Kestrel HTTP + HTTPS endpoints
# - Starts v2rayN.WebAPI
set -eu

# Version info (inherited from Containerfile build args)
SOURCE_VER="${V2RAYN_SOURCE_VERSION:-unknown}"
BUILD_VER="${V2RAYN_BUILD_VERSION:-unknown}"

echo ""
echo "================================================"
echo "  v2rayN Web Docker"
echo "  Source version : ${SOURCE_VER}"
echo "  Build version  : ${BUILD_VER}"
echo "================================================"
echo ""

CERTS_DIR="${V2RAYN_WEB_CERTS_DIR:-/certs}"
CERT_FILE="${V2RAYN_WEB_CERT_FILE:-${CERTS_DIR}/cert.pem}"
KEY_FILE="${V2RAYN_WEB_KEY_FILE:-${CERTS_DIR}/key.pem}"

HTTP_PORT="${V2RAYN_WEB_HTTP_PORT:-9777}"
HTTPS_PORT="${V2RAYN_WEB_HTTPS_PORT:-9888}"

# Ensure certs directory exists
mkdir -p "$CERTS_DIR"

# Certificate generation logic
if [ -f "$CERT_FILE" ] && [ -f "$KEY_FILE" ]; then
    echo "[entrypoint] Using existing certificates: ${CERT_FILE}"
else
    echo "[entrypoint] Generating self-signed certificate (10 years)..."
    if command -v openssl >/dev/null 2>&1; then
        openssl req -x509 -nodes -days 3650 -newkey rsa:2048 \
            -keyout "$KEY_FILE" \
            -out "$CERT_FILE" \
            -subj "/C=CN/ST=Home/L=Home/O=v2rayN/OU=WebUI/CN=localhost" \
            -addext "subjectAltName=DNS:localhost,DNS:*.local,IP:0.0.0.0,IP:127.0.0.1" 2>/dev/null \
            || {
                echo "[entrypoint] WARNING: openssl failed, trying without SAN extension..."
                openssl req -x509 -nodes -days 3650 -newkey rsa:2048 \
                    -keyout "$KEY_FILE" \
                    -out "$CERT_FILE" \
                    -subj "/C=CN/ST=Home/L=Home/O=v2rayN/OU=WebUI/CN=localhost"
            }
        echo "[entrypoint] Self-signed certificate generated at ${CERTS_DIR}"
        echo "[entrypoint] NOTE: This is a self-signed certificate. Browsers will show a warning."
        echo "[entrypoint] Replace with your own by mounting a volume: -v /host/certs:${CERTS_DIR}"
    else
        echo "[entrypoint] ERROR: openssl not found and no certificates provided."
        echo "[entrypoint] Mount certificates: -v /host/certs:${CERTS_DIR} (cert.pem + key.pem)"
        exit 1
    fi
fi

# Set Kestrel endpoints for HTTP + HTTPS
export Kestrel__Endpoints__http__Url="http://0.0.0.0:${HTTP_PORT}"
export Kestrel__Endpoints__https__Url="https://0.0.0.0:${HTTPS_PORT}"
export Kestrel__Endpoints__https__Certificate__Path="${CERT_FILE}"
export Kestrel__Endpoints__https__Certificate__KeyPath="${KEY_FILE}"

# Clear ASPNETCORE_URLS to let Kestrel endpoints config take precedence
unset ASPNETCORE_URLS

echo "[entrypoint] Starting v2rayN.WebAPI..."
echo "[entrypoint]   HTTP  : http://0.0.0.0:${HTTP_PORT}"
echo "[entrypoint]   HTTPS : https://0.0.0.0:${HTTPS_PORT}"
echo "[entrypoint]   SOCKS5: 0.0.0.0:${V2RAYN_WEB_PROXY_PORT:-9666}"
echo "[entrypoint]   Certs : ${CERT_FILE}"

# Default exec fallback if v2rayN.WebAPI fails
exec /app/v2rayN.WebAPI "$@"
