# 本地模型 DSH 插件

> 状态：已实现
> 更新时间：2026-08-27

本地模型能力以一个双面 DSH 插件 `@local-dsh/local-dsh` 接入，源码位于
`packages/local-dsh`。它与桌面壳放在同一个 pnpm workspace 中发布，不拆成第二个仓库，
也不创建另一套模型配置。

## 组件边界

```text
DSH React Client
  └─ /api/local-models（同源）
       └─ DSH Host 插件
            └─ 随机端口 + Bearer token
                 └─ Tauri Rust 控制桥
                      ├─ catalog / 断点续传 / SHA-256
                      └─ llama-server 进程与健康检查
```

- Client 插件注册 DSH `settings.onboarding` 和 `settings.section`，提供首次运行选择、服务开关、运行
  模型选择、下载与 SHA-256 校验进度，以及当前使用状态。
- Host 插件只开放固定的 model ID 操作，把同源请求转给桌面壳的 loopback 控制桥。
- Rust 是本机能力的唯一所有者；浏览器不能传入下载 URL、目标路径、可执行文件或任意参数。
- 控制桥和 llama.cpp 每次应用启动分别使用随机端口和独立的 256-bit token。地址与 token 只注入
  DSH Host 子进程，不暴露给浏览器 bundle，也不要求用户保存或输入 API Key。

## DSH 标准 profile

桌面端运行 `dsh --profile local-dsh`。profile 位于：

```text
${DSH_HOME:-~/.dsh}/profiles/
├─ local-dsh/
│  ├─ package.json
│  ├─ cordis.patch.yml
│  ├─ pnpm-workspace.yaml
│  └─ node_modules/                       # 仅由 pnpm 管理用户安装的插件
└─ node_modules/
   ├─ @local-dsh/local-dsh/ -> <runtime>/lib/node_modules/@local-dsh/local-dsh/
   ├─ @dsh-fish/hub/ -> <runtime>/lib/node_modules/@dsh-fish/hub/
   └─ dshmarket/ -> <runtime>/lib/node_modules/dshmarket/
```

`package.json` 的 bundle 顺序固定包含 `dsh-base`、`dsh-web-app` 和本插件，同时保留用户添加的其他
bundle。Local DSH、Hub 和 DSHMarket 都是随 runtime 交付的内置 bundle，不属于 profile 的
`dependencies`。启动时 Host 在 profile 父级的 fallback `node_modules` 中原子更新目录链接；DSH 和
Node 通过正常的父级解析规则加载它们。用户通过市场安装的插件才写入 `dependencies` 并由 pnpm
管理。

配置、凭据、会话和模型仍全部使用标准 DSH Home。桌面应用不设置私有 `DSH_HOME`。Local DSH
通过 DSH Settings 服务在 `${DSH_HOME:-~/.dsh}/settings.yaml` 中维护独立命名空间：

```yaml
local-dsh:
  onboardingVersion: 1
  localInference:
    enabled: true
    modelId: qwen3.5-9b-q4-k-m
```

`enabled` 只表示是否运行本机 llama.cpp，`modelId` 只表示它应使用哪个已安装模型；二者与 DSH
的新会话默认 Provider/Model 相互独立。模型资产仍在 `models/`，API Key 等秘密仍由 DSH Credentials
管理，不写进本节。升级时若检测到旧版 `models/local-dsh-selection.json` 且用户尚未保存新设置，插件
会迁移一次以保持原来的本地模型行为，之后不再读取它作为运行依据。

## API

浏览器可访问的同源端点为：

| 方法 | 路径 | 行为 |
| --- | --- | --- |
| GET | `/api/local-models/state` | 返回 catalog、安装/下载进度、Local DSH 设置和 llama.cpp 状态 |
| POST | `/api/local-models/setup` | 保存首次运行的本地或外部模型选择 |
| POST | `/api/local-models/inference` | 开启或关闭本地推理；关闭时立即停止 llama.cpp |
| POST | `/api/local-models/selection` | 保存明确选择的 llama.cpp 运行模型，不从其他已安装模型回退 |
| POST | `/api/local-models/download` | 按固定 model ID 开始或续传下载 |
| POST | `/api/local-models/download/cancel` | 取消指定下载 |
| POST | `/api/local-models/llama/ensure` | 兼容旧客户端：启用本地推理并运行指定模型 |

