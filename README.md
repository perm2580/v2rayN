# v2rayN Web (Docker 版)

基于开源项目 [v2rayN](https://github.com/2dust/v2rayN) 定制的 Docker 镜像，提供无头（headless）Web 管理面板，适配飞牛 NAS 等无桌面环境。

---

## 🏷️ 版本号规则

```
<源码版本>-<YYYYMMDD>.<序号>
```

| 字段 | 来源/规则 | 示例 |
|------|-----------|------|
| 源码版本 | `v2rayN/Directory.Build.props` 的 `<Version>` | `8.0.3` |
| 日期 | 构建当天，按 Asia/Shanghai（UTC+8）计算 | `20261206` |
| 序号 | 当天第几次构建；每天 00:00（Asia/Shanghai）从 `1` 重新开始 | `1` |

**完整示例**：`8.0.3-20261206.1` 表示源码版本 8.0.3 在 2026-12-06（北京时间）当天的第 1 次构建。
序号只统计当天，不累计前一天。

构建时通过 Containerfile ARG 传入：

```bash
docker build \
  --build-arg SOURCE_VERSION=8.0.3 \
  --build-arg BUILD_VERSION=8.0.3-20261206.1 \
  -f v2rayN/v2rayN.WebAPI/Containerfile \
  .
```

容器启动日志会打印版本号，镜像 LABEL 里也会写入。

---

## 📦 本仓库改动一览

所有改动分为 **附加层**（不修改上游源码）和 **源码层**（最小必要修改）两类，保持与上游同步零冲突。

### 附加层改动（新增文件 / 构建配置）

| 文件 | 操作 | 说明 |
|------|------|------|
| `v2rayN/v2rayN.WebAPI/Containerfile` | **修改** | 基于上游 Containerfile 改造，调整端口、加 openssl 依赖、入口脚本、默认环境变量 |
| `v2rayN/v2rayN.WebAPI/entrypoint.sh` | **新增** | 容器启动入口脚本：自签名证书生成（支持用户挂载证书覆盖）、Kestrel HTTP+HTTPS 双端口配置、环境变量注入、启动 API 进程 |

**Containerfile 关键改动：**
- 默认端口：HTTP 9777, HTTPS 9888, SOCKS5 9666
- 默认管理密钥：`123456`（首次登录后提示修改）
- 自动安装 openssl 用于自签名证书生成
- 新增 `/certs` volume（挂载正式证书覆盖自签名）
- 新增 `/data` volume（用户配置数据持久化）
- 默认跟随容器自动启动 Core 进程
- 新增 OCI 标准 LABEL 记录版本信息

**entrypoint.sh 工作流：**
```
容器启动 → 检查 /certs 目录
  ├── 存在 cert.pem + key.pem → 使用用户证书
  └── 不存在 → openssl 生成 10 年有效期自签名证书
→ 设置 Kestrel 环境变量（双端口 HTTP+HTTPS）
→ unset ASPNETCORE_URLS（避免冲突）
→ exec /app/v2rayN.WebAPI --foreground
```

### 源码层改动（C# 最小修改）

| 文件 | 改动 | 说明 |
|------|------|------|
| `v2rayN/v2rayN.WebAPI/Security/WebAuthService.cs` | 第 13 行 | `MinimumKeyLength = 12` → `6` |

**改动原因：** 密码最短 12 字符过长，NAS 场景下内网使用，6 字符足够。

**影响范围：**
- `Program.cs` 启动校验 → 自动适配
- `WebSetupEndpoints.cs` / `WebAuthEndpoints.cs` → 自动适配
- 现有单元测试 → 不受影响（测试用 5 字符 `"short"` 验证 KeyTooShort，5 < 6 仍触发）

---

## 🚀 Docker 部署

### 快速启动

```bash
docker run -d --name v2rayn \
  -p 9777:9777 \
  -p 9888:9888 \
  -p 9666:9666 \
  -p 9666:9666/udp \
  -v ./data:/data \
  v2rayND:latest
```

### docker-compose.yml（推荐）

```yaml
services:
  v2rayn:
    image: v2rayND:latest
    container_name: v2rayn
    restart: unless-stopped
    ports:
      - "9777:9777"       # HTTP 控制台
      - "9888:9888"       # HTTPS 控制台
      - "9666:9666"       # SOCKS5 代理 (TCP)
      - "9666:9666/udp"   # SOCKS5 代理 (UDP)
    volumes:
      - ./data:/data      # 用户数据目录（节点配置、订阅、备份等）
      # - ./certs:/certs  # 可选：挂载正式 HTTPS 证书
    environment:
      - V2RAYN_WEB_API_KEY=123456          # 管理密钥（默认 123456，建议修改）
      - V2RAYN_WEB_AUTOSTART=true          # 容器启动时自动启动 Core
      - V2RAYN_WEB_PROXY_LISTEN_ALL=true   # SOCKS5 监听所有地址
```

### 用户数据目录

| 映射路径 | 容器内 | 说明 |
|----------|--------|------|
| `./data` | `/data` | 用户配置数据：节点列表、订阅链接、认证信息、运行日志、备份等。**必须持久化**，否则容器重建后所有配置丢失 |

### 端口说明

| 端口 | 协议 | 用途 | 环境变量 |
|------|------|------|----------|
| **9777** | HTTP | Web 管理控制台 + REST API（飞牛小窗 / 内网推荐） | `V2RAYN_WEB_HTTP_PORT` |
| **9888** | HTTPS | Web 管理控制台（加密通信，默认自签名证书） | `V2RAYN_WEB_HTTPS_PORT` |
| **9666** | TCP + UDP | SOCKS5 代理入站（xray/sing-box Core 提供） | `V2RAYN_WEB_PROXY_PORT` |

### 使用自定义证书

容器会自动在 `/certs` 目录生成自签名证书。如需替换为正式证书：

```bash
# 让容器生成一份（不推荐，浏览器会警告）
docker run -d -p 9777:9777 -p 9888:9888 -v ./data:/data v2rayND:latest

# 挂载自己的证书（推荐，生产环境）
docker run -d \
  -p 9777:9777 -p 9888:9888 \
  -p 9666:9666 -p 9666:9666/udp \
  -v ./data:/data \
  -v /path/to/letsencrypt:/certs \
  v2rayND:latest
# /path/to/letsencrypt 目录下需要包含 cert.pem 和 key.pem
```

### 修改默认密码（推荐）

```bash
# 方式 1：环境变量指定（推荐）
docker run -d -e V2RAYN_WEB_API_KEY=YourSecretKey888 -p 9777:9777 ...

# 方式 2：首次登录后在 WebUI 设置页修改（修改后写入 /data 持久化）
```

### 访问

- **HTTP**: `http://nas-ip:9777` → 输入默认密码 `123456`
- **HTTPS**: `https://nas-ip:9888` → 自签名证书会被浏览器警告，点继续即可

---

## 🔧 构建与推送

本仓库通过 GitHub Actions 自动构建并推送 DockerHub：

```bash
# 本地构建（需要 Docker）
docker build -t v2rayND:local \
  -f v2rayN/v2rayN.WebAPI/Containerfile \
  --build-arg SOURCE_VERSION=8.0.3 \
  --build-arg BUILD_VERSION=8.0.3-20261206.1 \
  .

# 推送
docker tag v2rayn-webapi:local your-dockerhub-username/v2rayND:latest
docker push your-dockerhub-username/v2rayND:latest
```

### GitHub Actions 配置

在仓库 Settings → Secrets 中添加：

| Secret | 说明 |
|--------|------|
| `DOCKERHUB_USERNAME` | DockerHub 用户名 |
| `DOCKERHUB_TOKEN` | DockerHub Access Token（Account Settings → Security → New Access Token） |

推送代码到 master 分支后自动触发构建。

---

## 🏗️ 技术栈

| 组件 | 技术 |
|------|------|
| 运行时 | .NET 10 |
| Web 框架 | ASP.NET Core |
| HTTP 服务器 | Kestrel（原生双端口 HTTP+HTTPS 支持） |
| 核心引擎 | xray / sing-box / mihomo |
| 容器基础 | mcr.microsoft.com/dotnet/runtime-deps:10.0 (Ubuntu) |
| 架构 | linux/amd64（按需扩展 linux/arm64） |

---

## 📜 开源声明

本项目基于开源项目 **v2rayN**（github.com/2dust/v2rayN）构建，遵循其开源许可协议进行二次封装。所有修改（Containerfile、entrypoint.sh）均作为附加层，不修改上游核心运行逻辑。

- **上游许可**：GPL-3.0（以 v2rayN 仓库声明为准）
- **核心模块**：xray / sing-box / mihomo（各自独立许可）

---

## ⚠️ 免责声明

- 本项目仅供学习研究使用，请勿用于任何违法用途
- 使用过程中产生的任何后果由使用者自行承担
- 自签名 HTTPS 证书仅为容器内通信加密，不构成完整的 TLS 信任链
- 生产环境公网部署请务必配置正式证书（Let's Encrypt 等）

---

## 🔗 相关链接

- 上游项目：https://github.com/2dust/v2rayN
- 上游 WebAPI 文档：https://github.com/2dust/v2rayN/tree/master/v2rayN/v2rayN.WebAPI
- v2rayN Core Binaries：https://github.com/2dust/v2rayN-core-bin
 
