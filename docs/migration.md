# 架构迁移计划

> 状态：已完成（2026-08-29，Phase 0–8 全部通过）
>
> 更新时间：2026-08-29

本文档为历史记录。有效决策已合并进 [`docs/architecture/`](architecture/README.md)；
迁移完成后的目录与调用链以真实代码和架构文档为准。

## 目标

将 Local DSH 桌面端迁移到 [`app / features / platform`](architecture/README.md) 三层架构，
同时覆盖 Rust Host、DSH Node/React 插件和 Tauri 桌面壳。

迁移完成后：

- `app` 只驱动跨领域流程；
- `features` 按纵向领域组织；
- `platform` 提供 DSH、runtime 和桌面端横向能力；
- Rust 与 TypeScript 中不再存在重复的 Marketplace patch 实现；
- 不再存在包含全部子系统状态的 `HostState`；
- 入口文件只保留组合和注册职责。

目标结构分别见：

- [Rust Host](architecture/rust-host.md)
- [DSH 插件](architecture/plugin.md)
- [桌面壳](architecture/desktop-shell.md)

## 执行原则

1. 每个 Phase 必须独立可编译、可测试、可回滚。
2. 机械移动与行为修改不放在同一个 Phase。
3. 临时 facade 只用于缩小单次改动，必须在计划指定的后续 Phase 删除。
4. 不修改 DSH 源码或生成文件，不用 DSH patch 解决 Local DSH 的模块边界。
5. 不创建为了对称而存在的空目录或一行转发包装。
6. 不跨语言生成类型；Rust 与 TypeScript 各自定义边界类型，通过契约测试保证一致。
7. 未明确列为迁移任务的交互、文案、磁盘格式和运行策略保持不变。

## 不变契约

整个迁移期间必须保持：

- DSH 使用标准 `local-dsh` profile；
- Node/TypeScript 如需 DSH Home 路径，只使用 DSH 官方 `dshHomePath()`；
- Rust 通过唯一模块保持与 DSH Home 相同的解析语义；
- 启动顺序为：runtime → profile → Control Bridge → DSH → 插件读取 DSH Settings
  → 确保 llama.cpp → 注册 Provider；
- 本地推理关闭、模型未安装或未选择时，DSH 仍可正常打开设置和向导；
- 公开 `/api/local-models/*`、Tauri commands 和 events 保持兼容；
- installation.json、selection.json、llama lease 和模型目录格式保持不变；
- 现有 `LOCAL_DSH_CONTROL_*`、`LOCAL_DSH_LLAMA_API_KEY` 和 `LLAMA_API_KEY` 名称保持不变；
- 开发 HMR 不重启 Tauri、DSH 或 llama.cpp；
- 桌面应用退出时清理它创建的 DSH、llama.cpp 和 Control Bridge。

Marketplace patch 是本次唯一明确的跨语言所有权调整：对外行为不变，实现收口到 Rust。

## 当前基线

| 位置 | 现状 | 主要问题 |
| --- | --- | --- |
| `src-tauri/src/models.rs` | 2057 行 | catalog、hardware、store、download、llama 混在一个文件 |
| `src-tauri/src/dsh.rs` | 788 行 | DSH 进程、profile、应用编排、failsafe 和全局停止混合 |
| `src-tauri/src/control.rs` | 242 行 | Bridge 位于根目录，即将同时服务 Local Models 和 Marketplace |
| `HostState` | 一个全局 State | 同时持有 DSH、runtime、failsafe、下载、llama 和 Bridge |
| `packages/local-dsh/src/index.ts` | 708 行 | 设置、Provider、向导、Marketplace、Bridge 和 API 混合 |
| `packages/local-dsh/src/client/api.ts` | 91 行 | 通用请求和多个 feature 类型混合 |
| `packages/local-dsh/src/client/index.tsx` | 97 行 | 组合根中包含 Tauri 外链和错误上报实现 |
| `apps/desktop/src/main.js` | 197 行 | 当前仍可作为轻量 app 驱动，不强制拆目录 |

基线依赖问题：

```text
dsh ↔ models
dsh ↔ failsafe
models → dsh::HostState
locale → models::dsh_home
llama → control_bridge.llama_api_key
```

