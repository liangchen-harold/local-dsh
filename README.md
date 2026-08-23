<p align="right"><a href="./README.cn.md">简体中文</a></p>

<p align="center">
  <img src="./src-tauri/icon.svg" width="96" height="96" alt="Local DSH" />
</p>

<h1 align="center">Local DSH</h1>

<p align="center">
  A ready-to-run desktop client for local AI agents, built on DeepSeek Harness and llama.cpp.
</p>

<p align="center">
  <a href="https://localdsh.com">Website</a> ·
  <a href="https://localdsh.com/assets/local-dsh_aarch64.dmg">Download for macOS</a> ·
  <a href="./docs/runtime-packaging.md">Documentation</a>
</p>

Local DSH brings the [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) Agent Loop and local GGUF models into one desktop application. Node.js, pnpm, DSH, and llama.cpp are included, so the distributed app does not depend on a system runtime.

> Local DSH is an independently maintained open-source community project. It is not affiliated with, endorsed by, or sponsored by DeepSeek.

![Local DSH](./website/public/assets/screenshot-en-ns.png)

## Highlights

- Run local coding agents with DeepSeek Harness and llama.cpp.
- Download and switch models directly from the DSH settings interface.
- Fall back from Hugging Face to ModelScope when the primary download is unavailable or too slow.
- Keep models, sessions, and inference data in the standard DSH home on your machine.
- Use the upstream DSH plugin ecosystem through the managed desktop profile.

## Download

The current public build supports macOS on Apple silicon. Download the signed and notarized DMG from [localdsh.com](https://localdsh.com).

Models are downloaded on demand and are not included in the application package.

## Development

The repository requires Rust 1.85 or newer, GNU Make, and the platform prerequisites for Tauri 2. Node.js and pnpm are bootstrapped at the versions pinned by the repository.

```bash
git clone https://github.com/liangchen-harold/local-dsh.git
cd local-dsh
make dev
```

Common targets:

```text
make dev       Start the Tauri development app
make check     Run plugin, runtime, and Rust checks
make build     Build the platform release artifacts
```

On macOS, release builds require Developer ID signing and notarization values in `Makefile.local`; see [`Makefile.local.example`](./Makefile.local.example).

Implementation details are documented in [Runtime Packaging](./docs/runtime-packaging.md) and [Local DSH Plugin](./docs/local-model-plugin.md).

## License

Local DSH is licensed under the [Apache License 2.0](./LICENSE). Bundled components remain subject to their respective licenses; see [Third-Party Notices](./THIRD_PARTY_NOTICES.md).
