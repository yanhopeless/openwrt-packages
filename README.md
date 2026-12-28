# openwrt-packages

基于官方 OpenWrt `25.12` SDK，在 GitHub Actions 上为 **全部 35 个官方硬件架构** 自动编译 [kenzok8/openwrt-packages](https://github.com/kenzok8/openwrt-packages) 软件包及简体中文语言包（`luci-i18n-*-zh-cn`），生成 ECDSA 签名 `.apk` 与 `packages.adb` 索引。

- **下载网页（35 架构切换）**：<https://yanhopeless.github.io/openwrt-packages/>
- **分架构 Releases**：<https://github.com/yanhopeless/openwrt-packages/releases>
- **自动编译计划**：每周三、周日北京时间 `01:00`（首次全量，后续基于 `git diff` **仅增量编译变动包**并合并重新签名；上游无包目录变动 5 秒跳过；低并发 `max-parallel: 5`；支持 `workflow_dispatch` 按 `all / popular / custom` 与 `auto / full / incremental` 手动触发）

## OpenWrt 接入方式

在路由器执行（自动读取当前设备 `DISTRIB_ARCH` 匹配对应架构源，独立写入 `/etc/apk/repositories.d/kenzo.list`）：

```sh
ARCH="$(. /etc/openwrt_release && echo "$DISTRIB_ARCH")"
wget -O /etc/apk/keys/kenzo-oss.pem https://yanhopeless.github.io/openwrt-packages/public-key.pem
echo "https://github.com/yanhopeless/openwrt-packages/releases/download/25.12-${ARCH}/packages.adb" > /etc/apk/repositories.d/kenzo.list
apk update
```

接入后可直接在 LuCI「系统 → 软件包」网页端搜索一键安装，或在终端执行：

```sh
apk add luci-app-lucky luci-i18n-lucky-zh-cn
```

> 若希望严格隔离官方同名包（如 `smartdns`），可将 `kenzo.list` 改为 `@kenzo https://...`，安装时显式指定 `apk add <包名>@kenzo`。`quickfile` / `luci-app-quickfile` 因需从源码自举编译 Rust/LLVM 默认跳过，可在手动触发时勾选 `include_rust` 启用。

## 全平台覆盖清单（35 个 OpenWrt 25.12 官方架构）

| 系列 | 架构 (`DISTRIB_ARCH`) | 对应 SDK Target |
| :--- | :--- | :--- |
| **AArch64 (4)** | `aarch64_cortex-a53`, `aarch64_cortex-a72`, `aarch64_cortex-a76`, `aarch64_generic` | `mediatek/filogic`, `bcm27xx/bcm2711`, `bcm27xx/bcm2712`, `armsr/armv8` |
| **x86 (3)** | `x86_64`, `i386_pentium4`, `i386_pentium-mmx` | `x86/64`, `x86/generic`, `x86/legacy` |
| **ARM (14)** | `arm_cortex-a7_neon-vfpv4`, `arm_cortex-a9_vfpv3-d16`, `arm_cortex-a15_neon-vfpv4`, `arm_cortex-a7`, `arm_cortex-a7_vfpv4`, `arm_cortex-a9`, `arm_cortex-a9_neon`, `arm_cortex-a8_vfpv3`, `arm_cortex-a5_vfpv4`, `arm_arm1176jzf-s_vfp`, `arm_arm926ej-s`, `arm_fa526`, `arm_xscale`, `armeb_xscale` | `ipq40xx/generic`, `mvebu/cortexa9`, `armsr/armv7`, `mediatek/mt7629`, `at91/sama7`, `bcm53xx/generic`, `imx/cortexa9`, `omap/generic`, `at91/sama5`, `bcm27xx/bcm2708`, `at91/sam9x`, `gemini/generic`, `kirkwood/generic`, `ixp4xx/generic` |
| **MIPS (9)** | `mipsel_24kc`, `mips_24kc`, `mips_mips32`, `mipsel_24kc_24kf`, `mipsel_74kc`, `mipsel_mips32`, `mips64_octeonplus`, `mips64_mips64r2`, `mips64el_mips64r2` | `ramips/mt7621`, `ath79/generic`, `bmips/bcm6318`, `pistachio/generic`, `bcm47xx/mips74k`, `bcm47xx/generic`, `octeon/generic`, `malta/be64`, `malta/le64` |
| **RISC-V (1)** | `riscv64_generic` | `sifiveu/generic` |
| **LoongArch (1)** | `loongarch64_generic` | `loongarch64/generic` |
| **PowerPC (3)** | `powerpc64_e5500`, `powerpc_8548`, `powerpc_464fp` | `qoriq/generic`, `mpc85xx/p1010`, `apm821xx/nand` |

完整定义见 [targets.json](targets.json)。各架构编译产出的 `.apk` 与 `packages.adb` 发布于对应 Tag `25.12-<arch>` 的 GitHub Release；网站页面仅托管索引与失败日志。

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
- 本仓库构建脚本与下载页面采用 MIT License；编译产出的各软件包遵循其上游各自开源协议。
