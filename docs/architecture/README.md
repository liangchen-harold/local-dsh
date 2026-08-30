# 架构总览

> 状态：已实施（2026-08-29，迁移计划 Phase 0–8 完成）
> 更新时间：2026-08-29

Local DSH 桌面端涉及三块代码，统一使用三个大层次：

| 代码 | 位置 |
| --- | --- |
| Rust 桌面 Host | `apps/desktop/src-tauri/src/` |
| DSH 插件（Node + React） | `packages/local-dsh/src/` |
| 桌面壳界面 | `apps/desktop/src/` |

```text
app       驱动应用流程
features  纵向领域功能
platform  横向平台能力
```

不要求 Rust 与 TypeScript 的每个文件机械对称，但两侧的职责边界必须一致。

## app：驱动流程

`app` 不是业务模块，也不实现底层能力。它负责决定谁在什么时候、以什么顺序工作。例如桌面 Host
启动流程：

```text
准备 runtime → 准备 DSH profile → 启动 Control Bridge
  → 启动 DSH
      ├─ 失败 → 进入 failsafe
      └─ 插件加载 → 读取 DSH Settings → 确保 llama.cpp 状态 → 注册 Provider
```

关闭流程同样由 `app` 统一驱动，不归属于 DSH 或 Local Models 任意一方。

## features：纵向领域

`features` 放置用户可感知、具有完整业务语义的功能：

- `local_models`：模型目录、硬件适配、下载、校验、本地安装记录和 llama.cpp 服务；
- `failsafe`：识别 DSH 启动失败、形成可恢复建议，并在用户确认后执行恢复；
- `marketplace`：插件市场选择与配置；
- `onboarding`：首次启动的多步设置向导；
- `about`：版本与开源许可信息展示；
- `diagnostics`：用户可见的日志导出与失败诊断。

一个 feature 可以同时包含状态、规则、服务端入口和 UI，但它们都必须围绕同一个领域。

## platform：横向能力

`platform` 放置会被多个纵向功能使用的底层能力：DSH Home、DSH 进程、profile 与插件命令；内置
runtime 的解包、校验与版本管理；跨平台文件发布与目录链接；桌面端进程、路径、语言和诊断能力；
TypeScript 插件对 DSH 官方 API 和 Rust Control Bridge 的访问。

DSH 是横向平台能力，不是纵向 feature，因此统一放在 `platform/dsh/`。

## 依赖方向

```text
app ──→ features
  └────→ platform

features ──→ platform
```

约束：

- `platform` 不反向依赖 `features` 或 `app`；
- 跨 feature 的完整流程交给 `app` 编排，避免 feature 之间互相驱动；
- 不为形式对称创建空目录或只做转发的空包装；
- `lib.rs`、`index.ts` 和 `client/index.tsx` 仅作为组合根与入口。

内置 runtime 的 edition 归 `platform/runtime`；具体 feature 可以读取这个只读事实来保护业务操作，
但不得建立重复的 capability 或全局 edition 状态。Control Bridge 与插件 `app` 只负责协议投影和
跨领域编排，UI 不根据平台或产物名推断能力。

## 类型与状态的归属

类型跟随它表达的领域或平台能力，不建立全局 `types/` 仓库：

| 类型 | 归属 |
| --- | --- |
| `Catalog`、`ModelDefinition`、`HardwareMatrix` | `features/local_models/types` |
| `DownloadProgress`、`DownloadState` | `features/local_models/download` |
| `LlamaStatus`、`LlamaState` | `features/local_models/llama` |
| `PluginLoadFailure`、`RecoveryResult` | `features/failsafe` |
| `DshStatus`、`DshState`、`DshStartupFailure` | `platform/dsh` |
| `InstalledRuntime`、`RuntimeState` | `platform/runtime` |
| 跨领域流程的输入与结果 | `app` 中的对应流程 |
| 全项目通用的 `AppError` | 语言工程根目录的 `error` |

只在单个文件中使用的小类型留在原文件，不必为它单独创建 `types` 文件。

Rust 与 TypeScript 之间通过 HTTP 和事件交换的类型属于同一份协议契约，但两种语言各自定义。
本次不引入跨语言代码生成，通过契约测试保证两侧结构一致；共享 JSON 测试样本统一放在
`tests/fixtures/control-bridge/`，不建立顶层生产 `contracts/` 目录。

## 跨语言调用链

```text
Rust app
├─→ Rust features/local_models
├─→ Rust features/failsafe
└─→ Rust platform/dsh
        └─→ 启动 DSH
              └─→ TS plugin app
                    ├─→ TS features/local-models
                    ├─→ TS features/marketplace
                    ├─→ TS features/onboarding
                    └─→ TS platform
                          └─→ Control Bridge
                                ├─→ Rust features/local_models
                                └─→ Rust platform/dsh/profile
```

跨语言边界契约：

- DSH 插件对外：`/api/local-models/*`
- Rust Control Bridge：`/v1/state`、`/v1/models/*`、`/v1/llama/*`、`/v1/marketplace`
- Tauri commands：`dsh_status`、`restart_dsh`、`recover_failed_plugin`、`startup_locale`、
  `open_external_url`、`record_client_error`
- Tauri events：`llama-status`、`model-download-progress`、`dsh-status`
- 环境契约：`LOCAL_DSH_CONTROL_URL`、`LOCAL_DSH_CONTROL_TOKEN`、`LOCAL_DSH_LLAMA_API_KEY`、
  `LLAMA_API_KEY`

## 分文档

- [Rust Host 目标结构](rust-host.md)
- [DSH 插件目标结构](plugin.md)
- [桌面壳目标结构](desktop-shell.md)
- [迁移计划](../migration.md)
