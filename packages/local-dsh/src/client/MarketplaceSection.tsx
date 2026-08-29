import { useCallback, useEffect, useId, useRef, useState } from 'react'

import { type LocalModelState, type Marketplace, request } from './api.ts'
import type { LocalDshTranslate } from './locale.ts'

const OPTIONS: ReadonlyArray<{ id: Marketplace; title: 'marketplace.none.title' | 'marketplace.dshmarket.title' | 'marketplace.dshFish.title'; description: 'marketplace.none.description' | 'marketplace.dshmarket.description' | 'marketplace.dshFish.description'; url?: string }> = [
  { id: 'none', title: 'marketplace.none.title', description: 'marketplace.none.description' },
  { id: 'dshmarket', title: 'marketplace.dshmarket.title', description: 'marketplace.dshmarket.description', url: 'https://github.com/dsh-market/dsh-market' },
  { id: 'dsh-fish', title: 'marketplace.dshFish.title', description: 'marketplace.dshFish.description', url: 'https://github.com/stvlynn/dsh.fish' },
]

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
      const state = await request<LocalModelState>('/state')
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
      const state = await request<LocalModelState>('/marketplace', { marketplace: next })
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
    <div className="localDshMarketplace__options" role="radiogroup" aria-label={t('marketplace.title')}>
      {OPTIONS.map((option) => {
        const selected = option.id === marketplace
        const busy = pending === option.id
        return <button
          type="button"
          key={option.id}
          className="localDshMarketplace__option"
          role="radio"
          aria-checked={selected}
          data-selected={selected}
          disabled={pending !== null || marketplace === null || selected}
          onClick={() => { void select(option.id) }}
        >
          <span className="localDshMarketplace__choice" aria-hidden="true"><span /></span>
          <span className="localDshMarketplace__copy">
            <span className="localDshMarketplace__title">
              <strong>{t(option.title)}</strong>
              {option.url !== undefined && <a className="localDshMarketplace__details" href={option.url} target="_blank" rel="noreferrer" onClick={(event) => { event.stopPropagation() }}>{t('marketplace.details')}</a>}
            </span>
            <span>{t(option.description)}</span>
          </span>
          {busy && <span className="localDshMarketplace__updating">{t('marketplace.updating')}</span>}
        </button>
      })}
    </div>
    {failed && <p className="localDshMarketplace__error" role="alert">{t('marketplace.error')}</p>}
    <dialog
      ref={refreshDialog}
      className="localDshMarketplace__refreshDialog"
      tabIndex={-1}
      aria-labelledby={refreshTitleId}
      aria-describedby={refreshDescriptionId}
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
