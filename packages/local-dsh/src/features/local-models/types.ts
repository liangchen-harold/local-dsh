import type { LlamaStatus } from '../../platform/control-bridge/types.ts'

export type { LlamaStatus } from '../../platform/control-bridge/types.ts'

export interface LocalInferenceSettings {
  enabled: boolean
  modelId?: string
}

/// local-models 操作所需的聚合设置最小契约（只含本领域字段）。
export interface LocalModelsSettingsScope {
  localInference: LocalInferenceSettings
}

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
