export function getEditHistoryDialog(): Element | undefined {
  return Array.from(document.querySelectorAll('dialog[open], .ty-modal-overlay, [aria-modal="true"]'))
    .findLast((dialog) => !dialog.closest("[hidden], [inert]"));
}

export function isNativeEditHistoryTarget(target: Element | null): boolean {
  return target instanceof HTMLElement && (
    target.matches("input, textarea, select") ||
    (target.isContentEditable && !target.matches(".ProseMirror"))
  );
}

export function runNativeEditHistory(
  action: "undo" | "redo",
  applyDocumentHistory?: (redo: boolean) => void,
): void {
  const dialog = getEditHistoryDialog();
  const focused = document.activeElement;
  if ((!dialog || dialog.contains(focused)) && isNativeEditHistoryTarget(focused)) {
    document.execCommand(action);
    return;
  }

  if (dialog) {
    if (dialog.matches(".uml-editor")) {
      dialog.querySelector<HTMLButtonElement>(`#uml-${action}`)?.click();
    }
    return;
  }

  applyDocumentHistory?.(action === "redo");
}
