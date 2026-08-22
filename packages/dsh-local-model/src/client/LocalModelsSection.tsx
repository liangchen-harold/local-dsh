import { useCallback, useEffect, useMemo, useState } from 'react'

interface DownloadProgress {
  state: string
  fileRole?: string
  receivedBytes: number
  totalBytes: number
  message?: string
}

interface ModelStatus {
  id: string
  label: string
  description: string
  alias: string
  installed: boolean
  downloading: boolean
  totalSize: number
  progress?: DownloadProgress
}

interface LlamaStatus {
  state: string
  modelId?: string
  modelLabel?: string
  endpoint?: string
  contextWindow?: number
  message?: string
}

interface LocalModelState {
  models: ModelStatus[]
  llama: LlamaStatus
}

const API = '/api/local-models'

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

async function request<T>(path: string, body?: object): Promise<T> {
  const response = await fetch(`${API}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const value = await response.json() as T & { error?: string }
  if (!response.ok) throw new Error(value.error ?? `HTTP ${response.status}`)
  return value
}

function serviceText(status: LlamaStatus): string {
  if (status.state === 'ready') {
    const context = status.contextWindow === undefined
      ? ''
      : ` · ${(status.contextWindow / 1024).toLocaleString(undefined, { maximumFractionDigits: 0 })}K 上下文`
    return `${status.modelLabel ?? status.modelId ?? '模型'} 已启动${context}：${status.endpoint ?? ''}`
  }
  if (status.state === 'starting') return `正在加载 ${status.modelLabel ?? status.modelId ?? '模型'}…`
  if (status.state === 'failed') return status.message ?? 'llama-server 启动失败'
  return '未启动；启动模型后会自动设为 DSH 新会话的默认模型。'
}

function progressOf(model: ModelStatus): number {
  const progress = model.progress
  if (progress === undefined || progress.totalBytes <= 0) return 0
  return Math.max(0, Math.min(100, progress.receivedBytes / progress.totalBytes * 100))
}

function progressText(model: ModelStatus): string {
  if (model.installed) return '已安装并校验'
  const progress = model.progress
  if (progress === undefined) return ''
  if (progress.state === 'running') return `${progress.fileRole ?? '文件'} ${Math.round(progressOf(model))}%`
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
    const timer = window.setInterval(() => { void load() }, 1500)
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
        <h2>本地模型</h2>
        <p className="localDshModels__muted">模型保存在标准 DSH Home 的 models/ 中，由内置 llama.cpp 运行。</p>
      </div>
      <button className="localDshModels__secondary" disabled={pending !== null} onClick={() => { void load() }}>刷新</button>
    </header>

    <section className="localDshModels__service" aria-live="polite">
      <div className="localDshModels__serviceHead">
        <h3>llama.cpp 服务</h3>
        {(state?.llama.state === 'ready' || state?.llama.state === 'starting') &&
          <button className="localDshModels__secondary" disabled={pending !== null} onClick={() => { void act('stop', '/llama/stop') }}>停止</button>}
      </div>
      <p className="localDshModels__meta">{state === null ? '正在读取状态…' : serviceText(state.llama)}</p>
    </section>

    {error !== null && <p className="localDshModels__error" role="alert">{error}</p>}

    <ul className="localDshModels__list">
      {(state?.models ?? []).map((model) => {
        const percentage = progressOf(model)
        const isRunning = runningId === model.id && state?.llama.state === 'ready'
        return <li className="localDshModels__card" key={model.id}>
          <div className="localDshModels__cardHead">
            <h3>{model.label}</h3>
            <span className="localDshModels__badge">{isRunning ? '运行中' : model.installed ? '已安装' : bytes(model.totalSize)}</span>
          </div>
          <p className="localDshModels__muted">{model.description}</p>
          {model.downloading && <div className="localDshModels__progress" aria-label={`下载进度 ${Math.round(percentage)}%`}>
            <span style={{ width: `${percentage}%` }} />
          </div>}
          <div className="localDshModels__actions">
            <span className="localDshModels__meta" aria-live="polite">{progressText(model)}</span>
            {model.installed
              ? <button disabled={busy || isRunning} onClick={() => { void act(`start:${model.id}`, '/llama/start', model.id) }}>{isRunning ? '运行中' : '启动并使用'}</button>
              : model.downloading
                ? <button className="localDshModels__secondary" disabled={pending !== null} onClick={() => { void act(`cancel:${model.id}`, '/download/cancel', model.id) }}>取消</button>
                : <button disabled={pending !== null} onClick={() => { void act(`download:${model.id}`, '/download', model.id) }}>下载</button>}
          </div>
        </li>
      })}
    </ul>
  </section>
}
