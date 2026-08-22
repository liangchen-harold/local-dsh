# 本地模型 DSH 插件

> 状态：已实现
> 更新时间：2026-08-22

本地模型能力以一个双面 DSH 插件 `@local-dsh/dsh-local-model` 接入，源码位于
`packages/dsh-local-model`。它与桌面壳放在同一个 pnpm workspace 中发布，不拆成第二个仓库，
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

- Client 插件注册 DSH `settings.section`，显示模型下载、进度、启动和停止状态。
- Host 插件只开放固定的 model ID 操作，把同源请求转给桌面壳的 loopback 控制桥。
- Rust 是本机能力的唯一所有者；浏览器不能传入下载 URL、目标路径、可执行文件或任意参数。
- 控制桥和 llama.cpp 每次应用启动分别使用随机端口和独立的 256-bit token。地址与 token 只注入
  DSH Host 子进程，不暴露给浏览器 bundle，也不要求用户保存或输入 API Key。

## DSH 标准 profile

桌面端运行 `dsh --profile local-dsh`。profile 位于：

```text
${DSH_HOME:-~/.dsh}/profiles/local-dsh/
├─ package.json
├─ cordis.patch.yml
├─ pnpm-workspace.yaml
└─ node_modules/@local-dsh/dsh-local-model/
```

`package.json` 的 bundle 顺序固定包含 `dsh-base`、`dsh-web-app` 和本插件，同时保留用户添加的其他
bundle。插件在构建时进入内置 runtime，启动时按 runtime ID 原子部署到 profile 的标准
`node_modules`。这是 Node ESM 的正常包解析结构，Windows 不需要创建符号链接，也不会把整棵 DSH
依赖复制到 profile。

配置、凭据、会话和模型仍全部使用标准 DSH Home。桌面应用不设置私有 `DSH_HOME`。

## API

浏览器可访问的同源端点为：

| 方法 | 路径 | 行为 |
| --- | --- | --- |
| GET | `/api/local-models/state` | 返回 catalog、安装/下载进度和 llama.cpp 状态 |
| POST | `/api/local-models/download` | 按固定 model ID 开始或续传下载 |
| POST | `/api/local-models/download/cancel` | 取消指定下载 |
| POST | `/api/local-models/llama/start` | 校验模型、启动服务并切换 DSH 默认模型 |
| POST | `/api/local-models/llama/stop` | 停止桌面端创建的 llama.cpp 服务 |

启动成功后，Host 插件把 loopback endpoint 和内部 `LOCAL_DSH_LLAMA_API_KEY` 凭据引用写入 DSH
`llm-pi-ai` 的 `local-llama` provider，并通过 `agentDefaultModel` 保存选中的 alias。对应的随机值只在
本轮进程环境中存在，同时通过 llama.cpp 标准的 `LLAMA_API_KEY` 环境变量启用认证；安装记录只描述
GGUF 文件，不承担 provider 配置职责。

上下文长度也不写死在 catalog 或插件中。Rust Host 不传 `--ctx-size`，由 llama.cpp 读取 GGUF 的
原生上下文元数据，并启用 `--fit on` 按设备可用内存自动适配；服务就绪后再从 `/props` 读取实际
生效的 `n_ctx`，作为 DSH provider 的 `contextWindow`。因此 DSH 的会话限制始终和当前 llama.cpp
实例一致，而不是模型理论值或固定的 32K。

## 构建与验证

```sh
make plugin          # TypeScript 检查并构建 Host/Client bundle
make runtime-check   # 在隔离 DSH_HOME 中验证 profile 能解析插件
make check           # 插件、runtime 和 Rust 的完整静态/smoke 检查
make dev             # 使用与发行包相同的 staged runtime 启动
```

真实启动验证还应请求 `/api/local-models/state` 并确认插件 client.js 返回 200。模型文件体积较大，
普通代码检查不会自动触发模型下载。
