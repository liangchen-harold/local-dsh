<p align="right"><a href="./README.md">English</a></p>

<p align="center">
  <img src="./src-tauri/icon.svg" width="96" height="96" alt="Local DSH" />
</p>

<h1 align="center">Local DSH</h1>

<p align="center">
  基于 DeepSeek Harness 与 llama.cpp 构建，下载即用的本地 AI Agent 桌面客户端。
</p>

<p align="center">
  <a href="https://localdsh.com">官方网站</a> ·
  <a href="https://localdsh.com/assets/local-dsh_aarch64.dmg">下载 macOS 版</a> ·
  <a href="./docs/runtime-packaging.md">项目文档</a>
</p>

Local DSH 将 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) Agent Loop 与本地 GGUF 模型整合到一个桌面应用中。发行包内置 Node.js、pnpm、DSH 和 llama.cpp，不依赖系统运行环境。

> Local DSH 是由社区独立维护的开源项目，非 DeepSeek 官方产品，与 DeepSeek 无隶属、背书或赞助关系。

![Local DSH](./website/public/assets/screenshot-cn-ns.png)

## 主要特性

- 使用 DeepSeek Harness 和 llama.cpp 运行本地 Coding Agent。
- 直接在 DSH 设置界面下载和切换模型。
- Hugging Face 不可用或速度过慢时自动切换至 ModelScope。
- 模型、会话与推理数据保存在本机标准 DSH Home 中。
- 通过桌面端受管 Profile 使用原版 DSH 插件生态。

## 下载

当前公开版本支持 Apple 芯片 Mac。可从 [localdsh.com](https://localdsh.com) 下载已经签名并公证的 DMG。

模型按需下载，不包含在应用安装包中。

## 开发

开发环境需要 Rust 1.85 或更高版本、GNU Make，以及 Tauri 2 对应平台的编译环境。Node.js 和 pnpm 会按照仓库锁定的版本自动准备。

```bash
git clone https://github.com/liangchen-harold/local-dsh.git
cd local-dsh
make dev
```

常用目标：

```text
make dev       启动 Tauri 开发应用
make check     检查插件、运行时与 Rust 代码
make build     构建当前平台的发行产物
```

macOS 发行构建需要在 `Makefile.local` 中配置 Developer ID 签名与公证参数，参考 [`Makefile.local.example`](./Makefile.local.example)。

实现细节见[运行时打包设计](./docs/runtime-packaging.md)和 [Local DSH 插件设计](./docs/local-model-plugin.md)。

## 许可证

Local DSH 使用 [Apache License 2.0](./LICENSE) 开源。内置组件继续遵循各自许可证，详见[第三方声明](./THIRD_PARTY_NOTICES.md)。
