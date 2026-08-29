import type { ClientContext } from '@deepseek-ai/dsh-client-runtime/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'

import { LocalDshSection } from './LocalDshSection.tsx'
import { LocalModelOnboarding } from '../../features/onboarding/client/LocalModelOnboarding.tsx'
import { attachTauriIntegration } from '../../platform/client/tauri.ts'
import { dictionaries, LOCALE_NS } from '../../platform/client/locale.ts'
import { styles } from '../../platform/client/styles.ts'

/// React 组合根：注册语言、全局样式、Tauri 集成，并组装设置 Tab 与向导插槽。
export const inject = ['slots', 'locale']

export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(LOCALE_NS, dictionaries), 'local-dsh-models: dictionaries')
  const t = ctx.locale.bind(LOCALE_NS)

  ctx.effect(() => {
    const style = document.createElement('style')
    style.dataset.plugin = '@local-dsh/local-dsh'
    style.dataset.pluginCss = '@local-dsh/local-dsh/local-models'
    style.textContent = styles
    document.head.append(style)
    return () => style.remove()
  }, 'local-dsh-models: styles')

  ctx.effect(() => attachTauriIntegration(), 'local-dsh-models: tauri integration')

  ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section',
    id: 'local-models',
    order: 9999,
    label: () => t('nav'),
    locale: LOCALE_NS,
  }, LocalDshSection))

  ctx.slots.inject('settings.onboarding', () => ctx.slots.register({
    name: 'settings.onboarding',
    id: 'local-model-setup',
    order: -50,
  }, (props) => <LocalModelOnboarding {...props} t={t} />))
}
