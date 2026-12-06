# v2rayN Web（Docker 版）

基於開源專案 [v2rayN](https://github.com/2dust/v2rayN) 定製的 Docker 鏡像，提供無頭（headless）Web 管理面板，適配飛牛 NAS 等無桌面環境。

---

## 🏷️ 版本號

```
<原始碼版本號>-<YYYYMMDD>.<當天序號>
```

當天按北京時間（Asia/Shanghai）計算，每天 00:00 從 1 重新開始。

---

## 📦 本倉庫改動一覽

所有改動分為 **附加層**（不修改上游原始碼）和 **原始碼層**（最小必要修改）兩類，保持與上游同步零衝突。

### 附加層改動（新增檔案 / 構建設定）

| 檔案 | 操作 | 說明 |
|------|------|------|
| `v2rayN/v2rayN.WebAPI/Containerfile` | **修改** | 基於上游 Containerfile 改造，調整端口、加入 openssl 依賴、入口腳本、預設環境變數 |
| `v2rayN/v2rayN.WebAPI/entrypoint.sh` | **新增** | 容器啟動入口腳本：自簽名證書產生（支援用戶掛載證書覆蓋）、Kestrel HTTP+HTTPS 雙端口設定、環境變數注入、啟動 API 進程 |

**Containerfile 關鍵改動：**
- 預設端口：HTTP 9777、HTTPS 9888、SOCKS5 9666
- 預設管理密鑰：`123456`（首次登入後提示修改）
- 自動安裝 openssl 用於自簽名證書產生
- 新增 `/certs` volume（掛載正式證書覆蓋自簽名）
- 新增 `/data` volume（用戶設定數據持久化）
- 預設跟隨容器自動啟動 Core 進程
- 新增 OCI 標準 LABEL 記錄版本資訊

**entrypoint.sh 工作流：**
```
容器啟動 → 檢查 /certs 目錄
  ├── 存在 cert.pem + key.pem → 使用用戶證書
  └── 不存在 → openssl 產生 10 年有效期自簽名證書
→ 設定 Kestrel 環境變數（雙端口 HTTP+HTTPS）
→ unset ASPNETCORE_URLS（避免衝突）
→ exec /app/v2rayN.WebAPI --foreground
```

### 原始碼層改動（C# 最小修改）

| 檔案 | 改動 | 說明 |
|------|------|------|
| `v2rayN/v2rayN.WebAPI/Security/WebAuthService.cs` | 第 13 行 | `MinimumKeyLength = 12` → `6` |

**改動原因：** 密碼最短 12 字元過長，NAS 場景下內網使用，6 字元足夠。

**影響範圍：**
- `Program.cs` 啟動校驗 → 自動適配
- `WebSetupEndpoints.cs` / `WebAuthEndpoints.cs` → 自動適配
- 現有單元測試 → 不受影響（測試用 5 字元 `"short"` 驗證 KeyTooShort，5 < 6 仍觸發）

---

## 🚀 Docker 部署

### 快速啟動

```bash
docker run -d --name v2raynd \
  -p 9777:9777 \
  -p 9888:9888 \
  -p 9666:9666 \
  -p 9666:9666/udp \
  -v ./data:/data \
  v2raynd:latest
```

### docker-compose.yml（推薦）

```yaml
services:
  v2rayn:
    image: v2raynd:latest
    container_name: v2rayn
    restart: unless-stopped
    ports:
      - "9777:9777"       # HTTP 控制台
      - "9888:9888"       # HTTPS 控制台
      - "9666:9666"       # SOCKS5 代理（TCP）
      - "9666:9666/udp"   # SOCKS5 代理（UDP）
    volumes:
      - ./data:/data      # 用戶數據目錄（訂閱/設定/日誌）
      # - ./certs:/certs  # 自訂證書（空則產生自簽名證書）
    environment:
      - V2RAYN_WEB_API_KEY=123456          # 管理密鑰（預設 123456，建議修改）
      - V2RAYN_WEB_AUTOSTART=true          # 容器啟動時自動啟動 Core
      - V2RAYN_WEB_PROXY_LISTEN_ALL=true   # SOCKS5 監聽所有位址
```

### 用戶數據目錄

| 映射路徑 | 容器內 | 說明 |
|----------|--------|------|
| `./data` | `/data` | 用戶設定數據：節點列表、訂閱連結、認證資訊、執行日誌、備份等。**必須持久化**，否則容器重建後所有設定遺失 |

### 端口說明

| 端口 | 協議 | 用途 | 環境變數 |
|------|------|------|----------|
| **9777** | HTTP | Web 管理控制台 + REST API（飛牛小窗 / 內網推薦） | `V2RAYN_WEB_HTTP_PORT` |
| **9888** | HTTPS | Web 管理控制台（加密通訊，預設自簽名證書） | `V2RAYN_WEB_HTTPS_PORT` |
| **9666** | TCP + UDP | SOCKS5 代理入站（xray/sing-box Core 提供） | `V2RAYN_WEB_PROXY_PORT` |

### 使用自訂證書

容器會自動在 `/certs` 目錄產生自簽名證書。如需替換為正式證書：

```bash
# 讓容器產生一份（不推薦，瀏覽器會警告）
docker run -d -p 9777:9777 -p 9888:9888 -v ./data:/data v2raynd:latest

# 掛載自己的證書（推薦，生產環境）
docker run -d \
  -p 9777:9777 -p 9888:9888 \
  -p 9666:9666 -p 9666:9666/udp \
  -v ./data:/data \
  -v /path/to/letsencrypt:/certs \
  v2raynd:latest
# /path/to/letsencrypt 目錄下需要包含 cert.pem 和 key.pem
```

### 修改預設密碼（推薦）

```bash
# 方式 1：環境變數指定（推薦）
docker run -d -e V2RAYN_WEB_API_KEY=YourSecretKey888 -p 9777:9777 ...

# 方式 2：首次登入後在 WebUI 設定頁修改（修改後寫入 /data 持久化）
```

### 訪問

- **HTTP**: `http://nas-ip:9777` → 輸入預設密碼 `123456`
- **HTTPS**: `https://nas-ip:9888` → 自簽名證書會被瀏覽器警告，點繼續即可

---

## 🔧 構建與推送

本倉庫透過 GitHub Actions 自動構建並推送 DockerHub：

```bash
# 本地構建（需要 Docker）
docker build -t v2raynd:local \
  -f v2rayN/v2rayN.WebAPI/Containerfile \
  --build-arg SOURCE_VERSION=8.0.3 \
  --build-arg BUILD_VERSION=8.0.3-20261207.1 \
  .

# 推送
docker tag v2raynd:local your-dockerhub-username/v2raynd:latest
docker push your-dockerhub-username/v2raynd:latest
```

### GitHub Actions 設定

在倉庫 Settings → Secrets 中新增：

| Secret | 說明 |
|--------|------|
| `DOCKERHUB_USERNAME` | DockerHub 用戶名 |
| `DOCKERHUB_TOKEN` | DockerHub Access Token（Account Settings → Security → New Access Token） |

推送代碼到 `docker-web` 分支後自動觸發構建。

---

## 🏗️ 技術棧

| 組件 | 技術 |
|------|------|
| 執行環境 | .NET 10 |
| Web 框架 | ASP.NET Core |
| HTTP 伺服器 | Kestrel（原生雙端口 HTTP+HTTPS 支援） |
| 核心引擎 | xray / sing-box / mihomo |
| 容器基礎 | mcr.microsoft.com/dotnet/runtime-deps:10.0（Ubuntu） |
| 架構 | linux/amd64（按需擴充 linux/arm64） |

---

## 📜 開源聲明

本專案基於開源專案 **v2rayN**（github.com/2dust/v2rayN）構建，遵循其開源許可協議進行二次封裝。所有修改（Containerfile、entrypoint.sh）均作為附加層，不修改上游核心執行邏輯。

- **上游許可**：GPL-3.0（以 v2rayN 倉庫聲明為準）
- **核心模組**：xray / sing-box / mihomo（各自獨立許可）

---

## ⚠️ 免責聲明

- 本專案僅供學習研究使用，請勿用於任何違法用途
- 使用過程中產生的任何後果由使用者自行承擔
- 自簽名 HTTPS 證書僅為容器內通訊加密，不構成完整的 TLS 信任鏈
- 生產環境公網部署請務必設定正式證書（Let's Encrypt 等）

---

## 🔗 相關連結

- 上游專案：https://github.com/2dust/v2rayN
- 上游 WebAPI 說明文件：https://github.com/2dust/v2rayN/tree/master/v2rayN/v2rayN.WebAPI
- v2rayN Core Binaries：https://github.com/2dust/v2rayN-core-bin
