import type { ClientContext } from '@deepseek-ai/dsh-client-runtime/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'

import { LocalModelsSection } from './LocalModelsSection.tsx'
import { styles } from './styles.ts'

export const inject = ['slots']

export function apply(ctx: ClientContext): void {
  ctx.effect(() => {
    const style = document.createElement('style')
    style.dataset.plugin = '@local-dsh/dsh-local-model'
    style.dataset.pluginCss = '@local-dsh/dsh-local-model/local-models'
    style.textContent = styles
    document.head.append(style)
    return () => style.remove()
  }, 'local-dsh-models: styles')

  ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section',
    id: 'local-models',
    order: 20,
    label: () => '本地模型',
  }, LocalModelsSection))
}
