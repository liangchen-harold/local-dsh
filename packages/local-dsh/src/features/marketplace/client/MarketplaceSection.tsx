import { useCallback, useEffect, useId, useRef, useState } from 'react'

import type { Marketplace } from '../types.ts'
import { request } from '../../../platform/client/api.ts'
import { containNestedDialogEscape } from '../../../platform/client/dialog.ts'
import { MarketplaceOptions } from './MarketplaceOptions.tsx'
import type { LocalDshTranslate } from '../../../platform/client/locale.ts'

/// 本页面的状态投影（聚合响应的市场相关子集）。
interface MarketplaceState {
  marketplace: Marketplace
}

export function MarketplaceSection({ t }: { t: LocalDshTranslate }): JSX.Element {
  const [marketplace, setMarketplace] = useState<Marketplace | null>(null)
  const [pending, setPending] = useState<Marketplace | null>(null)
  const [failed, setFailed] = useState(false)
  const [refreshPrompt, setRefreshPrompt] = useState(false)
  const refreshDialog = useRef<HTMLDialogElement>(null)
  const refreshTitleId = useId()
  const refreshDescriptionId = useId()

  const load = useCallback(async () => {
    try {
      const state = await request<MarketplaceState>('/state')
      setMarketplace(state.marketplace)
      setFailed(false)
    } catch {
      setFailed(true)
    }
  }, [])

  useEffect(() => { void load() }, [load])

  useEffect(() => {
    const dialog = refreshDialog.current
    if (dialog === null) return
    if (refreshPrompt && !dialog.open) {
      dialog.showModal()
      dialog.focus({ preventScroll: true })
    }
    if (!refreshPrompt && dialog.open) dialog.close()
  }, [refreshPrompt])

  const select = useCallback(async (next: Marketplace) => {
    setPending(next)
    setFailed(false)
    try {
      const state = await request<MarketplaceState>('/marketplace', { marketplace: next })
      setMarketplace(state.marketplace)
      setRefreshPrompt(true)
    } catch {
      setFailed(true)
    } finally {
      setPending(null)
    }
  }, [])

  return <section className="localDshMarketplace" aria-describedby="local-dsh-marketplace-description">
    <header>
      <h3>{t('marketplace.title')}</h3>
      <p id="local-dsh-marketplace-description">{t('marketplace.description')}</p>
    </header>
    <MarketplaceOptions
      t={t}
      ariaLabel={t('marketplace.title')}
      selected={marketplace}
      pending={pending}
      disabled={pending !== null || marketplace === null}
      disableSelected
      showPending
      onSelect={(next) => { void select(next) }}
    />
    {failed && <p className="localDshMarketplace__error" role="alert">{t('marketplace.error')}</p>}
    <dialog
      ref={refreshDialog}
      className="localDshMarketplace__refreshDialog"
      tabIndex={-1}
      aria-labelledby={refreshTitleId}
      aria-describedby={refreshDescriptionId}
      onKeyDown={containNestedDialogEscape}
      onClose={() => { setRefreshPrompt(false) }}
      onClick={(event) => {
        if (event.target === event.currentTarget) refreshDialog.current?.close()
      }}
    >
      <div className="localDshMarketplace__refreshDialogPanel">
        <h3 id={refreshTitleId}>{t('marketplace.refresh.title')}</h3>
        <p id={refreshDescriptionId}>{t('marketplace.refresh.description')}</p>
        <footer>
          <button type="button" onClick={() => { refreshDialog.current?.close() }}>{t('marketplace.refresh.later')}</button>
          <button type="button" onClick={() => { window.location.reload() }}>{t('marketplace.refresh.action')}</button>
        </footer>
      </div>
    </dialog>
  </section>
}
