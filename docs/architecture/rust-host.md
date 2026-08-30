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
