import { useEffect, useState } from 'react'

import { type LocalDshVersions, request } from './api.ts'

interface VersionState {
  versions: LocalDshVersions
}

const VERSION_ROWS: ReadonlyArray<{ key: keyof LocalDshVersions; label: string }> = [
  { key: 'localDsh', label: 'Local DSH 版本' },
  { key: 'dsh', label: 'DeepSeek Harness 版本' },
  { key: 'llamaCpp', label: 'llama.cpp 版本' },
  { key: 'node', label: 'Node.js 版本' },
  { key: 'pnpm', label: 'pnpm 版本' },
]

export function AboutSection(): JSX.Element {
  const [versions, setVersions] = useState<LocalDshVersions | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let disposed = false
    void request<VersionState>('/state')
      .then((state) => {
        if (!disposed) setVersions(state.versions)
      })
      .catch((reason: unknown) => {
        if (!disposed) setError(reason instanceof Error ? reason.message : String(reason))
      })
    return () => { disposed = true }
  }, [])

  return <section className="localDshAbout" aria-label="版本和构建信息">
    {error !== null
      ? <p className="localDshAbout__error" role="alert">{error}</p>
      : <dl className="localDshAbout__versions" aria-busy={versions === null}>
          {VERSION_ROWS.map(({ key, label }) => <div key={key}>
            <dt>{label}</dt>
            <dd>{versions?.[key] ?? '正在读取…'}</dd>
          </div>)}
        </dl>}
  </section>
}
