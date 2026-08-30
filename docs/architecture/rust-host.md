# Rust Host 目标结构

> 状态：已实施
> 更新时间：2026-08-29

## 目录结构

```text
apps/desktop/src-tauri/src/
├─ lib.rs                         # 组合根：注册 State/commands，启动 app
├─ main.rs
├─ error.rs                       # AppError
│
├─ app/                           # 应用流程驱动
│  ├─ mod.rs
│  ├─ startup.rs
│  ├─ lifecycle.rs
│  └─ control_bridge.rs        # 跨 feature 内部 API 与 ControlBridgeState
│
├─ features/                      # 纵向领域
│  ├─ mod.rs
│  ├─ local_models/
│  │  ├─ mod.rs                   # 领域公共 API
│  │  ├─ types.rs
│  │  ├─ state.rs
│  │  ├─ catalog.rs
│  │  ├─ hardware.rs
│  │  ├─ store.rs
│  │  ├─ download.rs
│  │  └─ llama.rs
│  └─ failsafe/
│     ├─ mod.rs                   # FailsafeState 与 clear
│     ├─ plugin_load_failure.rs   # 失败识别
│     └─ plugin_recovery.rs       # 移除失败插件
│
└─ platform/                      # 横向平台能力
   ├─ mod.rs
   ├─ dsh/
   │  ├─ mod.rs
   │  ├─ types.rs
   │  ├─ state.rs
   │  ├─ home.rs
   │  ├─ process.rs
   │  └─ profile.rs
   ├─ runtime/
   │  ├─ mod.rs
   │  ├─ types.rs
   │  └─ state.rs
   ├─ filesystem/
   │  ├─ mod.rs
   │  ├─ atomic_file.rs          # 跨平台原子文件发布
   │  └─ directory_link.rs       # Unix symlink / Windows junction
   ├─ diagnostics.rs
   └─ locale.rs
```

`platform/filesystem/` 对上提供统一的文件发布与目录链接语义，对下隔离操作系统差异。业务代码不直接
判断 Windows 后删除目标文件，也不直接创建需要提权的 Windows 目录 symlink。

## `HostState` 拆分

现有 `HostState` 混合了 DSH、runtime、Local Models、Control Bridge 和 failsafe 状态。不再保留这个
全局状态包，而是由 `lib.rs` 分别 `manage`：

```text
DshState
RuntimeState
LocalModelsState
ControlBridgeState
FailsafeState
```

Control Bridge 虽然是 Local Models 的边界入口，但它自身的地址、token 和停止信号不应与 llama.cpp
进程状态混在一起。它还承载 Marketplace 这一跨领域入口，因此位于
`app/control_bridge.rs`，并单独使用 `ControlBridgeState`。

`llama_api_key` 归 `LocalModelsState` 中的 llama 服务状态所有，在单次桌面 Host 生命周期内生成一次，
同时供 llama-server 与 DSH 启动流程使用。

## DSH 的位置

现有 `dsh.rs` 按职责拆分：

- DSH 状态、进程启停、Home 路径契约和 profile 管理进入 `platform/dsh/`；
- “先停哪个进程、再启哪个服务”这类跨领域顺序进入 `app/lifecycle.rs`；
- DSH 启动失败的语义识别进入 `features/failsafe/`；
- 用户确认恢复后，由 `app` 驱动 failsafe 与 DSH 重启流程。

这样可以消除现有 `dsh ↔ models` 以及 `dsh ↔ failsafe` 的互相驱动。

## Control Bridge 的位置

Control Bridge 是桌面 Host 内部、受 Bearer token 保护的跨领域入口，不再归属 Local Models feature。
`app/control_bridge.rs` 只负责协议解析与分发：

```text
/v1/state        → app 聚合 Local Models 与 runtime 状态
/v1/models/*     → features/local_models
/v1/llama/*      → features/local_models
/v1/marketplace  → platform/dsh/profile
```

