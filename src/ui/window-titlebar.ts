import type { MarkWeaveDesktopAPI } from "../platform/desktop";

type WindowMenu = NonNullable<MarkWeaveDesktopAPI["titleBar"]>;

/** Windows 绘制右侧原生窗口按钮，左侧菜单直接打开 Electron 的现有子菜单。 */
export function mountWindowTitleBar(app: HTMLElement, api: WindowMenu): HTMLElement {
  const bar = document.createElement("header");
  bar.className = "mw-titlebar";
  const menus = document.createElement("nav");
  menus.className = "mw-titlebar-menus";
  menus.setAttribute("aria-label", "应用菜单");
  const caption = document.createElement("span");
  caption.className = "mw-titlebar-caption";
  bar.append(menus, caption);
  app.before(bar);

  api.onMenuTitles(items => {
    const buttons = items.map(({ id, label }) => {
      const button = document.createElement("button");
      button.type = "button";
      // Windows 用 & 标记菜单访问键，&& 表示字面量 &。
      button.textContent = label.replace(/&(&?)/g, "$1");
      button.setAttribute("aria-haspopup", "menu");
      button.setAttribute("aria-expanded", "false");
      button.addEventListener("mousedown", event => event.preventDefault());
      button.addEventListener("click", async () => {
        const rect = button.getBoundingClientRect();
        button.setAttribute("aria-expanded", "true");
        try {
          await api.popup(id, rect.left, rect.bottom + 2);
        } finally {
          button.setAttribute("aria-expanded", "false");
        }
      });
      return button;
    });
    menus.replaceChildren(...buttons);
  });
  menus.addEventListener("keydown", event => {
    if (!(event.target instanceof HTMLButtonElement)) return;
    const current = event.target;
    if (event.key === "ArrowDown") {
      current.click();
    } else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      const next = event.key === "ArrowLeft"
        ? current.previousElementSibling ?? menus.lastElementChild
        : current.nextElementSibling ?? menus.firstElementChild;
      if (next instanceof HTMLButtonElement) next.focus();
    } else return;
    event.preventDefault();
  });
  return caption;
}
