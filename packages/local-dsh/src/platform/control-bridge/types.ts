/// Rust/TS 边界契约：Control Bridge 的请求/响应类型。
/// 两种语言各自定义，通过契约测试保证结构一致。

export interface BridgeReply {
  status: number
  body: string
}

export class ControlError extends Error {
  constructor(message: string, readonly code?: string) {
    super(message)
  }
}

export interface LlamaStatus {
  state: string
  modelId?: string
  modelAlias?: string
  modelLabel?: string
  endpoint?: string
  contextWindow?: number
  message?: string
}

export interface BridgeModelStatus {
  id: string
  installed: boolean
  downloading: boolean
}

export interface BridgeState {
  runtime: {
    edition: 'lite' | 'full'
  }
  models: BridgeModelStatus[]
  hardware: {
    platform: string
    backend?: string
    capacityMetric?: 'unifiedMemoryGiB' | 'dedicatedVramGiB'
    capacityGiB?: number
    recommendedModelId?: string
  }
  llama: LlamaStatus
  legacySelectedModelId?: string
  versions: {
    localDsh: string
    dsh: string
    llamaCpp: string | null
    node: string
    pnpm: string
  }
}