Marketplace 当前由 Rust 创建 managed block，TypeScript 维护同样的 markers 并直接改写文件。

## Phase 0 — 锁定基线

目的：确保后续结构迁移能够区分“代码移动”与“行为退化”。

任务：

1. 运行并记录 `make check` 与 Rust `cargo test` 基线。
2. 确认现有 catalog、hardware matrix、下载校验、llama 幂等性与 failsafe 解析测试可独立运行。
3. 为缺失的 Marketplace patch 行为增加表征测试：
   - 文件不存在时创建全禁用 block；
   - 已有 managed block 保留；
   - managed block 之外的用户内容保留。
4. 手动验证一次正常启动、一次 DSH 插件加载失败恢复、一次正常退出。

验收：

- 所有基线命令通过；
- 本 Phase 只允许增加测试或测试工具，不调整目录和生产行为。

## Phase 1 — 机械拆分 Rust Local Models

目的：将 `models.rs` 变成可理解的领域内部结构，不改变函数签名与运行行为。

任务：

1. 建立 `features/local_models/`。
2. 按 `types / catalog / hardware / store / download / llama` 迁移代码和单元测试。
3. `mod.rs` 只再导出已有跨模块 API，不把所有内部函数改成 `pub`。
4. 保留临时顶层 `models.rs` facade，让现有 `control / dsh / locale` 调用方继续编译。
5. 不在本 Phase 拆 `HostState`、移动 Control Bridge 或修改 Marketplace。

验收：

- `models.rs` 只剩临时再导出；
- 迁移前后所有单元测试数量和结果一致；
- `make check` 和 Rust `cargo test` 通过；
- `make dev` 可启动并展示原有模型状态。

## Phase 2 — 拆分全局 State

目的：让可变状态跟随所有者，消除 Local Models 对 `dsh::HostState` 的依赖。

任务：

1. 拆分并由 `lib.rs` 分别 `manage`：
   - `DshState`；
   - `RuntimeState`；
   - `LocalModelsState`；
   - `ControlBridgeState`；
   - `FailsafeState`。
2. 下载任务、进度、llama 进程、租约和状态进入 `LocalModelsState`。
3. `llama_api_key` 从 `ControlBridge` 移入 Local Models 中的 llama 状态，在单次 Host 生命周期内只生成一次。
4. Control Bridge 只保留 URL、Bearer token、server handle 和停止信号。
5. 替换所有 `app.state::<HostState>()` 使用。
6. 删除 `HostState` 与 Phase 1 的临时 `models.rs` facade。

验收：

- `rg "HostState|crate::models" apps/desktop/src-tauri/src` 无旧所有权依赖；
- 重复调用 DSH 启动和 llama `ensure(model_id)` 不会产生重复进程；
- 切换模型时仅停止旧 llama.cpp，不影响 DSH 和 Bridge；
- 全部自动验证通过。

## Phase 3 — 建立 Rust Platform

目的：先将横向能力从根目录和 Local Models 中移出，不同时重写启动流程。

任务：

1. 建立 `platform/`。
2. `runtime.rs` 进入 `platform/runtime/`，`RuntimeState` 与其类型同模块管理。
3. `diagnostics.rs` 和 `locale.rs` 进入 `platform/`。
4. DSH Home 等价实现进入 `platform/dsh/home.rs`，Rust 其他位置不再解析该路径。
5. profile 的 package.json、受管 bundle 链接、workspace 和 patch bootstrap 进入
   `platform/dsh/profile.rs`。
6. 本 Phase 保留现有启动调用顺序，只更新 import 与所有权。

验收：

- `features` 不再拥有 DSH Home、runtime 安装或 profile 读写实现；
- Node/TypeScript 仍不直接解析 `DSH_HOME`；
- 自定义 `DSH_HOME` 和默认 Home 下的 profile、模型和语言设置均保持原行为；
- 全部自动验证通过。

## Phase 4 — 建立 App 并拆分 DSH 生命周期

目的：让 `app` 驱动启动、重启、失败恢复和退出，DSH 只保留平台能力。

任务：

