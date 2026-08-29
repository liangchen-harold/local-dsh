export function createStartupLogDialog({
  dialog,
  log,
  prompt,
  report,
  onDismiss,
  onReport,
}) {
  function render({ startupLog, copy, visible }) {
    if (!visible || typeof startupLog !== 'string') {
      if (dialog.open) dialog.close();
      return;
    }

    prompt.textContent = copy.prompt;
    log.textContent = startupLog || copy.empty;
    report.textContent = copy.report;
    if (!dialog.open) {
      dialog.showModal();
      dialog.focus({ preventScroll: true });
    }
  }

  report.addEventListener('click', () => onReport());
  dialog.addEventListener('cancel', () => onDismiss());

  return { render };
}
