// Keep the preferred width separate from the space available right now.
// Temporarily opening the assistant must not discard a user's wider choice.
export function installSidebarResize(sidebar: HTMLElement, baseline = 260) {
  const host = sidebar.parentElement!;
  const key = "markweave.sidebar.width.v1";
  const handle = document.createElement("div");
  handle.className = "mw-sidebar-resize";
  handle.tabIndex = 0;
  handle.setAttribute("role", "separator");
  handle.setAttribute("aria-label", "调整左侧栏宽度");
  handle.setAttribute("aria-orientation", "vertical");
  handle.setAttribute("aria-controls", sidebar.id);
  handle.title = "拖动调整侧栏宽度，双击恢复默认宽度";
  sidebar.append(handle);
  let preferred = baseline;
  try {
    const saved = Number(localStorage.getItem(key));
    if (Number.isFinite(saved) && saved >= 200 && saved <= 640) preferred = saved;
  } catch { /* Width can still be adjusted when storage is unavailable. */ }

  let width = 0, max = 640;
  let drag: { id: number; x: number; width: number; initial: number } | undefined;
  function fit() {
    const panel = host.querySelector<HTMLElement>(":scope > .mw-ai-host.is-open");
    const docked = panel && !["absolute", "fixed"].includes(getComputedStyle(panel).position);
    const available = (host.clientWidth || window.innerWidth) - (docked ? panel.offsetWidth : 0);
    max = Math.max(200, Math.min(640, available - 350));
    width = Math.round(Math.max(200, Math.min(preferred, max)));
    sidebar.style.setProperty("--sidebar-width", width + "px");
    handle.setAttribute("aria-valuemin", "200");
    handle.setAttribute("aria-valuemax", String(max));
    handle.setAttribute("aria-valuenow", String(width));
    handle.setAttribute("aria-valuetext", width + " 像素");
  }
  function save() {
    try { localStorage.setItem(key, String(preferred)); } catch { /* session only */ }
  }
  function adjust(value: number) {
    preferred = Math.round(Math.max(200, Math.min(value, max)));
    fit();
  }
  function finish(cancel: boolean) {
    if (!drag) return;
    const { id, initial } = drag;
    drag = undefined;
    sidebar.classList.remove("is-resizing");
    if (handle.hasPointerCapture?.(id)) handle.releasePointerCapture(id);
    if (cancel) { preferred = initial; fit(); }
    else save();
  }
  handle.addEventListener("pointerdown", event => {
    if (event.button !== 0 || drag || sidebar.classList.contains("collapsed")) return;
    event.preventDefault();
    fit();
    drag = { id: event.pointerId, x: event.clientX, width, initial: preferred };
    handle.focus({ preventScroll: true });
    handle.setPointerCapture?.(event.pointerId);
    sidebar.classList.add("is-resizing");
  });
  handle.addEventListener("pointermove", event => {
    if (drag && drag.id === event.pointerId) adjust(drag.width + event.clientX - drag.x);
  });
  for (const name of ["pointerup", "pointercancel", "lostpointercapture"] as const) {
    handle.addEventListener(name, event => {
      if (drag?.id === event.pointerId) finish(name === "pointercancel");
    });
  }
  handle.addEventListener("dblclick", () => { preferred = baseline; fit(); save(); });
  handle.addEventListener("keydown", event => {
    if (event.key === "Escape" && drag) { finish(true); event.stopPropagation(); return; }
    const step = event.shiftKey ? 40 : 10;
    const next = { ArrowLeft: width - step, ArrowRight: width + step, Home: 200, End: max, Enter: baseline };
    if (!Object.hasOwn(next, event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    adjust(next[event.key as keyof typeof next]);
    save();
  });
  fit();
  // The main pane also changes size when a docked panel opens or closes.
  if (typeof ResizeObserver !== "undefined") {
    const observer = new ResizeObserver(fit);
    observer.observe(host);
    const main = host.querySelector<HTMLElement>(":scope > main, :scope > .ty-main-container");
    if (main) observer.observe(main);
  } else window.addEventListener("resize", fit);
  return handle;
}
