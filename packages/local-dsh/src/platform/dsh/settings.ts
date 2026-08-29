import { settingsNamespace } from '@deepseek-ai/dsh-settings'

export { settingsNamespace } from '@deepseek-ai/dsh-settings'
export type { SettingsScope } from '@deepseek-ai/dsh-settings'

/// DSH Settings 命名空间（平台契约）。
export const LOCAL_DSH_SETTINGS = settingsNamespace('local-dsh')
export const LLM_SETTINGS = settingsNamespace('llm-pi-ai')
