import type { KeyboardEvent } from 'react'

/// DSH Settings 在 document 上监听 Escape。二级原生对话框必须截断按键冒泡，
/// 但保留浏览器默认行为，让 Escape 仍然只关闭当前对话框。
export function containNestedDialogEscape(event: KeyboardEvent<HTMLDialogElement>): void {
  if (event.key === 'Escape') event.stopPropagation()
}
