export const styles = String.raw`
.localDshSection {
  max-width: 760px;
  color: var(--dsw-alias-label-primary);
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.localDshSection__heading {
  margin: 0;
  font-size: 18px;
  font-weight: 600;
}
.localDshSection__intro {
  margin: 0;
  color: var(--dsw-alias-label-tertiary);
  font-size: 13px;
}
.localDshSection__tabs {
  border-bottom: 1px solid var(--dsw-alias-border-l2);
  display: flex;
  align-items: flex-end;
  gap: 22px;
  margin-top: 2px;
}
.localDshSection__tab {
  border: 0;
  padding: 7px 1px 9px;
  position: relative;
  background: transparent;
  color: var(--dsw-alias-label-tertiary);
  font: inherit;
  font-size: 13px;
  line-height: 20px;
  cursor: pointer;
}
.localDshSection__tab:hover,
.localDshSection__tab[data-active="true"] {
  color: var(--dsw-alias-label-primary);
}
.localDshSection__tab[data-active="true"]::after,
.localDshSection__tab:focus-visible::after {
  content: "";
  height: 2px;
  border-radius: 2px 2px 0 0;
  position: absolute;
  right: 0;
  bottom: -1px;
  left: 0;
  background: var(--dsw-alias-label-primary);
}
.localDshSection__tab:focus-visible {
  border-radius: 2px;
  outline: 2px solid var(--dsw-alias-state-business-primary);
  outline-offset: 2px;
  color: var(--dsw-alias-label-primary);
}
.localDshSection__panel {
  min-width: 0;
  padding-top: 2px;
}

.localDshModels {
  color: var(--dsw-alias-label-primary);
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.localDshModels__cardHead,
.localDshModels__actions {
  display: flex;
  align-items: center;
  gap: 10px;
}
.localDshModels__cardHead {
  justify-content: space-between;
}
.localDshModels h3,
.localDshModels p {
  margin: 0;
}
.localDshModels h3 {
  font-size: 14px;
  line-height: 22px;
  font-weight: 500;
}
.localDshModels__muted,
.localDshModels__meta {
  color: var(--dsw-alias-label-tertiary);
  font-size: 12px;
  line-height: 18px;
}
.localDshModels__error {
  color: var(--dsw-alias-state-error-primary);
  font-size: 12px;
  line-height: 18px;
}
.localDshModels__service,
.localDshModels__card {
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 12px;
  padding: 14px 16px;
}
.localDshModels__service {
  background: var(--dsw-alias-bg-module-platform);
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.localDshModels__list {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.localDshModels__card {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.localDshModels__badge {
  border: 1px solid var(--dsw-alias-border-l3);
  border-radius: 5px;
  padding: 1px 6px;
  color: var(--dsw-alias-label-secondary);
  font-size: 11px;
  line-height: 16px;
}
.localDshModels__actions {
  justify-content: flex-end;
  min-height: 32px;
}
.localDshModels button {
  box-sizing: border-box;
  min-width: 76px;
  height: 32px;
  border: none;
  border-radius: 16px;
  padding: 0 14px;
  font: inherit;
  font-size: 13px;
  cursor: pointer;
  background: var(--dsw-alias-button-primary-fill);
  color: var(--dsw-alias-label-primary-foreground);
}
.localDshModels button.localDshModels__secondary {
  border: 1px solid var(--dsw-alias-border-l2);
  background: transparent;
  color: var(--dsw-alias-label-primary);
}
.localDshModels button:hover:not(:disabled) {
  filter: brightness(.96);
}
.localDshModels button:disabled {
  opacity: .45;
  cursor: default;
}
.localDshModels button:focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary);
  outline-offset: 2px;
}
.localDshModels__progress {
  flex: 1;
  height: 5px;
  overflow: hidden;
  border-radius: 3px;
  background: var(--dsw-alias-border-l2);
}
.localDshModels__progress > span {
  display: block;
  height: 100%;
  background: var(--dsw-alias-brand-primary);
  transition: width .2s ease;
}
.localDshModels__progressGroup {
  display: flex;
  flex-direction: column;
  gap: 7px;
}
.localDshModels__progressRow {
  display: flex;
  align-items: center;
  gap: 8px;
}
.localDshModels__progressLabel,
.localDshModels__progressValue {
  color: var(--dsw-alias-label-tertiary);
  font-size: 11px;
  line-height: 16px;
}
.localDshModels__progressLabel {
  width: 24px;
}
.localDshModels__progressValue {
  width: 34px;
  text-align: right;
  font-variant-numeric: tabular-nums;
}

.localDshAbout {
  color: var(--dsw-alias-label-primary);
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.localDshAbout__error {
  margin: 0;
}
.localDshAbout__versions dt {
  color: var(--dsw-alias-label-tertiary);
  font-size: 12px;
  line-height: 18px;
}
.localDshAbout__versions {
  display: grid;
  grid-template-columns: max-content minmax(0, 1fr);
  align-items: baseline;
  column-gap: 24px;
  row-gap: 10px;
  margin: 0;
}
.localDshAbout__versions > div {
  display: contents;
}
.localDshAbout__versions dd {
  min-width: 0;
  margin: 0;
  overflow-wrap: anywhere;
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
  font-size: 12px;
  line-height: 18px;
}
.localDshAbout__error {
  color: var(--dsw-alias-state-error-primary);
  font-size: 12px;
  line-height: 18px;
}
@media (max-width: 560px) {
  .localDshAbout__versions {
    grid-template-columns: minmax(0, 1fr);
    row-gap: 14px;
  }
  .localDshAbout__versions > div {
    display: grid;
    gap: 2px;
  }
}
`
