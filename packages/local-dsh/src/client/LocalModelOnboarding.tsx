import { useEffect, useRef, useState } from 'react'

import type { SettingsOnboardingOwnerProps } from '@deepseek-ai/dsh-client-ui-settings/client'

import { type LocalModelState, request } from './api.ts'

export function LocalModelOnboarding(props: SettingsOnboardingOwnerProps): null {
  const { complete, openSection } = props
  const [state, setState] = useState<LocalModelState | null>(null)
  const opened = useRef(false)

  useEffect(() => {
    let disposed = false
    const load = async () => {
      try {
        const next = await request<LocalModelState>('/state')
        if (!disposed) setState(next)
      } catch {
        if (!disposed && !opened.current) {
          opened.current = true
          openSection('local-models')
        }
      }
    }
    void load()
    const timer = window.setInterval(() => { void load() }, 1000)
    return () => {
      disposed = true
      window.clearInterval(timer)
    }
  }, [openSection])

  useEffect(() => {
    if (state === null) return
    if (state.llama.state === 'ready' && state.providerReady) {
      complete()
      return
    }
    if (!opened.current) {
      opened.current = true
      openSection('local-models')
    }
  }, [complete, openSection, state])

  return null
}
