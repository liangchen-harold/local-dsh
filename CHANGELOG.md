# Changelog

## [0.1.2] - 2026-08-29

15 commits since `v0.1.1` (2026-08-24), covering the desktop first-run flow, local inference, bundled plugin marketplaces, the website blog, and SEO.

### Features

- **feat(desktop): add first-run local inference setup** — new onboarding step that guides users through local llama.cpp inference setup
  ([445b4a6](https://github.com/liangchen-harold/local-dsh/commit/445b4a6))
- **feat(desktop): add bundled plugin marketplaces** — marketplaces are bundled with the release package instead of depending on external configuration
  ([55e1a00](https://github.com/liangchen-harold/local-dsh/commit/55e1a00))
- **feat(desktop): refine first-run setup flow** — improved onboarding experience (model guide, marketplace selection, etc.)
  ([26c72b8](https://github.com/liangchen-harold/local-dsh/commit/26c72b8))
- **feat(desktop): update bundled plugin marketplace** — updated the bundled marketplace configuration
  ([27f9531](https://github.com/liangchen-harold/local-dsh/commit/27f9531))
- **feat(desktop): recover from plugin startup failures** — the app now recovers automatically when a plugin fails to start instead of getting stuck
  ([7f2a496](https://github.com/liangchen-harold/local-dsh/commit/7f2a496))
- **feat(local-dsh): mirror app logs to console output** — a Cordis LoggerService exporter mirrors the whole app log stream to stdout/stderr; the desktop host persists it to `logs/dsh.log` (Debug lines are filtered by default)
  ([6db6853](https://github.com/liangchen-harold/local-dsh/commit/6db6853))
- **feat(website): add Astro blog** — the website now ships an Astro-based blog, including an in-depth DeepSeek Harness article
  ([329fc31](https://github.com/liangchen-harold/local-dsh/commit/329fc31))
- **feat(website): expand desktop SEO metadata** — richer SEO metadata on the website
  ([bdb3883](https://github.com/liangchen-harold/local-dsh/commit/bdb3883))

### Bug Fixes

- **fix(website): restore production analytics** — fixed the production Umami analytics configuration
  ([d73c7e0](https://github.com/liangchen-harold/local-dsh/commit/d73c7e0))
- **fix(website): restore sitemap URL and update blog post** — restored the sitemap URL and updated the blog post
  ([dac1a5b](https://github.com/liangchen-harold/local-dsh/commit/dac1a5b))
- **fix(desktop): open plugin links externally** — plugin links now open in the system browser
  ([33ffd08](https://github.com/liangchen-harold/local-dsh/commit/33ffd08))
- **fix(local-dsh): resolve DSH home through dsh-home-paths** — DSH home is now resolved via the unified `@deepseek-ai/dsh-home-paths` module, fixing the `DSH_HOME is unavailable` error during the onboarding marketplace step in packaged desktop runs where the host does not export `DSH_HOME`
  ([45e7d16](https://github.com/liangchen-harold/local-dsh/commit/45e7d16))

### Documentation

- **docs: update bilingual project readme** — updated the bilingual project README
  ([2d29015](https://github.com/liangchen-harold/local-dsh/commit/2d29015))
- **docs(website): complete DeepSeek Harness blog post** — completed the DeepSeek Harness blog article
  ([a613728](https://github.com/liangchen-harold/local-dsh/commit/a613728))

---

## [0.1.1] - 2026-08-24

First public release: a signed and notarized macOS (Apple silicon) DMG bundling Node.js, pnpm, DSH, and llama.cpp.

---

# 更新日志

## [0.1.2] - 2026年8月29日

自 `v0.1.1`（2026年8月24日）以来的 15 个提交，涵盖桌面端首次运行流程、本地推理、内置插件市场、官网博客与 SEO。

### 新功能

- **桌面端：新增首次运行本地推理引导** — 首次运行新增本地 llama.cpp 推理设置引导
  （[445b4a6](https://github.com/liangchen-harold/local-dsh/commit/445b4a6)）
- **桌面端：新增内置插件市场** — 插件市场随发行包内置，不再依赖外部配置
  （[55e1a00](https://github.com/liangchen-harold/local-dsh/commit/55e1a00)）
- **桌面端：优化首次运行设置流程** — 改进首次运行体验（模型引导、市场选择等）
  （[26c72b8](https://github.com/liangchen-harold/local-dsh/commit/26c72b8)）
- **桌面端：更新内置插件市场** — 更新内置插件市场配置
  （[27f9531](https://github.com/liangchen-harold/local-dsh/commit/27f9531)）
- **桌面端：插件启动失败时自动恢复** — 插件启动失败时应用自动恢复，不再卡死
  （[7f2a496](https://github.com/liangchen-harold/local-dsh/commit/7f2a496)）
- **本地端：将应用日志镜像到控制台** — 通过 Cordis LoggerService 导出器将全应用日志镜像到标准输出，桌面端持久化到 `logs/dsh.log`（默认过滤 Debug 日志）
  （[6db6853](https://github.com/liangchen-harold/local-dsh/commit/6db6853)）
- **官网：新增 Astro 博客** — 官网新增基于 Astro 的博客，含 DeepSeek Harness 深度解读文章
  （[329fc31](https://github.com/liangchen-harold/local-dsh/commit/329fc31)）
- **官网：扩展桌面端 SEO 元数据** — 官网补充更丰富的 SEO 元数据
  （[bdb3883](https://github.com/liangchen-harold/local-dsh/commit/bdb3883)）

### 问题修复

- **官网：恢复生产环境统计** — 修复生产环境 Umami 统计配置
  （[d73c7e0](https://github.com/liangchen-harold/local-dsh/commit/d73c7e0)）
- **官网：恢复 sitemap URL 并更新博客文章** — 修复 sitemap 地址并更新博客内容
  （[dac1a5b](https://github.com/liangchen-harold/local-dsh/commit/dac1a5b)）
- **桌面端：插件链接改为外部打开** — 插件链接改为在系统浏览器中打开
  （[33ffd08](https://github.com/liangchen-harold/local-dsh/commit/33ffd08)）
- **本地端：通过 dsh-home-paths 解析 DSH 主目录** — 改用统一的 `@deepseek-ai/dsh-home-paths` 模块解析 DSH 主目录，修复打包环境中主机未导出 `DSH_HOME` 时首次运行市场步骤报 `DSH_HOME is unavailable` 的问题
  （[45e7d16](https://github.com/liangchen-harold/local-dsh/commit/45e7d16)）

### 文档

- **文档：更新中英双语项目 README** — 更新项目双语说明
  （[2d29015](https://github.com/liangchen-harold/local-dsh/commit/2d29015)）
- **官网文档：完成 DeepSeek Harness 博客文章** — 完成博客中 DeepSeek Harness 深度解读文章
  （[a613728](https://github.com/liangchen-harold/local-dsh/commit/a613728)）

---

## [0.1.1] - 2026年8月24日

首个公开版本：签名并公证的 macOS（Apple 芯片）DMG 发行包，内置 Node.js、pnpm、DSH 与 llama.cpp。
