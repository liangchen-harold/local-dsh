import { useCallback, useEffect, useRef, useState } from 'react'

import type { SettingsOnboardingOwnerProps } from '@deepseek-ai/dsh-client-ui-settings/client'

import { type LocalModelState, request } from './api.ts'
import { LocalModelsSection } from './LocalModelsSection.tsx'
import type { LocalDshTranslate } from './locale.ts'

const ONBOARDING_VERSION = 1

interface Props extends SettingsOnboardingOwnerProps {
  t: LocalDshTranslate
}

export function LocalModelOnboarding(props: Props): JSX.Element | null {
  const { complete, t } = props
  const [state, setState] = useState<LocalModelState | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [pending, setPending] = useState<'local' | 'external' | null>(null)
  const [actionFailed, setActionFailed] = useState(false)
  const [step, setStep] = useState<'choice' | 'local'>('choice')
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

  const shouldShow = state === null
    ? loadFailed
    : state.onboardingVersion < ONBOARDING_VERSION
  useEffect(() => {
    const element = dialog.current
    if (!shouldShow || element === null || element.open) return
    element.showModal()
    element.querySelector<HTMLElement>('button:not(:disabled)')?.focus()
  }, [shouldShow])

  const choose = useCallback(async (mode: 'local' | 'external') => {
    setPending(mode)
    setActionFailed(false)
    try {
      const next = await request<LocalModelState>('/setup', { mode })
      setState(next)
      if (mode === 'external' || next.onboardingVersion >= ONBOARDING_VERSION) {
        finish()
        return
      }
      setStep('local')
    } catch {
      setActionFailed(true)
    } finally {
      setPending(null)
    }
  }, [finish])

  useEffect(() => {
    if (step !== 'local') return
    dialog.current
      ?.querySelector<HTMLElement>('.localDshOnboarding__localSetup button:not(:disabled)')
      ?.focus()
  }, [step])

  if (!shouldShow) return null

  return <dialog
    ref={dialog}
    className="localDshOnboarding"
    aria-labelledby="local-dsh-onboarding-title"
    aria-describedby="local-dsh-onboarding-description"
    onCancel={(event) => { event.preventDefault() }}
  >
    <div className="localDshOnboarding__panel">
      <header>
        <p className="localDshOnboarding__eyebrow">Local DSH</p>
        <h2 id="local-dsh-onboarding-title">{t(step === 'local' ? 'onboarding.localSetup.title' : 'onboarding.title')}</h2>
        <p id="local-dsh-onboarding-description">{t(step === 'local' ? 'onboarding.localSetup.description' : 'onboarding.description')}</p>
      </header>

      {loadFailed && state === null
        ? <div className="localDshOnboarding__failure" role="alert">
            <p>{t('error.stateLoad')}</p>
            <button type="button" onClick={() => { void load() }}>{t('refresh')}</button>
          </div>
        : step === 'local'
          ? <div className="localDshOnboarding__localSetup">
              <LocalModelsSection t={t} />
              <button type="button" className="localDshOnboarding__back" onClick={() => { setStep('choice') }}>
                {t('onboarding.localSetup.back')}
              </button>
            </div>
          : <div className="localDshOnboarding__choices">
              <button type="button" disabled={pending !== null} onClick={() => { void choose('local') }}>
                <span className="localDshOnboarding__choiceTitle">{t('onboarding.local.title')}</span>
                <span>{t('onboarding.local.description')}</span>
                <strong>{pending === 'local' ? t('onboarding.saving') : t('onboarding.local.action')}</strong>
              </button>
              <button type="button" disabled={pending !== null} onClick={() => { void choose('external') }}>
                <span className="localDshOnboarding__choiceTitle">{t('onboarding.external.title')}</span>
                <span>{t('onboarding.external.description')}</span>
                <strong>{pending === 'external' ? t('onboarding.saving') : t('onboarding.external.action')}</strong>
              </button>
            </div>}

      {actionFailed && <p className="localDshOnboarding__error" role="alert">{t('onboarding.error')}</p>}
      <p className="localDshOnboarding__footnote">{t('onboarding.footnote')}</p>
    </div>
  </dialog>
}
