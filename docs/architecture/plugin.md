# DSH 插件（TypeScript）目标结构

> 状态：已实施
> 更新时间：2026-08-29

`packages/local-dsh/src/index.ts` 同时承担设置、Provider、市场、向导、HTTP API 与启动组装；
`src/client/` 下的 React 组件也是按页面平铺。V2 将 Node 与 React 代码一起按领域归类。

## 目录结构

```text
packages/local-dsh/src/
├─ index.ts                         # Node 插件组合根
├─ client/
│  └─ index.tsx                # React 组合根
│
├─ app/                             # 插件与界面的注册流程
│  ├─ setup.ts                      # Node 组合根：注册顺序与跨 feature 初始化
│  ├─ api.ts                        # 跨领域 HTTP 路由与状态聚合（不实现领域细节）
│  ├─ migration.ts                  # 跨领域设置迁移流程
│  ├─ settings.ts                   # 聚合 Settings Schema（各 feature 字段组装）
│  ├─ types.ts                      # 聚合 Settings 类型（各 feature 只持有自己的类型）
│  └─ client/
│     ├─ setupClient.tsx
│     └─ LocalDshSection.tsx
│
├─ features/
│  ├─ local-models/
│  │  ├─ types.ts
│  │  ├─ settings.ts
│  │  ├─ provider.ts
│  │  ├─ api.ts
│  │  └─ client/
│  │     └─ LocalModelsSection.tsx
│  ├─ onboarding/
│  │  ├─ types.ts
│  │  ├─ settings.ts
│  │  └─ client/
│  │     └─ LocalModelOnboarding.tsx
│  ├─ marketplace/
│  │  ├─ types.ts
│  │  ├─ settings.ts
│  │  └─ client/
│  │     ├─ MarketplaceOptions.tsx
│  │     └─ MarketplaceSection.tsx
│  ├─ about/
│  │  ├─ types.ts                  # 版本信息类型
│  │  ├─ licenseDetails.ts
│  │  └─ client/
│  │     └─ AboutSection.tsx
│  └─ diagnostics/
│     └─ logExport.ts
│
└─ platform/
   ├─ dsh/
   │  └─ settings.ts            # DSH Settings 能力
   ├─ control-bridge/
   │  ├─ client.ts              # Node 访问 Rust loopback API
   │  └─ types.ts               # Rust/TS 边界契约
   └─ client/
      ├─ api.ts                 # React 访问插件同源 API 的通用请求层
      ├─ dialog.ts              # DSH 设置内二级对话框的 Escape 隔离
      ├─ locale.ts              # 跨 feature 的语言注册与类型
      ├─ styles.ts              # 全局样式组装
      └─ tauri.ts               # 外链打开和客户端错误上报
```

实施时以真实依赖为准：只有一个小类型时可以留在功能文件内，不强制创建 `types.ts`；只有一处使用的
DSH 官方函数也可直接在对应 feature 中调用，不为了目录对称增加一行转发文件。

## TS 侧领域边界

- `local-models`：管理 Local DSH Provider、本地模型设置和与 Rust Bridge 的 Local Models API；
- `marketplace`：管理市场选择和市场 UI，通过 Rust 接口应用 patch；
- `onboarding`：管理向导步骤、步骤状态和用户选择；
- `about`：管理版本与开源许可信息展示；
- `diagnostics`：管理用户可见的日志导出功能。

向导流程涉及多个 feature。步骤状态和界面属于 `onboarding`，真正的模型下载与市场配置分别由对应
feature 完成，跨 feature 的提交顺序、向导注册和初始化由 TS `app` 驱动。

内置 runtime 的 `lite | full` edition 属于 Rust `platform/runtime` 的只读事实，经 Control Bridge
协议投影到插件；插件统一由 edition 判断是否提供本地推理，不建立重复的 capability 字段：

- `platform/control-bridge` 只定义并解析跨语言契约；
- `features/local-models` 根据能力决定 Provider reconciliation、本地服务操作和设置页展示；
- `app/api` 聚合公开状态，并负责精简版首次向导跳过本地模型步骤等跨 feature 流程；
- `features/onboarding` 只展示 app 给出的可选路径，不直接读取 runtime、不驱动 Local Models；
- 精简版不得依赖隐藏 UI 保证安全，Rust Local Models 接口仍需拒绝下载和 llama 启动操作。

edition 不进入 DSH Settings。精简版与完整版共用数据目录时，Local Models reconciliation 负责关闭
遗留的本地推理设置并移除旧 Provider，避免切换版本后意外恢复本地服务。精简版的未完成首次向导
由 `app` 在返回状态前直接推进到 Marketplace，界面不渲染模型模式选择、本地模型页或缺少能力提示。

## 现有客户端公共代码的归属

现有 `client/api.ts` 同时包含 Local Models、Onboarding、Marketplace 和 About 的类型。拆分后：

- 通用 `request()` 和 `RequestError` 进入 `platform/client/api.ts`；
- 模型、向导、市场和版本类型分别回到对应 feature；
- `client/locale.ts` 和 `client/styles.ts` 进入 `platform/client/`，作为多个 feature 共用的客户端能力；
- `client/index.tsx` 中的 Tauri 外链打开、未捕获错误和 Promise rejection 上报进入
  `platform/client/tauri.ts`；
- `client/index.tsx` 最终只保留组合根职责，调用 `app/client/setupClient.tsx`。

## Marketplace patch 所有权

Marketplace patch 只保留 Rust 一份实现：

- `platform/dsh/profile` 负责定位 `cordis.patch.yml`、维护 managed markers、生成条目并原子写入；
- 桌面 Host 在首次启动前确保 managed block 存在，缺失时创建“所有市场均禁用”的安全默认值；
- 已有 managed block 在启动准备阶段原样保留，不覆盖用户上次选择；
- `features/marketplace` 只负责 UI、用户选择与 DSH Settings，通过 Control Bridge 传入固定市场枚举；
- TS 不直接读写 patch，不包含 markers、Cordis 条目格式或原子写入实现；
- 插件加载时使用 DSH Settings 中的值调用 Rust 接口完成对齐；用户修改后同样调用该接口。

目标调用链：

```text
TS features/marketplace
  → TS platform/control-bridge
  → POST /v1/marketplace
  → Rust app/control_bridge
  → Rust platform/dsh/profile::set_marketplace
```

移除 TS patch 写入后，如果 `@deepseek-ai/dsh-home-paths` 在插件中已无其他使用方，同步删除该直接依赖。
