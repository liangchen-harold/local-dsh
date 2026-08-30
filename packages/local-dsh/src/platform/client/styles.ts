export const styles = String.raw`
html, body {
  overscroll-behavior: none;
}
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
.localDshModels__cardHead > div {
  min-width: 0;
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
.localDshModels__badge--selected {
  border-color: var(--dsw-alias-brand-primary);
  color: var(--dsw-alias-brand-primary);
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
.localDshModels__serviceStatus,
.localDshModels__switchRow {
  display: flex;
  align-items: center;
  gap: 10px;
}
.localDshModels__serviceStatus {
  justify-content: space-between;
}
.localDshModels__switchRow {
  flex: none;
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  line-height: 18px;
}
.localDshModels button.localDshModels__switch {
  width: 38px;
  min-width: 38px;
  height: 22px;
  border: 1px solid var(--dsw-alias-border-l3);
  border-radius: 11px;
  padding: 2px;
  position: relative;
  background: var(--dsw-alias-border-l2);
  transition: background-color .16s ease, border-color .16s ease;
}
.localDshModels button.localDshModels__switch[aria-checked="true"] {
  border-color: var(--dsw-alias-brand-primary);
  background: var(--dsw-alias-brand-primary);
}
.localDshModels__switch > span {
  width: 16px;
  height: 16px;
  border-radius: 50%;
  display: block;
  background: var(--dsw-alias-label-primary-foreground);
  box-shadow: 0 1px 3px rgba(0, 0, 0, .22);
  transform: translateX(0);
  transition: transform .16s ease;
}
.localDshModels__switch[aria-checked="true"] > span {
  transform: translateX(16px);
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

.localDshMarketplace {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.localDshMarketplace header {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.localDshMarketplace h3,
.localDshMarketplace p {
  margin: 0;
}
.localDshMarketplace h3 {
  font-size: 14px;
  font-weight: 500;
  line-height: 22px;
}
.localDshMarketplace header p,
.localDshMarketplace__copy > span:last-child {
  color: var(--dsw-alias-label-tertiary);
  font-size: 12px;
  line-height: 18px;
}
.localDshMarketplace__options {
  display: grid;
  gap: 8px;
}
.localDshMarketplace__option {
  position: relative;
  width: 100%;
  box-sizing: border-box;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 10px;
  padding: 12px 14px;
  display: flex;
  align-items: center;
  gap: 11px;
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary);
  font: inherit;
  text-align: left;
  transition: border-color .16s ease, background-color .16s ease;
}
.localDshMarketplace__option[data-selectable="true"]:hover {
  border-color: var(--dsw-alias-brand-primary);
}
.localDshMarketplace__option[data-selected="true"] {
  border-color: var(--dsw-alias-brand-primary);
  background: var(--dsw-alias-bg-module-platform);
}
.localDshMarketplace__optionControl {
  position: absolute;
  z-index: 0;
  inset: 0;
  width: 100%;
  height: 100%;
  border: 0;
  border-radius: inherit;
  padding: 0;
  background: transparent;
  cursor: pointer;
}
.localDshMarketplace__optionControl:focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary);
  outline-offset: 2px;
}
.localDshMarketplace__optionControl:disabled {
  cursor: default;
}
.localDshMarketplace__option[data-disabled="true"] {
  opacity: .62;
}
.localDshMarketplace__choice {
  position: relative;
  z-index: 1;
  width: 16px;
  height: 16px;
  box-sizing: border-box;
  border: 1px solid var(--dsw-alias-border-l3);
  border-radius: 50%;
  padding: 3px;
  flex: none;
  pointer-events: none;
}
.localDshMarketplace__choice > span {
  width: 100%;
  height: 100%;
  border-radius: 50%;
  display: block;
  background: transparent;
}
.localDshMarketplace__option[data-selected="true"] .localDshMarketplace__choice {
  border-color: var(--dsw-alias-brand-primary);
}
.localDshMarketplace__option[data-selected="true"] .localDshMarketplace__choice > span {
  background: var(--dsw-alias-brand-primary);
}
.localDshMarketplace__copy {
  position: relative;
  z-index: 1;
  min-width: 0;
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 2px;
  pointer-events: none;
}
.localDshMarketplace__copy strong {
  font-size: 13px;
  font-weight: 500;
  line-height: 20px;
}
.localDshMarketplace__title {
  display: flex;
  align-items: baseline;
  gap: 6px;
}
.localDshMarketplace__details {
  pointer-events: auto;
  color: var(--dsw-alias-label-tertiary);
  font-size: 12px;
  line-height: 18px;
  text-decoration: underline;
  text-underline-offset: 2px;
}
.localDshMarketplace__details:hover {
  color: var(--dsw-alias-brand-primary);
}
.localDshMarketplace__details:focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary);
  outline-offset: 2px;
}
.localDshMarketplace__updating,
.localDshMarketplace__error {
  color: var(--dsw-alias-label-tertiary);
  font-size: 12px;
  line-height: 18px;
}
.localDshMarketplace__updating {
  position: relative;
  z-index: 1;
  pointer-events: none;
}
.localDshMarketplace__error {
  color: var(--dsw-alias-state-error-primary);
}
.localDshMarketplace__refreshDialog footer button:focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary);
  outline-offset: 2px;
}
.localDshMarketplace__refreshDialog {
  box-sizing: border-box;
  width: min(440px, calc(100vw - 40px));
  max-width: none;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 14px;
  padding: 0;
  overflow: hidden;
  background: var(--dsw-alias-bg-module-platform);
  color: var(--dsw-alias-label-primary);
  box-shadow: 0 20px 60px rgba(0, 0, 0, .24);
}
.localDshMarketplace__refreshDialog::backdrop {
  background: rgba(0, 0, 0, .38);
  backdrop-filter: blur(2px);
}
.localDshMarketplace__refreshDialogPanel {
  padding: 20px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.localDshMarketplace__refreshDialog h3,
.localDshMarketplace__refreshDialog p {
  margin: 0;
}
.localDshMarketplace__refreshDialog h3 {
  font-size: 16px;
  font-weight: 600;
  line-height: 24px;
}
.localDshMarketplace__refreshDialog p {
  color: var(--dsw-alias-label-secondary);
  font-size: 13px;
  line-height: 20px;
}
.localDshMarketplace__refreshDialog footer {
  margin-top: 8px;
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
.localDshMarketplace__refreshDialog footer button {
  min-width: 84px;
  height: 32px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 16px;
  padding: 0 14px;
  background: transparent;
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 13px;
  cursor: pointer;
}
.localDshMarketplace__refreshDialog footer button:last-child {
  border-color: transparent;
  background: var(--dsw-alias-button-primary-fill);
  color: var(--dsw-alias-label-primary-foreground);
}
.localDshModels__progressLabel {
  width: 24px;
}
.localDshModels__progressValue {
  width: 34px;
  text-align: right;
  font-variant-numeric: tabular-nums;
}

.localDshOnboarding {
  box-sizing: border-box;
  width: min(740px, calc(100vw - 32px));
  max-width: none;
  height: min(620px, calc(100vh - 32px));
  max-height: none;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 18px;
  padding: 0;
  overflow: hidden;
  background: var(--dsw-alias-bg-module-platform);
  color: var(--dsw-alias-label-primary);
  box-shadow: 0 24px 72px rgba(0, 0, 0, .28);
}
.localDshOnboarding:focus,
.localDshAbout__licenseDialog:focus,
.localDshMarketplace__refreshDialog:focus {
  outline: none;
}
.localDshOnboarding::backdrop {
  background: rgba(0, 0, 0, .48);
  backdrop-filter: blur(5px);
}
.localDshOnboarding__panel {
  box-sizing: border-box;
  height: 100%;
  min-height: 0;
  padding: 28px;
  display: grid;
  grid-template-rows: auto minmax(0, 1fr) auto auto;
  gap: 22px;
}
.localDshOnboarding header,
.localDshOnboarding__failure {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.localDshOnboarding p,
.localDshOnboarding h2 {
  margin: 0;
}
.localDshOnboarding__eyebrow {
  color: var(--dsw-alias-brand-primary);
  font-size: 11px;
  font-weight: 600;
  line-height: 16px;
  letter-spacing: .08em;
  text-transform: uppercase;
}
.localDshOnboarding__step {
  color: var(--dsw-alias-label-tertiary);
  font-size: 12px;
  line-height: 18px;
}
.localDshOnboarding h2 {
  font-size: 22px;
  font-weight: 600;
  line-height: 30px;
}
.localDshOnboarding header > p:last-child,
.localDshOnboarding__footnote {
  color: var(--dsw-alias-label-tertiary);
  font-size: 13px;
  line-height: 20px;
}
.localDshOnboarding__body {
  box-sizing: border-box;
  min-height: 0;
  overflow-y: auto;
  scrollbar-gutter: stable;
  display: flex;
  flex-direction: column;
  gap: 18px;
  border-radius: 12px;
  padding: 16px 12px 16px 16px;
  background: var(--dsw-alias-bg-layer-1);
  background: color-mix(in srgb, var(--dsw-alias-bg-module-platform) 96%, var(--dsw-alias-label-primary));
  scrollbar-color: var(--dsw-alias-border-l3) transparent;
  scrollbar-width: thin;
}
.localDshOnboarding__body::-webkit-scrollbar {
  width: 8px;
}
.localDshOnboarding__body::-webkit-scrollbar-track {
  background: transparent;
}
.localDshOnboarding__body::-webkit-scrollbar-thumb {
  border: 2px solid transparent;
  border-radius: 999px;
  background: var(--dsw-alias-border-l3);
  background-clip: padding-box;
}
.localDshOnboarding__choices {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}
.localDshOnboarding__localSetup {
  display: flex;
  flex-direction: column;
  gap: 18px;
}
.localDshOnboarding__marketplace {
  display: flex;
  flex-direction: column;
  gap: 18px;
}
.localDshOnboarding__actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
.localDshOnboarding__actions button {
  min-height: 36px;
  border-radius: 18px;
  padding: 0 16px;
  border: 1px solid var(--dsw-alias-border-l2);
  background: transparent;
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
}
.localDshOnboarding__actions button.localDshOnboarding__primaryAction {
  border-color: transparent;
  background: var(--dsw-alias-button-primary-fill);
  color: var(--dsw-alias-label-primary-foreground);
}
.localDshOnboarding__choices button {
  min-height: 176px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 14px;
  padding: 18px;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 9px;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font: inherit;
  font-size: 13px;
  line-height: 20px;
  text-align: left;
  cursor: pointer;
}
.localDshOnboarding__choices button:hover:not(:disabled) {
  border-color: var(--dsw-alias-brand-primary);
}
.localDshOnboarding__choices button[aria-pressed="true"] {
  border-color: var(--dsw-alias-brand-primary);
  background: var(--dsw-alias-bg-module-platform);
}
.localDshOnboarding__choices strong {
  margin-top: auto;
  color: var(--dsw-alias-brand-primary);
  font-size: 13px;
  font-weight: 600;
}
.localDshOnboarding__choiceTitle {
  color: var(--dsw-alias-label-primary);
  font-size: 16px;
  font-weight: 600;
  line-height: 24px;
}
.localDshOnboarding button:focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary);
  outline-offset: 2px;
}
.localDshOnboarding button:disabled {
  opacity: .55;
  cursor: default;
}
.localDshOnboarding__failure {
  align-items: stretch;
}
.localDshOnboarding__failure button {
  min-height: 38px;
  border-radius: 19px;
  padding: 0 18px;
  font: inherit;
  font-size: 13px;
  cursor: pointer;
}
.localDshOnboarding__failure button {
  border: 0;
  background: var(--dsw-alias-button-primary-fill);
  color: var(--dsw-alias-label-primary-foreground);
}
.localDshOnboarding__error,
.localDshOnboarding__failure {
  color: var(--dsw-alias-state-error-primary);
  font-size: 13px;
  line-height: 20px;
}
.localDshOnboarding__footnote {
  border-top: 1px solid var(--dsw-alias-border-l2);
  padding-top: 16px;
}

@media (max-width: 560px) {
  .localDshOnboarding__panel {
    padding: 22px;
  }
  .localDshOnboarding__choices {
    grid-template-columns: 1fr;
  }
  .localDshOnboarding__choices button {
    min-height: 148px;
  }
  .localDshModels__cardHead {
    align-items: flex-start;
  }
  .localDshModels__serviceStatus {
    align-items: flex-start;
    flex-direction: column;
  }
}

@media (prefers-reduced-motion: reduce) {
  .localDshModels button.localDshModels__switch,
  .localDshModels__switch > span {
    transition: none;
  }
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
