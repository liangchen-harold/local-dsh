import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { type DownloadProgress, type HardwareRecommendation, type LocalInferenceSettings, type ModelStatus } from '../types.ts'
import type { LlamaStatus } from '../../../platform/control-bridge/types.ts'
import { request, RequestError } from '../../../platform/client/api.ts'
import type { LocalDshLocaleKey, LocalDshTranslate } from '../../../platform/client/locale.ts'

/// 本页面的状态投影（聚合响应的模型相关子集）。
interface LocalModelsState {
  runtime: {
    edition: 'lite' | 'full'
  }
  models: ModelStatus[]
  hardware: HardwareRecommendation
  llama: LlamaStatus
  localInference: LocalInferenceSettings
}

type ErrorKey = 'error.stateLoad' | 'error.download' | 'error.cancel' | 'error.select' | 'error.toggle' | 'error.llamaOwnerConflict'

const MODEL_DESCRIPTION_KEYS: Readonly<Record<string, LocalDshLocaleKey>> = {
  'qwen3.5-2b-q4-k-m': 'model.qwen3.5-2b-q4-k-m.description',
  'qwen3.5-4b-q4-k-m': 'model.qwen3.5-4b-q4-k-m.description',
  'qwen3.5-9b-q4-k-m': 'model.qwen3.5-9b-q4-k-m.description',
  'qwen3.8-27b-ud-q4-k-m': 'model.qwen3.8-27b-ud-q4-k-m.description',
}

function bytes(value: number): string {
  const units = ['B', 'KiB', 'MiB', 'GiB']
  let amount = value
  let unit = 0
  while (amount >= 1024 && unit < units.length - 1) {
    amount /= 1024
    unit += 1
  }
  return `${amount.toFixed(unit > 1 ? 1 : 0)} ${units[unit]}`
}

function serviceText(status: LlamaStatus, t: LocalDshTranslate): string {
  const model = status.modelLabel ?? status.modelId ?? t('service.model')
  if (status.state === 'ready') {
    const context = status.contextWindow === undefined
      ? ''
      : t('service.context', {
          size: (status.contextWindow / 1024).toLocaleString(undefined, { maximumFractionDigits: 0 }),
        })
    return t('service.ready', { model, context, endpoint: status.endpoint ?? '' })
  }
  if (status.state === 'starting') return t('service.starting', { model })
  if (status.state === 'failed') return t('service.failed')
  return t('service.stopped')
}

function inferenceText(state: LocalModelsState, t: LocalDshTranslate): string {
  if (!state.localInference.enabled) return t('service.disabled')
  const selected = state.models.find((model) => model.id === state.localInference.modelId)
  if (selected === undefined) return t('service.modelRequired')
  if (!selected.installed) return t('service.modelNotInstalled', { model: selected.label })
  return serviceText(state.llama, t)
}

function progressOf(value: number, total: number): number {
  if (total <= 0) return 0
  return Math.max(0, Math.min(100, value / total * 100))
}

function fileRoleText(role: string | undefined, t: LocalDshTranslate): string {
  return role === 'model' ? t('file.model') : t('file.other')
}

function sourceText(source: DownloadProgress['source'], t: LocalDshTranslate): string {
  return source === 'modelscope' ? t('source.modelScope') : t('source.huggingFace')
}

function ProgressRow(props: { label: string; value: number; total: number; t: LocalDshTranslate }): JSX.Element {
  const percentage = progressOf(props.value, props.total)
  return <div className="localDshModels__progressRow">
    <span className="localDshModels__progressLabel">{props.label}</span>
    <div className="localDshModels__progress" role="progressbar" aria-label={props.t('progress.aria', { label: props.label })} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(percentage)}>
      <span style={{ width: `${percentage}%` }} />
    </div>
    <span className="localDshModels__progressValue">{Math.round(percentage)}%</span>
  </div>
}

