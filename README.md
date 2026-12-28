# openwrt-packages

基于官方 OpenWrt `25.12` SDK，在 GitHub Actions 上自动编译 [kenzok8/openwrt-packages](https://github.com/kenzok8/openwrt-packages) 全部软件包及简体中文语言包（`luci-i18n-*-zh-cn`），生成 ECDSA 签名 `.apk` 与 `packages.adb` 索引，并自动发布至 GitHub Pages。

- **下载页面与软件源**：<https://yanhopeless.github.io/openwrt-packages/>
- **自动编译计划**：每周三、周日北京时间 `01:00`（上游提交无变化时自动跳过，支持手动 `workflow_dispatch` 触发与切换版本）

## 支持架构

| 架构 | OpenWrt Target | 索引地址 |
| :--- | :--- | :--- |
| `aarch64_cortex-a53` | `mediatek/filogic` | `https://yanhopeless.github.io/openwrt-packages/25.12/aarch64_cortex-a53/packages.adb` |
| `x86_64` | `x86/64` | `https://yanhopeless.github.io/openwrt-packages/25.12/x86_64/packages.adb` |
| `aarch64_generic` | `armsr/armv8` | `https://yanhopeless.github.io/openwrt-packages/25.12/aarch64_generic/packages.adb` |

## OpenWrt 接入方式

以 `aarch64_cortex-a53` 为例（其他架构替换路径中的架构名即可）：

```sh
FEED="https://yanhopeless.github.io/openwrt-packages/25.12/aarch64_cortex-a53/packages.adb"
wget -O /etc/apk/keys/kenzo-oss.pem https://yanhopeless.github.io/openwrt-packages/public-key.pem
grep -q "$FEED" /etc/apk/repositories.d/customfeeds.list || \
  echo "@kenzo $FEED" >> /etc/apk/repositories.d/customfeeds.list
apk update
```

安装示例（使用 `@kenzo` 标签避免覆盖官方基础包）：

```sh
apk add luci-app-lucky@kenzo luci-i18n-lucky-zh-cn@kenzo
```

## Fork 自建说明

1. 生成一对 ECDSA P-256 签名密钥：
   ```sh
   openssl ecparam -name prime256v1 -genkey -noout -out private-key.pem
   openssl pkey -in private-key.pem -pubout -out keys/public-key.pem
   ```
2. 将 `private-key.pem` 全文写入仓库 `Settings -> Secrets and variables -> Actions -> APK_PRIVATE_KEY`。
3. 提交 `keys/public-key.pem`，在 `Settings -> Pages` 中将 Source 设为 **GitHub Actions**，手动运行一次 `Build OpenWrt APK Packages` 即可。

## 上游致谢与协议

- 源码聚合：[kenzok8/openwrt-packages](https://github.com/kenzok8/openwrt-packages)、[kenzok8/small](https://github.com/kenzok8/small)、[kenzok8/golang](https://github.com/kenzok8/golang)
- 编译工具链：[OpenWrt Official SDK](https://downloads.openwrt.org/)
- 本仓库构建脚本与静态下载页面采用 MIT License；编译产出的各软件包遵循其上游各自开源协议。
