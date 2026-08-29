import z from '@deepseek-ai/schemastery'

export const PROVIDER_ID = 'local-llama'
export const LOCAL_API_KEY_ENV = 'LOCAL_DSH_LLAMA_API_KEY'
export const MODEL_ID_PATTERN = /^[a-z0-9][a-z0-9._-]{0,127}$/

/// local-models 在聚合设置中持有的字段 schema（由 `app/settings.ts` 组装）。
export const localInferenceFields = {
  localInference: z.object({
    enabled: z.boolean().default(false),
    modelId: z.string().pattern(MODEL_ID_PATTERN),
  }),
}