function progressText(model: ModelStatus, t: LocalDshTranslate): string {
  const progress = model.progress
  if (model.installed) return t('progress.installed')
  if (progress === undefined) return ''
  const source = sourceText(progress.source, t)
  if (progress.state === 'queued') return t('progress.queued', { source })
  if (progress.state === 'switching') {
    return progress.fallbackReason === 'slow-primary'
      ? t('progress.switching.slow')
      : t('progress.switching.failed')
  }
  if (progress.state === 'downloading') {
    if (progress.source === 'modelscope' && progress.fallbackReason !== undefined) {
      return t(
        progress.fallbackReason === 'slow-primary'
          ? 'progress.downloadingFallback.slow'
          : 'progress.downloadingFallback.failed',
        {
          downloaded: bytes(progress.downloadedBytes),
          total: bytes(progress.totalBytes),
        },
      )
    }
    return t('progress.downloading', {
      file: fileRoleText(progress.fileRole, t),
      source,
      downloaded: bytes(progress.downloadedBytes),
      total: bytes(progress.totalBytes),
    })
  }
  if (progress.state === 'verifying') {
    return t('progress.verifying', {
      file: fileRoleText(progress.fileRole, t),
      verified: bytes(progress.verifiedBytes),
      total: bytes(progress.totalBytes),
    })
  }
  if (progress.state === 'completed') return t('progress.completed')
  if (progress.state === 'cancelled') return t('progress.cancelled')
  return t('progress.failed')
}

function modelDescription(model: ModelStatus, t: LocalDshTranslate): string {
  const key = MODEL_DESCRIPTION_KEYS[model.id]
  return key === undefined ? model.description : t(key)
}

function hardwareWarningText(model: ModelStatus, hardware: HardwareRecommendation, t: LocalDshTranslate): string {
  if (model.minimumCapacityGiB === undefined) return t('hardware.unsuitable')
  return t(
    hardware.capacityMetric === 'dedicatedVramGiB'
      ? 'hardware.requiresVram'
      : 'hardware.requiresUnifiedMemory',
    { memory: model.minimumCapacityGiB },
  )
}

