export interface DownloadProgress {
  state: string
  fileRole?: string
  downloadedBytes: number
  verifiedBytes: number
  totalBytes: number
  source?: 'hugging-face' | 'modelscope'
  fallbackReason?: 'slow-primary' | 'primary-failed'
  message?: string
}

export interface ModelStatus {
  id: string
  label: string
  description: string
  alias: string
  installed: boolean
  downloading: boolean
  totalSize: number
  progress?: DownloadProgress
  hardwareStatus: 'recommended' | 'available' | 'discouraged' | 'unknown'
  minimumCapacityGiB?: number
}

export interface HardwareRecommendation {
  platform: string
  backend?: string
  capacityMetric?: 'unifiedMemoryGiB' | 'dedicatedVramGiB'
  capacityGiB?: number
  recommendedModelId?: string
}

export interface LlamaStatus {
  state: string
  modelId?: string
  modelLabel?: string
  endpoint?: string
  contextWindow?: number
  message?: string
}

export interface LocalDshVersions {
  localDsh: string
  dsh: string
  llamaCpp: string
  node: string
  pnpm: string
}

export interface LocalModelState {
  models: ModelStatus[]
  hardware: HardwareRecommendation
  llama: LlamaStatus
  providerReady: boolean
  versions: LocalDshVersions
}

const API = '/api/local-models'

export async function request<T>(path: string, body?: object): Promise<T> {
  const response = await fetch(`${API}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const value = await response.json() as T & { error?: string }
  if (!response.ok) throw new Error(value.error ?? `HTTP ${response.status}`)
  return value
}
