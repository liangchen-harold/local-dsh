import type { ClientContext } from '@deepseek-ai/dsh-client-runtime/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'

import { LocalDshSection } from './LocalDshSection.tsx'
import { LocalModelOnboarding } from './LocalModelOnboarding.tsx'
import { dictionaries, LOCALE_NS } from './locale.ts'
import { styles } from './styles.ts'

export const inject = ['slots', 'locale']

function reportClientError(message: unknown): void {
  const invoke = (window as Window & {
    __TAURI__?: { core?: { invoke?: (command: string, args: Record<string, string>) => Promise<unknown> } }
  }).__TAURI__?.core?.invoke
  if (invoke === undefined) return
  void invoke('record_client_error', { message: String(message) }).catch(() => {})
}

function externalLink(event: MouseEvent): string | undefined {
  if (
    event.defaultPrevented ||
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey ||
    !(event.target instanceof Element)
  ) return undefined
  const anchor = event.target.closest<HTMLAnchorElement>('a[href]')
  if (anchor === null || anchor.hasAttribute('download')) return undefined
  let url: URL
  try {
    url = new URL(anchor.href, window.location.href)
  } catch {
    return undefined
  }
  if (
    url.origin === window.location.origin ||
    (url.protocol !== 'http:' && url.protocol !== 'https:')
  ) return undefined
  return url.href
}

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

  ctx.effect(() => {
    const open = (window as Window & {
      __TAURI__?: { core?: { invoke?: (command: string, args: Record<string, string>) => Promise<unknown> } }
    }).__TAURI__?.core?.invoke
    if (open === undefined) return () => {}
    const onClick = (event: MouseEvent) => {
      const url = externalLink(event)
      if (url === undefined) return
      event.preventDefault()
      event.stopImmediatePropagation()
      void open('open_external_url', { url }).catch((error) => {
        reportClientError(`open external link ${url}: ${String(error)}`)
      })
    }
    document.addEventListener('click', onClick, true)
    const onError = (event: ErrorEvent) => reportClientError(event.error ?? event.message)
    const onUnhandledRejection = (event: PromiseRejectionEvent) => reportClientError(event.reason)
    window.addEventListener('error', onError)
    window.addEventListener('unhandledrejection', onUnhandledRejection)
    return () => {
      document.removeEventListener('click', onClick, true)
      window.removeEventListener('error', onError)
      window.removeEventListener('unhandledrejection', onUnhandledRejection)
    }
  }, 'local-dsh-models: open external links in browser')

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