1. 建立 `app/startup.rs` 和 `app/lifecycle.rs`。
2. 将 `dsh.rs` 拆为 `platform/dsh/types.rs`、`state.rs`、`process.rs` 与已有 `profile.rs`。
3. `platform/dsh/process` 只返回中性的启动结果和失败信息，不 import failsafe 或 Local Models。
4. `app/startup` 保持已确认顺序：runtime → profile → Bridge → DSH；Local Models 由 DSH 插件读取
   Settings 后调用 Bridge 自动启动。
5. DSH 失败后，`app` 将中性错误交给 `features/failsafe` 识别；用户确认后再由 `app`
   驱动插件移除和 DSH 重启。
6. `stop_all` 进入 `app/lifecycle`，按明确顺序取消下载、停止 DSH、停止 llama.cpp、
   停止 Control Bridge。
7. `lib.rs` 只保留 State 注册、Tauri commands/menu 组合和 app 入口调用。

验收：

- `platform` 不 import `features` 或 `app`；
- `features` 之间不直接驱动完整启动/关闭流程；
- DSH 启动失败仍能区分可恢复插件错误与未识别错误；
- 重启 DSH 不重复启动 llama.cpp；
- 关闭主窗口后不遗留 DSH、llama.cpp 或 Bridge 进程/线程；
- 全部自动验证通过。

## Phase 5 — Marketplace patch 收口到 Rust

目的：消除 Rust/TypeScript 两份 markers、patch 格式和文件写入实现。

任务：

1. 将 `control.rs` 移入 `app/control_bridge.rs`；保留现有 `/v1/state`、`/v1/models/*` 和
   `/v1/llama/*` 行为。
2. 在 `platform/dsh/profile` 中定义固定 Marketplace 枚举（`none`、`dshmarket`、`dsh-fish`）和唯一
   `set_marketplace` 实现。界面可以隐藏尚未开放的选项，但协议枚举必须向后兼容已有设置。
3. 新增受现有 Bearer token 保护的 `POST /v1/marketplace`；请求只接受固定枚举，不接受
   路径、patch 文本或 Cordis 条目。
4. Rust 启动 bootstrap 在 block 缺失时创建“全禁用”默认值，已存在时保留当前值。
5. TS `features/marketplace` 仍以 DSH Settings 为用户选择的事实来源，并把 patch 视为由该设置
   派生的运行配置。
6. 用户修改与插件加载时，TS 均通过 `platform/control-bridge` 调用 Rust 完成对齐；
   写入失败时返回可见错误，下次插件加载继续重试。
7. 删除 TS 中的 `readFile / writeFile / rename`、markers、patch 生成和原子替换。
8. 确认无其他调用方后，删除插件对 `@deepseek-ai/dsh-home-paths` 的直接依赖。

验收：

- `rg "MARKETPLACE_PATCH|marketplacePatch|dshHomePath" packages/local-dsh/src` 无 Marketplace 文件写入实现；
- `packages/local-dsh/src/features/marketplace/` 不 import `node:fs`；
- 首次启动能生成安全默认 block；
- `none`、`dshmarket` 和 `dsh-fish` 均能精确改写；
- managed block 外的用户 patch 内容不变；
- 非法枚举、未授权请求和文件写入失败都返回明确错误；
- 现有 `/api/local-models/marketplace` 和向导交互保持不变；
- 全部自动验证通过。

## Phase 6 — 拆分 DSH 插件 Node 侧

目的：使 `index.ts` 回归组合根，服务端逻辑按领域组织。

任务：

1. 建立 TS `app / features / platform`。
2. 将 Local Models 的 types、settings、Provider 和同源 API 进入 `features/local-models/`。
3. 将向导步骤与状态进入 `features/onboarding/`。
4. 将市场选择和对 Rust 接口的调用进入 `features/marketplace/`。
5. 将日志导出进入 `features/diagnostics/`。
6. DSH Settings 和 Rust Bridge 客户端分别进入 `platform/dsh/` 和 `platform/control-bridge/`。
7. `app/setup.ts` 只组装注册顺序和跨 feature 的向导提交流程。
8. `index.ts` 只声明插件入口并调用 app。

验收：

