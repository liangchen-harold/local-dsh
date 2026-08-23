import { useEffect, useState } from 'react'

import { type LocalDshVersions, request } from './api.ts'
import type { LocalDshLocaleKey, LocalDshTranslate } from './locale.ts'

interface VersionState {
  versions: LocalDshVersions
}

const VERSION_ROWS: ReadonlyArray<{ key: keyof LocalDshVersions; label: LocalDshLocaleKey }> = [
  { key: 'localDsh', label: 'version.localDsh' },
  { key: 'dsh', label: 'version.dsh' },
  { key: 'llamaCpp', label: 'version.llamaCpp' },
  { key: 'node', label: 'version.node' },
  { key: 'pnpm', label: 'version.pnpm' },
]

export function AboutSection({ t }: { t: LocalDshTranslate }): JSX.Element {
  const [versions, setVersions] = useState<LocalDshVersions | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let disposed = false
    void request<VersionState>('/state')
      .then((state) => {
        if (!disposed) {
          setVersions(state.versions)
          setFailed(false)
        }
      })
      .catch(() => {
        if (!disposed) setFailed(true)
      })
    return () => { disposed = true }
  }, [])

  return <section className="localDshAbout" aria-label={t('about.aria')}>
    {failed
      ? <p className="localDshAbout__error" role="alert">{t('error.versionLoad')}</p>
      : <dl className="localDshAbout__versions" aria-busy={versions === null}>
          {VERSION_ROWS.map(({ key, label }) => <div key={key}>
            <dt>{t(label)}</dt>
            <dd>{versions?.[key] ?? t('status.reading')}</dd>
          </div>)}
        </dl>}
  </section>
}
