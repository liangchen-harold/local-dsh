export const styles = String.raw`
.localDshModels {
  max-width: 760px;
  color: var(--dsw-alias-label-primary);
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.localDshModels__header,
.localDshModels__serviceHead,
.localDshModels__cardHead,
.localDshModels__actions {
  display: flex;
  align-items: center;
  gap: 10px;
}
.localDshModels__header,
.localDshModels__serviceHead,
.localDshModels__cardHead {
  justify-content: space-between;
}
.localDshModels h2,
.localDshModels h3,
.localDshModels p {
  margin: 0;
}
.localDshModels h2 {
  font-size: 18px;
  line-height: 28px;
  font-weight: 600;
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
`