- 现有同源 API 路径、状态字段、Provider ID 和 Settings namespace 不变；
- 向导的上一步、下一步、下载、完成与 Marketplace 保存行为不变；
- `index.ts` 不再包含 patch、Provider、下载轮询或 HTTP 分支的具体实现；
- 插件 typecheck 与 Host bundle 构建通过；
- `make dev` HMR 只重载对应 Host 插件，不启动第二个 llama.cpp。

## Phase 7 — 拆分 DSH 插件 React 侧

目的：让 UI、客户端类型和共用平台能力也遵守同一领域边界。

任务：

1. `LocalModelsSection`、`LocalModelOnboarding`、Marketplace 组件和 About 分别进入对应
   feature 的 `client/`。
2. 将 `client/api.ts` 中的领域类型拆回各 feature；通用 `request()` 和 `RequestError` 进入
   `platform/client/api.ts`。
3. 将 locale 注册、全局样式组装和 Tauri 外链/错误上报进入 `platform/client/`。
4. `app/client` 只负责设置 Tab、向导插槽与各 feature 界面的组装。
5. `client/index.tsx` 只保留 DSH Client 入口与 app 调用。

验收：

- 中英文切换、Tab、向导、模型下载、Marketplace、About 和外链打开均保持原行为；
- 弹窗和设置面板初始不聚焦首个操作控件，键盘导航仍显示 `:focus-visible`；
- `client/api.ts` 不再是多领域类型仓库；
- Client bundle、typecheck 和 `make dev` HMR 通过。

## Phase 8 — 桌面壳与最终收尾

目的：验证桌面壳的现有边界，删除迁移过渡物。

任务：

1. 保留现有 `features/failsafe/`；只有 Tauri invoke/event/window 适配确实出现多个调用方时，
   才提取 `platform/tauri.js`。
2. `main.js` 只保留桌面壳启动与状态编排；当前职责已经清晰时不为形式对称拆目录。
3. 删除临时 facade、旧文件、旧 import、未使用依赖和迁移兼容代码。
4. 确认顶层 Rust/TS 入口不包含具体领域实现。
5. 将架构文档状态从“待实施”更新为“已实施”，核对目录树与真实代码。

验收：

- 代码依赖方向与架构总览一致；
- 没有 `HostState`、顶层 `models.rs / dsh.rs / control.rs` 或临时再导出；
- 全部自动与手动验证通过；
- 发行构建的 runtime、签名和产物内容不因源码重组发生非预期变化。

## 每阶段验证命令

`make check` 已包含插件 typecheck/build、runtime smoke、Rust `cargo fmt --check`、
`cargo clippy --all-targets -- -D warnings`、`cargo check` 与 `cargo test`：

```bash
make check
```

Phase 6 和 Phase 7 额外执行：

```bash
pnpm --filter @local-dsh/local-dsh check
```

Phase 1 之后每个影响启动、State、Bridge 或 TS 插件的阶段都需要手动运行 `make dev`。

## 最终手动验收清单

- 空 DSH Home 首次启动，可选外部模型并完成向导；
- 空 DSH Home 首次启动，可下载本地模型、自动启动 llama.cpp 并注册 Provider；
- 已安装且启用的模型在下次启动时由 DSH 插件自动恢复；
- 未安装、未选择或本地推理关闭时，DSH 仍可进入设置；
- DSH 重启和开发 HMR 不创建第二个 llama.cpp；
- 模型切换停止旧实例并且只保留新实例；
- Marketplace 保存由 Rust 改写 patch，重新加载后生效；
- 可恢复插件失败能弹出移除确认，未识别失败能生成含 profile 上下文的 Issue；
- 自定义 `DSH_HOME` 与默认 Home 都使用同一标准解析语义；
- 关闭主窗口后不遗留 DSH、llama.cpp 和桌面 Host 子进程；
- release 构建仍生成当前平台的原有应用产物。

## 计划完成条件

只有同时满足以下条件，才可将本计划标记为完成：

1. Phase 0–8 全部通过；
2. 架构文档与实际目录、所有权和调用链一致；
3. 所有公开 API、用户数据与发行产物保持兼容；
4. 不存在未记录的过渡包装、重复实现或循环依赖。

完成后，本文档不再作为长期架构契约；将有效决策合并回 `docs/architecture/`，然后删除或归档本迁移计划。
