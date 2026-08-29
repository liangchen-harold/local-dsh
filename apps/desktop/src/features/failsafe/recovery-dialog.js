export function createPluginRecoveryDialog({
  dialog,
  prefix,
  packageName,
  suffix,
  question,
  confirm,
  cancel,
  onConfirm,
  onCancel,
}) {
  let busy = false;

  function render({ recovery, copy, visible }) {
    if (!visible || !recovery) {
      if (dialog.open) dialog.close();
      return;
    }

    prefix.textContent = copy.prefix;
    packageName.textContent = recovery.packageName;
    suffix.textContent = copy.suffix;
    question.textContent = copy.question;
    confirm.textContent = copy.confirm;
    cancel.textContent = copy.cancel;
    confirm.disabled = busy;
    cancel.disabled = busy;

    if (!dialog.open) {
      dialog.showModal();
      dialog.focus({ preventScroll: true });
    }
  }

  confirm.addEventListener('click', () => {
    if (busy) return;
    busy = true;
    confirm.disabled = true;
    cancel.disabled = true;
    onConfirm();
  });

  cancel.addEventListener('click', () => {
    if (busy) return;
    dialog.close();
    onCancel();
  });

  dialog.addEventListener('cancel', (event) => {
    if (busy) {
      event.preventDefault();
      return;
    }
    onCancel();
  });

  return {
    resetBusy() {
      busy = false;
    },
    render,
  };
}