export function LocalModelsSection({
  t,
  showService = true,
}: {
  t: LocalDshTranslate
  showService?: boolean
}): JSX.Element {
  const [state, setState] = useState<LocalModelsState | null>(null)
  const [pending, setPending] = useState<string | null>(null)
  const [error, setError] = useState<ErrorKey | null>(null)
  const automaticStart = useRef<string | null>(null)

  const load = useCallback(async () => {
    try {
      setState(await request<LocalModelsState>('/state'))
      setError((current) => current === 'error.stateLoad' ? null : current)
    } catch {
      setError('error.stateLoad')
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    if (state?.runtime.edition !== 'full') return
    const timer = window.setInterval(() => { void load() }, 500)
    return () => window.clearInterval(timer)
  }, [load, state?.runtime.edition])

  const act = useCallback(async (key: string, path: string, errorKey: ErrorKey, body: object = {}) => {
    setPending(key)
    setError(null)
    try {
      await request(path, body)
      await load()
    } catch (error) {
      setError(error instanceof RequestError && error.code === 'llama_owner_conflict'
        ? 'error.llamaOwnerConflict'
        : errorKey)
    } finally {
      setPending(null)
    }
  }, [load])

  const runningId = state?.llama.modelId
  const selectedId = state?.localInference.modelId
  const inferenceEnabled = state?.localInference.enabled ?? false
  const busy = useMemo(() => pending !== null || state?.llama.state === 'starting', [pending, state?.llama.state])

  useEffect(() => {
    if (state === null || state.runtime.edition === 'lite' || !state.localInference.enabled) {
      automaticStart.current = null
      return
    }
    const selected = state.models.find((model) => model.id === state.localInference.modelId)
    if (selected?.installed !== true) {
      automaticStart.current = null
      return
    }
    if (
      pending !== null ||
      state.llama.state !== 'stopped' ||
      automaticStart.current === selected.id
    ) return
    automaticStart.current = selected.id
    void act(`start:${selected.id}`, '/selection', 'error.select', { modelId: selected.id })
  }, [act, pending, state])

  if (state?.runtime.edition === 'lite') {
    return <section className="localDshModels">
      <section className="localDshModels__service" aria-live="polite">
        <h3>{t('lite.title')}</h3>
        <p className="localDshModels__muted">{t('lite.description')}</p>
      </section>
    </section>
  }

  return <section className="localDshModels">
    {showService && <section className="localDshModels__service" aria-live="polite">
      <div className="localDshModels__cardHead">
        <div>
          <h3>{t('service.title')}</h3>
          <p className="localDshModels__muted" id="local-dsh-inference-description">{t('service.description')}</p>
        </div>
        <span className="localDshModels__switchRow">
          <span>{inferenceEnabled ? t('service.enabled') : t('service.off')}</span>
          <button
            type="button"
            className="localDshModels__switch"
            role="switch"
            aria-checked={inferenceEnabled}
            aria-label={t('service.toggle')}
            aria-describedby="local-dsh-inference-description"
            disabled={state === null || pending !== null}
            onClick={() => { void act('toggle', '/inference', 'error.toggle', { enabled: !inferenceEnabled }) }}
          >
            <span aria-hidden="true" />
          </button>
        </span>
      </div>
      <div className="localDshModels__serviceStatus">
        <p className="localDshModels__meta">{state === null ? t('status.reading') : inferenceText(state, t)}</p>
        <button className="localDshModels__secondary" disabled={pending !== null} onClick={() => { void load() }}>{t('refresh')}</button>
      </div>
    </section>}

    {error !== null && <p className="localDshModels__error" role="alert">{t(error)}</p>}

    <ul className="localDshModels__list">
      {(state?.models ?? []).map((model) => {
        const isRunning = runningId === model.id && state?.llama.state === 'ready'
        const isStarting = runningId === model.id && state?.llama.state === 'starting'
        const isSelected = selectedId === model.id
        const discouraged = model.hardwareStatus === 'discouraged'
        return <li className="localDshModels__card" data-hardware-status={model.hardwareStatus} key={model.id}>
          <div className="localDshModels__cardHead">
            <h3>{model.label}</h3>
            <span className="localDshModels__badges">
              {model.hardwareStatus === 'recommended' && <span className="localDshModels__badge localDshModels__badge--recommended">{t('badge.recommended')}</span>}
              {isSelected && <span className="localDshModels__badge localDshModels__badge--selected">{t('badge.selected')}</span>}
              <span className="localDshModels__badge">{isRunning ? t('badge.inUse') : isStarting ? t('badge.starting') : model.installed ? t('badge.installed') : bytes(model.totalSize)}</span>
            </span>
          </div>
          <p className="localDshModels__muted">{modelDescription(model, t)}</p>
          {discouraged && <p className="localDshModels__hardwareWarning">{hardwareWarningText(model, state?.hardware ?? { platform: 'unknown' }, t)}</p>}
          {model.downloading && model.progress !== undefined && <div className="localDshModels__progressGroup">
            <ProgressRow
              t={t}
              label={t('progress.overall')}
              value={model.progress.downloadedBytes + model.progress.verifiedBytes}
              total={model.progress.totalBytes * 2}
            />
          </div>}
          <div className="localDshModels__actions">
            <span className="localDshModels__meta" aria-live="polite">{progressText(model, t)}</span>
            {model.installed
              ? <button disabled={busy || isRunning || (isSelected && !inferenceEnabled)} onClick={() => { void act(`select:${model.id}`, '/selection', 'error.select', { modelId: model.id }) }}>{isRunning ? t('badge.inUse') : isStarting ? t('badge.starting') : isSelected && !inferenceEnabled ? t('badge.selected') : isSelected ? t('action.start') : t('action.select')}</button>
              : model.downloading
                ? <button className="localDshModels__secondary" disabled={pending !== null} onClick={() => { void act(`cancel:${model.id}`, '/download/cancel', 'error.cancel', { modelId: model.id }) }}>{t('action.cancel')}</button>
                : <button disabled={pending !== null || discouraged} onClick={() => { void act(`download:${model.id}`, '/download', 'error.download', { modelId: model.id }) }}>{t('action.download')}</button>}
          </div>
        </li>
      })}
    </ul>
  </section>
}
