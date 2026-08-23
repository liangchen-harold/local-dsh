import { useEffect, useId, useRef, useState } from 'react'

import { AboutSection } from './AboutSection.tsx'
import { LocalModelsSection } from './LocalModelsSection.tsx'

type TabId = 'models' | 'about'

const TABS: ReadonlyArray<{ id: TabId; label: string }> = [
  { id: 'models', label: '模型' },
  { id: 'about', label: '关于' },
]

export function LocalDshSection(): JSX.Element {
  const tabsId = useId()
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([])
  const [activeId, setActiveId] = useState<TabId>('models')
  const [visitedIds, setVisitedIds] = useState<ReadonlySet<TabId>>(() => new Set(['models']))

  useEffect(() => {
    setVisitedIds((previous) => {
      if (previous.has(activeId)) return previous
      return new Set([...previous, activeId])
    })
  }, [activeId])

  return <section className="localDshSection">
    <h2 className="localDshSection__heading">Local DSH</h2>
    <p className="localDshSection__intro">管理 Local DSH 使用的模型和桌面运行环境。</p>

    <div className="localDshSection__tabs" role="tablist" aria-label="Local DSH 设置">
      {TABS.map((tab, index) => {
        const selected = tab.id === activeId
        return <button
          ref={(element) => { tabRefs.current[index] = element }}
          id={`${tabsId}-tab-${tab.id}`}
          key={tab.id}
          type="button"
          role="tab"
          className="localDshSection__tab"
          aria-selected={selected}
          aria-controls={`${tabsId}-panel-${tab.id}`}
          data-active={selected ? 'true' : undefined}
          tabIndex={selected ? 0 : -1}
          onClick={() => { setActiveId(tab.id) }}
          onKeyDown={(event) => {
            let nextIndex: number
            switch (event.key) {
              case 'ArrowRight':
                nextIndex = (index + 1) % TABS.length
                break
              case 'ArrowLeft':
                nextIndex = (index - 1 + TABS.length) % TABS.length
                break
              case 'Home':
                nextIndex = 0
                break
              case 'End':
                nextIndex = TABS.length - 1
                break
              default:
                return
            }
            event.preventDefault()
            const nextTab = TABS[nextIndex]
            setActiveId(nextTab.id)
            tabRefs.current[nextIndex]?.focus()
          }}
        >{tab.label}</button>
      })}
    </div>

    {TABS.filter((tab) => tab.id === activeId || visitedIds.has(tab.id)).map((tab) => {
      const selected = tab.id === activeId
      return <div
        id={`${tabsId}-panel-${tab.id}`}
        key={tab.id}
        className="localDshSection__panel"
        role="tabpanel"
        aria-labelledby={`${tabsId}-tab-${tab.id}`}
        hidden={!selected}
      >
        {tab.id === 'models' ? <LocalModelsSection /> : <AboutSection />}
      </div>
    })}
  </section>
}
