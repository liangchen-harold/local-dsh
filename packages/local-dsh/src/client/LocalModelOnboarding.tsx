import { useCallback, useEffect, useRef, useState } from 'react'

import type { SettingsOnboardingOwnerProps } from '@deepseek-ai/dsh-client-ui-settings/client'

import { type LocalModelState, type Marketplace, request } from './api.ts'
import { LocalModelsSection } from './LocalModelsSection.tsx'
import type { LocalDshTranslate } from './locale.ts'

const ONBOARDING_VERSION = 2

const MARKETPLACE_OPTIONS: ReadonlyArray<{
  id: Marketplace
  title: 'marketplace.none.title' | 'marketplace.dshmarket.title' | 'marketplace.dshFish.title'
  description: 'marketplace.none.description' | 'marketplace.dshmarket.description' | 'marketplace.dshFish.description'
  url?: string
}> = [
  { id: 'none', title: 'marketplace.none.title', description: 'marketplace.none.description' },
  { id: 'dshmarket', title: 'marketplace.dshmarket.title', description: 'marketplace.dshmarket.description', url: 'https://github.com/dsh-market/dsh-market' },
  { id: 'dsh-fish', title: 'marketplace.dshFish.title', description: 'marketplace.dshFish.description', url: 'https://github.com/stvlynn/dsh.fish' },
]

interface Props extends SettingsOnboardingOwnerProps {
  t: LocalDshTranslate
}

