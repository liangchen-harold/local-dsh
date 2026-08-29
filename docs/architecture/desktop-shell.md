# 桌面壳目标结构

> 状态：已实施
> 更新时间：2026-08-29

`apps/desktop/src/` 当前代码量很小，不需要为了对称预先创建空目录。

```text
apps/desktop/src/
├─ main.js                          # 桌面壳入口与 app 驱动
├─ features/
│  └─ failsafe/
│     ├─ recovery-dialog.js
│     └─ startup-log-dialog.js
└─ platform/                       # 出现多个使用方后再建立
   └─ tauri.js                     # 公共 invoke/event/window 适配
```

`main.js` 当前就是这一侧的 app 驱动者。只有当桌面壳的编排代码继续增长时，才将它拆进 `app/`；
本次不做无意义的目录移动。
