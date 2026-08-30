import { useEffect, useId, useRef, useState } from 'react'

import type { LocalDshVersions } from '../types.ts'
import { request } from '../../../platform/client/api.ts'
import { containNestedDialogEscape } from '../../../platform/client/dialog.ts'
import { LICENSE_DETAILS, type LicenseProjectKey } from '../licenseDetails.ts'
import type { LocalDshLocaleKey, LocalDshTranslate } from '../../../platform/client/locale.ts'

interface VersionState {
  versions: LocalDshVersions
}

const VERSION_ROWS: ReadonlyArray<{
  key: keyof LocalDshVersions & LicenseProjectKey
  label: LocalDshLocaleKey
}> = [
  { key: 'localDsh', label: 'version.localDsh' },
  { key: 'dsh', label: 'version.dsh' },
  { key: 'llamaCpp', label: 'version.llamaCpp' },
  { key: 'node', label: 'version.node' },
  { key: 'pnpm', label: 'version.pnpm' },
]

export function AboutSection({ t }: { t: LocalDshTranslate }): JSX.Element {
  const [versions, setVersions] = useState<LocalDshVersions | null>(null)
  const [failed, setFailed] = useState(false)
  const [selectedProject, setSelectedProject] = useState<LicenseProjectKey | null>(null)
  const dialogRef = useRef<HTMLDialogElement>(null)
  const dialogTitleId = useId()
  const noticeTitleId = useId()
  const licenseTextTitleId = useId()

  const selectedRow = VERSION_ROWS.find(({ key }) => key === selectedProject)
  const selectedDetail = selectedProject === null ? null : LICENSE_DETAILS[selectedProject]
  const selectedProjectName = selectedRow === undefined ? '' : t(selectedRow.label)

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

  useEffect(() => {
    const dialog = dialogRef.current
    if (dialog === null) return
    if (selectedDetail !== null && !dialog.open) {
      dialog.showModal()
      dialog.focus({ preventScroll: true })
    }
    if (selectedDetail === null && dialog.open) dialog.close()
  }, [selectedDetail])

  return <section className="localDshAbout" aria-label={t('about.aria')}>
    {failed
      ? <p className="localDshAbout__error" role="alert">{t('error.versionLoad')}</p>
      : <div className="localDshAbout__tableWrap">
          <table className="localDshAbout__versions" aria-busy={versions === null}>
            <thead>
              <tr>
                <th scope="col">{t('about.project')}</th>
                <th scope="col">{t('about.version')}</th>
                <th scope="col">{t('about.license')}</th>
              </tr>
            </thead>
            <tbody>
              {VERSION_ROWS.map(({ key, label }) => <tr key={key}>
                <th scope="row">{t(label)}</th>
                <td>{versions === null
                  ? t('status.reading')
                  : key === 'llamaCpp' && versions.llamaCpp === null
                    ? t('version.notIncluded')
                    : versions[key]}</td>
                <td>
                  <button
                    type="button"
                    className="localDshAbout__licenseButton"
                    aria-haspopup="dialog"
                    aria-label={t('license.open', { project: t(label) })}
                    onClick={() => { setSelectedProject(key) }}
                  >
                    {LICENSE_DETAILS[key].name}
                  </button>
                </td>
              </tr>)}
            </tbody>
          </table>
        </div>}
    <dialog
      ref={dialogRef}
      className="localDshAbout__licenseDialog"
      tabIndex={-1}
      aria-labelledby={dialogTitleId}
      onKeyDown={containNestedDialogEscape}
      onClose={() => { setSelectedProject(null) }}
      onClick={(event) => {
        if (event.target === event.currentTarget) event.currentTarget.close()
      }}
    >
      {selectedDetail === null
        ? null
        : <div className="localDshAbout__dialogPanel">
            <header className="localDshAbout__dialogHeader">
              <div>
                <p>{selectedDetail.name}</p>
                <h3 id={dialogTitleId}>{t('license.title', { project: selectedProjectName })}</h3>
              </div>
              <button
                type="button"
                className="localDshAbout__dialogClose"
                aria-label={t('license.close')}
                onClick={() => { dialogRef.current?.close() }}
              >×</button>
            </header>
            <div className="localDshAbout__dialogBody">
              <section aria-labelledby={noticeTitleId}>
                <h4 id={noticeTitleId}>{t('license.notice')}</h4>
                <pre className="localDshAbout__noticeText">{selectedDetail.notice}</pre>
              </section>
              <section aria-labelledby={licenseTextTitleId}>
                <h4 id={licenseTextTitleId}>{t('license.text')}</h4>
                <pre className="localDshAbout__licenseText">{selectedDetail.text}</pre>
              </section>
            </div>
            <footer className="localDshAbout__dialogFooter">
              <button type="button" onClick={() => { dialogRef.current?.close() }}>
                {t('license.close')}
              </button>
            </footer>
          </div>}
    </dialog>
  </section>
}
