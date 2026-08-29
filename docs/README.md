# Local DSH 文档

项目只长期维护架构文档。架构文档记录模块所有权、依赖方向和跨语言边界；具体实现以代码和测试为准。

## 架构

| 文档 | 说明 |
| --- | --- |
| [架构总览](architecture/README.md) | 三层模型（app / features / platform）、依赖方向、跨语言调用链 |
| [Rust Host](architecture/rust-host.md) | Rust 目标结构、State 拆分、DSH Home 契约 |
| [DSH 插件](architecture/plugin.md) | TypeScript 目标结构、领域边界、Marketplace patch 所有权 |
| [桌面壳](architecture/desktop-shell.md) | 桌面壳目标结构 |

## 迁移

- [架构迁移计划](migration.md)：当前代码迁往目标架构的分阶段任务、验收与完成条件。

## 入口

- 中文 README：[`../README.md`](../README.md)
- 英文 README：[`../README.en.md`](../README.en.md)
