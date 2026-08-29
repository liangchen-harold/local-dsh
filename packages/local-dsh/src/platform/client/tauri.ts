/// Tauri 桌面壳集成：外链打开与客户端错误上报。

type Invoke = (command: string, args: Record<string, string>) => Promise<unknown>

function invokeOf(): Invoke | undefined {
  return (window as Window & {
    __TAURI__?: { core?: { invoke?: Invoke } }
  }).__TAURI__?.core?.invoke
}

export function reportClientError(message: unknown): void {
  const invoke = invokeOf()
  if (invoke === undefined) return
  void invoke('record_client_error', { message: String(message) }).catch(() => {})
}

export async function openExternalLink(url: string): Promise<void> {
  const invoke = invokeOf()
  if (invoke === undefined) throw new Error('Tauri API is unavailable')
  await invoke('open_external_url', { url })
}

function externalLinkOf(event: MouseEvent): string | undefined {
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

/// 注册外链打开与未捕获错误上报；返回清理函数。
export function attachTauriIntegration(): () => void {
  const onClick = (event: MouseEvent) => {
    const url = externalLinkOf(event)
    if (url === undefined) return
    event.preventDefault()
    event.stopImmediatePropagation()
    void openExternalLink(url).catch((error) => {
      reportClientError(`open external link ${url}: ${String(error)}`)
    })
  }
  const onError = (event: ErrorEvent) => reportClientError(event.error ?? event.message)
  const onUnhandledRejection = (event: PromiseRejectionEvent) => reportClientError(event.reason)
  document.addEventListener('click', onClick, true)
  window.addEventListener('error', onError)
  window.addEventListener('unhandledrejection', onUnhandledRejection)
  return () => {
    document.removeEventListener('click', onClick, true)
    window.removeEventListener('error', onError)
    window.removeEventListener('unhandledrejection', onUnhandledRejection)
  }
}
