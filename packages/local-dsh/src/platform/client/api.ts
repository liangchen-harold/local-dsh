/// React 侧访问插件同源 API 的通用请求层。

const API = '/api/local-models'

export class RequestError extends Error {
  constructor(message: string, readonly code?: string) {
    super(message)
  }
}

export async function request<T>(path: string, body?: object): Promise<T> {
  const response = await fetch(`${API}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const value = await response.json() as T & { error?: string; code?: string }
  if (!response.ok) {
    throw new RequestError(value.error ?? `HTTP ${response.status}`, value.code)
  }
  return value
}
