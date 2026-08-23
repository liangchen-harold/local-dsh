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
.localDshModels__card[data-hardware-status="discouraged"] {
  opacity: .52;
}
.localDshModels__badges {
  display: inline-flex;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
}
.localDshModels__badge {
  border: 1px solid var(--dsw-alias-border-l3);
  border-radius: 5px;
  padding: 1px 6px;
  color: var(--dsw-alias-label-secondary);
  font-size: 11px;
  line-height: 16px;
}
.localDshModels__badge--recommended {
  border-color: var(--dsw-alias-state-success-primary);
  background: var(--dsw-alias-state-success-tertiary);
  color: var(--dsw-alias-state-success-primary);
}
.localDshModels__hardwareWarning {
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  line-height: 18px;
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
.localDshAbout__tableWrap {
  min-width: 0;
  overflow-x: auto;
}
.localDshAbout__versions {
  width: 100%;
  min-width: 460px;
  border-collapse: collapse;
  table-layout: fixed;
  font-size: 12px;
  line-height: 18px;
}
.localDshAbout__versions th,
.localDshAbout__versions td {
  border-bottom: 1px solid var(--dsw-alias-border-l2);
  padding: 10px 12px;
  overflow-wrap: anywhere;
  text-align: left;
  vertical-align: baseline;
}
.localDshAbout__versions thead th {
  padding-top: 7px;
  color: var(--dsw-alias-label-tertiary);
  font-weight: 500;
}
.localDshAbout__versions tbody th {
  width: 42%;
  font-weight: 400;
}
.localDshAbout__versions td {
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
  font-variant-numeric: tabular-nums;
}
.localDshAbout__versions th:first-child,
.localDshAbout__versions td:first-child {
  padding-left: 0;
}
.localDshAbout__versions th:last-child,
.localDshAbout__versions td:last-child {
  width: 96px;
  padding-right: 0;
}
.localDshAbout__versions tbody tr:last-child th,
.localDshAbout__versions tbody tr:last-child td {
  border-bottom: 0;
}
.localDshAbout__licenseButton {
  border: 0;
  border-radius: 3px;
  padding: 1px 2px;
  background: transparent;
  color: var(--dsw-alias-brand-primary);
  font: inherit;
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
  text-decoration: underline;
  text-decoration-color: color-mix(in srgb, currentColor 45%, transparent);
  text-underline-offset: 3px;
  cursor: pointer;
}
.localDshAbout__licenseButton:hover {
  text-decoration-color: currentColor;
}
.localDshAbout__licenseButton:focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary);
  outline-offset: 2px;
}
.localDshAbout__licenseDialog {
  box-sizing: border-box;
  width: min(720px, calc(100vw - 40px));
  max-width: none;
  max-height: min(760px, calc(100vh - 40px));
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 14px;
  padding: 0;
  overflow: hidden;
  background: var(--dsw-alias-bg-module-platform);
  color: var(--dsw-alias-label-primary);
  box-shadow: 0 20px 60px rgba(0, 0, 0, .24);
}
.localDshAbout__licenseDialog::backdrop {
  background: rgba(0, 0, 0, .38);
  backdrop-filter: blur(2px);
}
.localDshAbout__dialogPanel {
  max-height: min(760px, calc(100vh - 40px));
  display: flex;
  flex-direction: column;
}
.localDshAbout__dialogHeader,
.localDshAbout__dialogFooter {
  flex: none;
  background: var(--dsw-alias-bg-module-platform);
}
.localDshAbout__dialogHeader {
  border-bottom: 1px solid var(--dsw-alias-border-l2);
  padding: 16px 18px 14px 20px;
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
}
.localDshAbout__dialogHeader p,
.localDshAbout__dialogHeader h3,
.localDshAbout__dialogBody h4,
.localDshAbout__dialogBody pre {
  margin: 0;
}
.localDshAbout__dialogHeader p {
  color: var(--dsw-alias-label-tertiary);
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
  font-size: 11px;
  line-height: 16px;
}
.localDshAbout__dialogHeader h3 {
  margin-top: 2px;
  font-size: 16px;
  font-weight: 600;
  line-height: 24px;
}
.localDshAbout__dialogClose {
  width: 32px;
  height: 32px;
  flex: none;
  border: 0;
  border-radius: 16px;
  padding: 0;
  background: transparent;
  color: var(--dsw-alias-label-tertiary);
  font: inherit;
  font-size: 22px;
  line-height: 30px;
  cursor: pointer;
}
.localDshAbout__dialogClose:hover {
  background: var(--dsw-alias-border-l2);
  color: var(--dsw-alias-label-primary);
}
.localDshAbout__dialogClose:focus-visible,
.localDshAbout__dialogFooter button:focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary);
  outline-offset: 2px;
}
.localDshAbout__dialogBody {
  min-height: 0;
  padding: 18px 20px 20px;
  overflow: auto;
  display: flex;
  flex-direction: column;
  gap: 20px;
}
.localDshAbout__dialogBody section {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.localDshAbout__dialogBody h4 {
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  font-weight: 500;
  line-height: 18px;
}
.localDshAbout__noticeText,
.localDshAbout__licenseText {
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 8px;
  padding: 12px 14px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  background: var(--dsw-alias-bg-module-platform);
  color: var(--dsw-alias-label-secondary);
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
  font-size: 11px;
  line-height: 17px;
}
.localDshAbout__dialogFooter {
  border-top: 1px solid var(--dsw-alias-border-l2);
  padding: 12px 20px;
  display: flex;
  justify-content: flex-end;
}
.localDshAbout__dialogFooter button {
  min-width: 76px;
  height: 32px;
  border: 0;
  border-radius: 16px;
  padding: 0 16px;
  background: var(--dsw-alias-button-primary-fill);
  color: var(--dsw-alias-label-primary-foreground);
  font: inherit;
  font-size: 13px;
  cursor: pointer;
}
.localDshAbout__error {
  color: var(--dsw-alias-state-error-primary);
  font-size: 12px;
  line-height: 18px;
}
`
