import type { Marketplace } from '../types.ts'
import type { LocalDshLocaleKey, LocalDshTranslate } from '../../../platform/client/locale.ts'

interface MarketplaceOption {
  id: Marketplace
  title: LocalDshLocaleKey
  description: LocalDshLocaleKey
  url?: string
}

export const MARKETPLACE_OPTIONS: ReadonlyArray<MarketplaceOption> = [
  { id: 'none', title: 'marketplace.none.title', description: 'marketplace.none.description' },
  { id: 'dshmarket', title: 'marketplace.dshmarket.title', description: 'marketplace.dshmarket.description', url: 'https://github.com/dsh-market/dsh-market' },
]

interface Props {
  t: LocalDshTranslate
  ariaLabel: string
  selected: Marketplace | null
  pending?: Marketplace | null
  disabled?: boolean
  disableSelected?: boolean
  showPending?: boolean
  onSelect: (marketplace: Marketplace) => void
}

export function MarketplaceOptions({
  t,
  ariaLabel,
  selected,
  pending = null,
  disabled = false,
  disableSelected = false,
  showPending = false,
  onSelect,
}: Props): JSX.Element {
  return <div className="localDshMarketplace__options" role="radiogroup" aria-label={ariaLabel}>
    {MARKETPLACE_OPTIONS.map((option) => {
      const isSelected = option.id === selected
      const busy = pending === option.id
      const selectionDisabled = disabled || (disableSelected && isSelected)
      return <div
        key={option.id}
        className="localDshMarketplace__option"
        data-selected={isSelected}
        data-disabled={disabled}
        data-selectable={!selectionDisabled}
      >
        <button
          type="button"
          className="localDshMarketplace__optionControl"
          role="radio"
          aria-label={t(option.title)}
          aria-checked={isSelected}
          disabled={selectionDisabled}
          onClick={() => { onSelect(option.id) }}
        />
        <span className="localDshMarketplace__choice" aria-hidden="true"><span /></span>
        <span className="localDshMarketplace__copy">
          <span className="localDshMarketplace__title">
            <strong>{t(option.title)}</strong>
            {option.url !== undefined && <a className="localDshMarketplace__details" href={option.url} target="_blank" rel="noreferrer">{t('marketplace.details')}</a>}
          </span>
          <span>{t(option.description)}</span>
        </span>
        {showPending && busy && <span className="localDshMarketplace__updating">{t('marketplace.updating')}</span>}
      </div>
    })}
  </div>
}
