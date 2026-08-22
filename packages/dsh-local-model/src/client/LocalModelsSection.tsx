import { useCallback, useEffect, useMemo, useState } from 'react'

import { type LlamaStatus, type LocalModelState, type ModelStatus, request } from './api.ts'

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

function serviceText(status: LlamaStatus): string {
  if (status.state === 'ready') {
    const context = status.contextWindow === undefined
      ? ''
      : ` · ${(status.contextWindow / 1024).toLocaleString(undefined, { maximumFractionDigits: 0 })}K 上下文`
    return `${status.modelLabel ?? status.modelId ?? '模型'} 已启动${context}：${status.endpoint ?? ''}`
  }
  if (status.state === 'starting') return `正在加载 ${status.modelLabel ?? status.modelId ?? '模型'}…`
  if (status.state === 'failed') return status.message ?? 'Local DSH 服务启动失败'
  return '未启动；启动模型后会自动设为 DSH 新会话的默认模型。'
}

function progressOf(value: number, total: number): number {
  if (total <= 0) return 0
  return Math.max(0, Math.min(100, value / total * 100))
}

function fileRoleText(role: string | undefined): string {
  return role === 'model' ? '模型文件' : '文件'
}

function ProgressRow(props: { label: string; value: number; total: number }): JSX.Element {
  const percentage = progressOf(props.value, props.total)
  return <div className="localDshModels__progressRow">
    <span className="localDshModels__progressLabel">{props.label}</span>
    <div className="localDshModels__progress" role="progressbar" aria-label={`${props.label}进度`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(percentage)}>
      <span style={{ width: `${percentage}%` }} />
    </div>
    <span className="localDshModels__progressValue">{Math.round(percentage)}%</span>
  </div>
}

function progressText(model: ModelStatus): string {
  const progress = model.progress
  if (model.installed) return '已安装并校验'
  if (progress === undefined) return ''
  if (progress.state === 'queued') return '等待下载'
  if (progress.state === 'downloading') return `正在下载${fileRoleText(progress.fileRole)} · ${bytes(progress.downloadedBytes)} / ${bytes(progress.totalBytes)}`
  if (progress.state === 'verifying') return `正在校验${fileRoleText(progress.fileRole)} · ${bytes(progress.verifiedBytes)} / ${bytes(progress.totalBytes)}`
  if (progress.state === 'completed') return '下载及校验完成'
  if (progress.state === 'cancelled') return '下载已取消，可继续下载'
  return progress.message ?? progress.state
}

export function LocalModelsSection(): JSX.Element {
  const [state, setState] = useState<LocalModelState | null>(null)
  const [pending, setPending] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      setState(await request<LocalModelState>('/state'))
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    }
  }, [])

  useEffect(() => {
    void load()
    const timer = window.setInterval(() => { void load() }, 500)
    return () => window.clearInterval(timer)
  }, [load])

  const act = useCallback(async (key: string, path: string, modelId?: string) => {
    setPending(key)
    setError(null)
    try {
      await request(path, modelId === undefined ? {} : { modelId })
      await load()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setPending(null)
    }
  }, [load])

  const runningId = state?.llama.modelId
  const busy = useMemo(() => pending !== null || state?.llama.state === 'starting', [pending, state?.llama.state])

  return <section className="localDshModels">
    <header className="localDshModels__header">
      <div>
        <h2>Local DSH</h2>
        <p className="localDshModels__muted">模型保存在标准 DSH Home 的 models/ 中，由 Local DSH 服务管理并运行。</p>
      </div>
      <button className="localDshModels__secondary" disabled={pending !== null} onClick={() => { void load() }}>刷新</button>
    </header>

    <section className="localDshModels__service" aria-live="polite">
      <div className="localDshModels__serviceHead">
        <h3>Local DSH 服务</h3>
        {(state?.llama.state === 'ready' || state?.llama.state === 'starting') &&
          <button className="localDshModels__secondary" disabled={pending !== null} onClick={() => { void act('stop', '/llama/stop') }}>停止</button>}
      </div>
      <p className="localDshModels__meta">{state === null ? '正在读取状态…' : serviceText(state.llama)}</p>
    </section>

    {error !== null && <p className="localDshModels__error" role="alert">{error}</p>}

    <ul className="localDshModels__list">
      {(state?.models ?? []).map((model) => {
        const isRunning = runningId === model.id && state?.llama.state === 'ready'
        return <li className="localDshModels__card" key={model.id}>
          <div className="localDshModels__cardHead">
            <h3>{model.label}</h3>
            <span className="localDshModels__badge">{isRunning ? '运行中' : model.installed ? '已安装' : bytes(model.totalSize)}</span>
          </div>
          <p className="localDshModels__muted">{model.description}</p>
          {model.downloading && model.progress !== undefined && <div className="localDshModels__progressGroup">
            <ProgressRow label="下载" value={model.progress.downloadedBytes} total={model.progress.totalBytes} />
            <ProgressRow label="校验" value={model.progress.verifiedBytes} total={model.progress.totalBytes} />
          </div>}
          <div className="localDshModels__actions">
            <span className="localDshModels__meta" aria-live="polite">{progressText(model)}</span>
            {model.installed
              ? <button disabled={busy || isRunning} onClick={() => { void act(`start:${model.id}`, '/llama/start', model.id) }}>{isRunning ? '运行中' : '启动并使用'}</button>
              : model.downloading
                ? <button className="localDshModels__secondary" disabled={pending !== null} onClick={() => { void act(`cancel:${model.id}`, '/download/cancel', model.id) }}>取消</button>
                : <button disabled={pending !== null} onClick={() => { void act(`download:${model.id}`, '/download', model.id) }}>下载并启动</button>}
          </div>
        </li>
      })}
    </ul>
  </section>
}