export function LocalModelOnboarding(props: Props): JSX.Element | null {
  const { complete, t } = props
  const [state, setState] = useState<LocalModelState | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [pending, setPending] = useState<'local' | 'external' | 'next' | 'previous' | null>(null)
  const [actionFailed, setActionFailed] = useState(false)
  const [marketplace, setMarketplace] = useState<Marketplace | null>(null)
  const [marketplacePending, setMarketplacePending] = useState(false)
  const [marketplaceFailed, setMarketplaceFailed] = useState(false)
  const completed = useRef(false)
  const dialog = useRef<HTMLDialogElement>(null)

  const finish = useCallback(() => {
    if (completed.current) return
    completed.current = true
    complete()
  }, [complete])

  const load = useCallback(async () => {
    try {
      const next = await request<LocalModelState>('/state')
      setState(next)
      setLoadFailed(false)
    } catch {
      setLoadFailed(true)
    }
  }, [])

  useEffect(() => {
    void load()
    const timer = window.setInterval(() => { void load() }, 1000)
    return () => window.clearInterval(timer)
  }, [load])

  useEffect(() => {
    if (state !== null && state.onboardingVersion >= ONBOARDING_VERSION) finish()
  }, [finish, state])

  const marketplaceStep = state?.onboardingStep === 'marketplace'
  useEffect(() => {
    if (!marketplaceStep || state === null) return
    setMarketplace((current) => current ?? state.marketplace)
  }, [marketplaceStep, state])

  const shouldShow = state === null
    ? loadFailed
    : state.onboardingVersion < ONBOARDING_VERSION
  useEffect(() => {
    const element = dialog.current
    if (!shouldShow || element === null || element.open) return
    element.showModal()
    element.focus({ preventScroll: true })
  }, [shouldShow])

  const choose = useCallback(async (mode: 'local' | 'external') => {
    setPending(mode)
    setActionFailed(false)
    try {
      const next = await request<LocalModelState>('/setup', { mode })
      setState(next)
    } catch {
      setActionFailed(true)
    } finally {
      setPending(null)
    }
  }, [])

  const previous = useCallback(async () => {
    setPending('previous')
    setActionFailed(false)
    try {
      setState(await request<LocalModelState>('/setup/previous', {}))
    } catch {
      setActionFailed(true)
    } finally {
      setPending(null)
    }
  }, [])

  const next = useCallback(async () => {
    setPending('next')
    setActionFailed(false)
    try {
      const nextState = await request<LocalModelState>('/setup/next', {})
      setState(nextState)
      setMarketplace((current) => current ?? nextState.marketplace)
    } catch {
      setActionFailed(true)
    } finally {
      setPending(null)
    }
  }, [])

  const completeMarketplaceSetup = useCallback(async () => {
    if (marketplace === null) return
    setMarketplacePending(true)
    setMarketplaceFailed(false)
    try {
      const next = await request<LocalModelState>('/setup/marketplace', { marketplace })
      setState(next)
      finish()
      window.location.reload()
    } catch {
      setMarketplaceFailed(true)
    } finally {
      setMarketplacePending(false)
    }
  }, [finish, marketplace])

  if (!shouldShow) return null

  const localSetupStep = state?.onboardingStep === 'local-model'
  const canContinue = marketplaceStep
    ? marketplace !== null
    : localSetupStep
      ? state?.onboardingModelMode === 'local' && state.providerReady
      : state?.onboardingModelMode !== 'unselected'
  const navigation = state === null
    ? null
    : <footer className="localDshOnboarding__actions">
        {(marketplaceStep || localSetupStep) && <button
          type="button"
          disabled={pending !== null || marketplacePending}
          onClick={() => { void previous() }}
        >
          {t('onboarding.previous')}
        </button>}
        <button
          type="button"
          className="localDshOnboarding__primaryAction"
          disabled={!canContinue || pending !== null || marketplacePending}
          onClick={() => {
            if (marketplaceStep) void completeMarketplaceSetup()
            else void next()
          }}
        >
          {marketplaceStep
            ? marketplacePending ? t('onboarding.marketplace.saving') : t('onboarding.marketplace.action')
            : pending === 'next' ? t('onboarding.saving') : t('onboarding.next')}
        </button>
      </footer>

  return <dialog
    ref={dialog}
    className="localDshOnboarding"
    tabIndex={-1}
    aria-labelledby="local-dsh-onboarding-title"
    aria-describedby="local-dsh-onboarding-description"
    onCancel={(event) => { event.preventDefault() }}
  >
    <div className="localDshOnboarding__panel">
      <header>
        <p className="localDshOnboarding__eyebrow">Local DSH</p>
        <p className="localDshOnboarding__step">{t(marketplaceStep ? 'onboarding.step.marketplace' : 'onboarding.step.model')}</p>
        <h2 id="local-dsh-onboarding-title">{t(marketplaceStep ? 'onboarding.marketplace.title' : localSetupStep ? 'onboarding.localSetup.title' : 'onboarding.title')}</h2>
        <p id="local-dsh-onboarding-description">{t(marketplaceStep ? 'onboarding.marketplace.description' : localSetupStep ? 'onboarding.localSetup.description' : 'onboarding.description')}</p>
      </header>
      <div className="localDshOnboarding__body">
        {loadFailed && state === null
          ? <div className="localDshOnboarding__failure" role="alert">
              <p>{t('error.stateLoad')}</p>
              <button type="button" onClick={() => { void load() }}>{t('refresh')}</button>
            </div>
          : marketplaceStep
            ? <div className="localDshOnboarding__marketplace">
                <div className="localDshMarketplace__options" role="radiogroup" aria-label={t('onboarding.marketplace.title')}>
                  {MARKETPLACE_OPTIONS.map((option) => {
                    const selected = option.id === marketplace
                    return <button
                      type="button"
                      key={option.id}
                      className="localDshMarketplace__option"
                      role="radio"
                      aria-checked={selected}
                      data-selected={selected}
                      disabled={marketplacePending}
                      onClick={() => {
                        setMarketplace(option.id)
                        setMarketplaceFailed(false)
                      }}
                    >
                      <span className="localDshMarketplace__choice" aria-hidden="true"><span /></span>
                      <span className="localDshMarketplace__copy">
                        <span className="localDshMarketplace__title">
                          <strong>{t(option.title)}</strong>
                          {option.url !== undefined && <a className="localDshMarketplace__details" href={option.url} target="_blank" rel="noreferrer" onClick={(event) => { event.stopPropagation() }}>{t('marketplace.details')}</a>}
                        </span>
                        <span>{t(option.description)}</span>
                      </span>
                    </button>
                  })}
                </div>
                {marketplaceFailed && <p className="localDshOnboarding__error" role="alert">{t('onboarding.marketplace.error')}</p>}
              </div>
              : localSetupStep
                ? <div className="localDshOnboarding__localSetup">
                  <LocalModelsSection t={t} showService={false} />
                </div>
              : <div className="localDshOnboarding__choices">
                  <button
                    type="button"
                    aria-pressed={state?.onboardingModelMode === 'local'}
                    disabled={pending !== null}
                    onClick={() => { void choose('local') }}
                  >
                    <span className="localDshOnboarding__choiceTitle">{t('onboarding.local.title')}</span>
                    <span>{t('onboarding.local.description')}</span>
                    <strong>{pending === 'local' ? t('onboarding.saving') : t('onboarding.local.action')}</strong>
                  </button>
                  <button
                    type="button"
                    aria-pressed={state?.onboardingModelMode === 'external'}
                    disabled={pending !== null}
                    onClick={() => { void choose('external') }}
                  >
                    <span className="localDshOnboarding__choiceTitle">{t('onboarding.external.title')}</span>
                    <span>{t('onboarding.external.description')}</span>
                    <strong>{pending === 'external' ? t('onboarding.saving') : t('onboarding.external.action')}</strong>
                  </button>
                </div>}

        {actionFailed && <p className="localDshOnboarding__error" role="alert">{t('onboarding.error')}</p>}
      </div>
      {navigation}
      <p className="localDshOnboarding__footnote">{t('onboarding.footnote')}</p>
    </div>
  </dialog>
}