Marketplace 端点只接受固定市场枚举，不接受任意文件路径、patch 文本或 Cordis 条目。

## DSH Home 契约

DSH Home 是 DSH 定义的平台契约，不是 Local DSH 自己发明的路径规则。

- Node/TypeScript 代码必须使用 `@deepseek-ai/dsh-home-paths` 导出的 `dshHomePath()`；
- Node/TypeScript 代码不得自行读取 `DSH_HOME` 并拼接默认路径；
- Rust 无法直接调用 TypeScript 包，因此在 `platform/dsh/home.rs` 保留一份等价实现；
- Rust 的使用方统一调用 `platform::dsh::home`，不在各 feature 中重复实现。

重构不改变 DSH Home 的解析语义。

## Runtime edition 与本地推理能力

发行构建只使用 edition 区分是否包含本地推理能力：

- `runtimeEdition=lite` 表示精简版，不包含 llama.cpp、本地模型下载和本地推理服务；
- `runtimeEdition=full` 表示完整版，包含当前平台唯一支持的 llama.cpp 实现；
- 当前发行矩阵固定为 macOS 使用 Metal、Linux 与 Windows 使用 CUDA，不在 manifest、Bridge 或
  UI 中重复记录 backend；只有未来同一平台同时发布多种实现时才引入新的区分维度；
- Windows x64 只发布精简版与 CUDA 12 版，不再发布 CPU 版；Linux 使用同一 edition 机制发布
  精简版与完整版；
- llama staging、payload、archive、runtime ID 与最终产物名按 edition 隔离；
- 下载缓存与 pnpm 内容寻址缓存可以共享，但同一平台的两个 edition 必须串行构建。

`platform/runtime` 是内置 runtime 能力事实的唯一所有者。payload manifest 使用强类型字段记录
`runtimeEdition`，并在完整版中携带可选的 `localInference` 描述（version 和 entry）；
精简版的 `localInference` 必须为空。外层 archive manifest 必须记录相同 edition，并与 payload
manifest 交叉校验。不得根据操作系统、产物文件名或文件是否偶然存在来推断能力，也不得把 edition
复制到 `LocalModelsState` 或 DSH Settings。

runtime ID 与 archive SHA256 只在 build 阶段计算。桌面 Host 不重新哈希内嵌 archive 或解压文件；
它只比较 build manifest 与安装 marker 中的 `runtimeId`、`archiveSha256`，并做常数时间的 archive
大小、manifest 结构和必要入口检查。应用版本本身不参与 runtime 完整性判断，内容未变化时直接复用。

runtime 需要更新时，安装锁位于应用数据目录、而不是受管理的 `runtime/` 内。Host 在持锁状态下先
清空整个 runtime 目录，再解压到唯一 partial 目录并校验后 rename，避免历史版本累积，也避免更新时
同时占用新旧两份解压空间。当前 runtime 有效时只删除其他遗留目录，不重复解压。

依赖边界保持为：

```text
platform/runtime（能力事实）
  ↑
features/local_models（模型、下载和 llama 业务保护）
  ↑
app/control_bridge（协议分发与状态聚合）
```

`app/startup` 仍只驱动 runtime → profile → Control Bridge → DSH，不加入 llama 启动分支。
DSH 插件加载后由 Local Models reconciliation 根据能力决定是否确保 llama；Rust
`features/local_models/llama` 同时执行服务端硬性能力检查，防止绕过 UI 或插件直接启动。

Windows 对应产物为 `Local DSH_<version>_lite_x86.exe` 与
`Local DSH_<version>_x86.exe`。完整版内置 CUDA 12.4、CPU fallback、cudart 与
cuBLAS，要求 NVIDIA 驱动 551.61 或更高版本。`make build` 在 macOS 默认构建完整版，在 Windows
和 Linux 默认构建精简版；`make build-full` 显式构建完整版，`make build-all` 在 Windows x64 上
按顺序构建两个产物。