首次向导先让用户明确选择本地模型或外部模型。选择外部模型会保持本地服务关闭并继续 DSH 自己的
Provider 向导；选择本地模型则在同一个首次向导中完成模型选择、下载和启动，只有 Provider 真正注册
成功后才完成。中途退出时不保存“续办页面”等额外状态，下次仍运行同一套首次向导。首次本地设置
完成时，插件通过 `agentDefaultModel` 把它设为新会话默认模型；之后仅切换服务开关不会改动用户的
DSH 默认模型。

选择“本地模型”本身不会用硬件推荐值预填运行 model ID。首次设置尚无运行模型时，用户点击下载的
模型同时成为明确选择；下载器只负责安装，完成后由 Host 插件重新核对开关与 model ID，再启动服务
并注册 Provider。这样推荐标签只提供建议，不会把用户下载的 2B 模型悄悄替换成推荐的 27B 模型。

服务启动成功后，Host 插件把 loopback endpoint 和内部 `LOCAL_DSH_LLAMA_API_KEY` 凭据引用写入 DSH
`llm-pi-ai` 的 `local-llama` provider；关闭服务时移除该动态 Provider。对应的随机值只在本轮进程环境
中存在，同时通过 llama.cpp 标准的 `LLAMA_API_KEY` 环境变量启用认证；安装记录只描述 GGUF 文件，
不承担 provider 配置职责。

当前 DSH 客户端没有图片输入链路，Provider 只声明 `text` 输入。模型目录不下载 mmproj，Rust Host
也不向 llama.cpp 传入多模态 projector；以后启用视觉能力时需要三层同时恢复，不能只改 Provider 文案。

模型的理论上下文不作为列表属性展示。catalog 中的硬件矩阵按精确 GGUF 制品和平台后端保存运行
profile：macOS/Metal 以统一内存容量选择模型专属的 `contextWindow`；Windows/CUDA 和
Linux/CUDA 保留独立矩阵，完成实测前保持 unknown。Rust Host 使用 profile 启动单槽
llama.cpp；缺少 profile 时不传 `--ctx-size`，回退到 `--fit on`。服务就绪后仍从 `/props` 读取
实际生效的 `n_ctx`，作为 DSH provider 的 `contextWindow`，插件模型列表不把这个内部运行参数
呈现为模型固有属性。

## 构建与验证

```sh
make plugin          # TypeScript 检查并构建 Host/Client bundle
make runtime-check   # 在隔离 DSH_HOME 中验证 profile 能解析插件
make check           # 插件、runtime 和 Rust 的完整静态/smoke 检查
make dev             # 使用 staged runtime 启动，并监听插件源码热更新 Host/Client
```

`make dev` 启动后会监听插件的 `src/` 和 `scripts/`。debug 启动会让 profile fallback 中整个受管插件
目录临时链接到仓库目录；每次构建成功，Host 由一个只观察该目录的 DSH HMR overlay 重载，Client
由 DSH 自带的 client HMR 重载。这样既保留裸包名及标准 Node 包解析，又让 Host 的真实模块路径
处于 `node_modules` 之外——DSH Host HMR 会主动排除 `node_modules`，简单复制文件并不能使 Host
热更新。这个循环不重新组装约 100 MiB 的 runtime，也不重启 Tauri 或 DSH；构建失败时保留上一次
可工作的 bundle，并继续等待下一次修改。

未设置开发环境的应用下次启动会将链接恢复到内置 runtime，所以开发状态不会进入发行行为。Windows
创建目录链接需要启用“开发人员模式”或以具备符号链接权限的账户运行。

项目级开发流程属于根 `Makefile`。`Makefile.local` 只放代理、镜像、目标平台等未提交的机器本地
差异，不再重复定义插件 stamp 或构建规则。发行构建不会传入上述 HMR overlay 或开发目录。

真实启动验证还应请求 `/api/local-models/state` 并确认插件 client.js 返回 200。模型文件体积较大，
普通代码检查不会自动触发模型下载。

焦点管理：所有由 Local DSH 插件实现的弹窗和设置面板，初始焦点必须落在 `dialog[tabindex=-1]` 或 `role="dialog"[tabindex=-1]` 容器，禁止在打开或步骤切换时主动聚焦首个操作控件；仅在用户以 Tab 或方向键导航时显示 `:focus-visible` 焦点。
