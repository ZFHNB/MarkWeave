import { Plugin, PluginKey } from "prosemirror-state";
import { closeHistory } from "prosemirror-history";
import { StepMap } from "prosemirror-transform";
import type { EditorView } from "prosemirror-view";
import type { Node as PMNode } from "prosemirror-model";

export const blockDragKey = new PluginKey("blockDrag");

/**
 * 块拖动排序（对标 Typora 的块级拖拽手柄）。
 *
 * 交互：
 * - 鼠标悬浮在顶层块或列表项上时，对应左侧淡入一个六点手柄
 * - 指针可平滑地移向左侧手柄（中间有一段"感应区"），不会因离开文字区域而消失
 * - 按住手柄拖动，光标变为抓取手型，插入位置显示主色横线
 * - 松手后把整块移动到该位置
 *
 * 坐标策略：手柄与指示线都用 `position: fixed` + `getBoundingClientRect()`，
 * 直接使用视口坐标。这样滚动、缩放、侧栏开合都不会造成偏移。
 */

interface DragState {
  source: BlockAt;
  startY: number;
  active: boolean;
  target: DropTarget | null;
  x: number;
  y: number;
}

interface BlockAt {
  pos: number;
  node: PMNode;
  end: number;
  list?: BlockAt;
}

interface BlockGeometry {
  block: BlockAt;
  rect: DOMRect;
}

interface DropGap {
  pos: number;
  list: BlockAt | null;
  top: number;
  left: number;
  right: number;
}

interface DropTarget {
  gap: DropGap;
  node: PMNode;
  sourceOffset: number;
}

/** 手柄与块左边缘的距离 */
const HANDLE_OFFSET = 28;
/** 指针在块左侧多宽的范围内仍视为"指向该块"（用于过渡到手柄） */
const HANDLE_REACH = 70;
/** 拖动判定阈值（像素） */
const DRAG_THRESHOLD = 3;

function blockAt(doc: PMNode, pos: number): BlockAt | null {
  if (doc.childCount === 0) return null;
  const $pos = doc.resolve(Math.max(0, Math.min(pos, doc.content.size)));
  const index = Math.min($pos.index(0), doc.childCount - 1);
  const offset = $pos.posAtIndex(index, 0);
  const node = doc.child(index);
  return { pos: offset, node, end: offset + node.nodeSize };
}

function rectOf(view: EditorView, pos: number): DOMRect | null {
  const dom = view.nodeDOM(pos);
  if (!(dom instanceof HTMLElement)) return null;
  const rect = dom.getBoundingClientRect();
  return rect.height || rect.width ? rect : null;
}

function isList(node: PMNode): boolean {
  return ["ordered_list", "bullet_list", "task_list"].includes(node.type.name);
}

function itemAtY(view: EditorView, list: BlockAt, y: number): BlockGeometry | null {
  let hit: BlockGeometry | null = null;
  list.node.forEach((node, offset) => {
    if (hit) return;
    const pos = list.pos + 1 + offset;
    const rect = rectOf(view, pos);
    if (rect && y >= rect.top && y <= rect.bottom) {
      hit = { block: { pos, node, end: pos + node.nodeSize, list }, rect };
    }
  });
  return hit;
}

function listAtPoint(view: EditorView, list: BlockAt, x: number, y: number): BlockAt | null {
  if (!isList(list.node)) return null;
  const rect = rectOf(view, list.pos);
  if (!rect || y < rect.top - 4 || y > rect.bottom + 4 || x > rect.right + 4) return null;
  const firstItem = rectOf(view, list.pos + 1);
  // 包含列表项手柄所在的左侧区域，同时给整张列表的手柄留出外侧空间。
  if (!firstItem || x < firstItem.left - HANDLE_OFFSET - 8) return null;
  const item = itemAtY(view, list, y);
  let nested: BlockAt | null = null;
  item?.block.node.forEach((node, offset) => {
    if (nested || !isList(node)) return;
    const pos = item.block.pos + 1 + offset;
    nested = listAtPoint(view, { pos, node, end: pos + node.nodeSize }, x, y);
  });
  return nested ?? list;
}

function siblingGap(view: EditorView, list: BlockAt | null, y: number): DropGap | null {
  const parent = list?.node ?? view.state.doc;
  let pos = list ? list.pos + 1 : 0;
  let before: DOMRect | null = null;
  let after: DOMRect | null = null;
  for (let index = 0; index < parent.childCount; index++) {
    const rect = rectOf(view, pos);
    if (rect && y <= rect.top + rect.height / 2) {
      after = rect;
      break;
    }
    if (rect) before = rect;
    pos += parent.child(index).nodeSize;
  }
  const edge = after ?? before;
  if (!edge) return null;
  const top = before && after ? (before.bottom + after.top) / 2 : after?.top ?? edge.bottom;
  return { pos, list, top, left: edge.left, right: edge.right };
}

export function computeDropPos(view: EditorView, clientY: number): number | null {
  return siblingGap(view, null, clientY)?.pos ?? null;
}

function findDropTarget(view: EditorView, source: BlockAt, x: number, y: number): DropTarget | null {
  const viewport = view.dom.closest(".ty-editor-scroller")?.getBoundingClientRect();
  if (viewport?.width && (x < viewport.left || x > viewport.right)) return null;
  let list: BlockAt | null = null;
  view.state.doc.forEach((node, pos) => {
    if (!list) list = listAtPoint(view, { pos, node, end: pos + node.nodeSize }, x, y);
  });
  const gap = siblingGap(view, list, y);
  const sourceRange = source.list?.node.childCount === 1 ? source.list : source;
  if (!gap || (gap.pos >= sourceRange.pos && gap.pos <= sourceRange.end)) return null;

  if (gap.list) {
    const parent = gap.list.node;
    const index = view.state.doc.resolve(gap.pos).index();
    if (parent.canReplaceWith(index, index, source.node.type)) {
      return { gap, node: source.node, sourceOffset: 0 };
    }
    // 将单独的段落放进列表时，给它补上该列表对应的项目节点。
    const type = parent.type.contentMatch.defaultType;
    if (!source.list && source.node.type.name === "paragraph" && type) {
      return { gap, node: type.create(null, source.node), sourceOffset: 1 };
    }
    return null;
  }

  if (source.list) {
    return { gap, node: source.list.node.type.create(source.list.node.attrs, source.node), sourceOffset: 1 };
  }
  return { gap, node: source.node, sourceOffset: 0 };
}

function moveBlock(view: EditorView, source: BlockAt, target: DropTarget): void {
  const { state, dispatch } = view;
  const { gap, node, sourceOffset } = target;
  const sourceRange = source.list?.node.childCount === 1 ? source.list : source;
  const tr = state.tr.delete(sourceRange.pos, sourceRange.end);
  const insertAt = tr.mapping.map(gap.pos);
  tr.insert(insertAt, node);
  const { selection } = state;
  if (selection.from >= source.pos && selection.from < source.end && selection.to <= source.end) {
    const delta = insertAt + sourceOffset - source.pos;
    tr.setSelection(selection.map(tr.doc, StepMap.offset(delta)));
  }
  dispatch(closeHistory(tr).setMeta(blockDragKey, true));
}

function showIndicator(view: EditorView, gap: DropGap, line: HTMLElement): void {
  const viewport = view.dom.closest(".ty-editor-scroller")?.getBoundingClientRect();
  const margin = 4;
  const top = Math.max((viewport?.top ?? 0) + margin, Math.min(gap.top, (viewport?.bottom ?? window.innerHeight) - margin));
  line.style.top = `${Math.round(top)}px`;
  line.style.left = `${Math.round(gap.left)}px`;
  line.style.width = `${Math.round(gap.right - gap.left)}px`;
  if (!line.isConnected) document.body.appendChild(line);
}

export interface BlockDragOptions {
  onRequestInsertMenu?: (blockPos: number, anchorRect: DOMRect) => void;
}

export function createBlockDragPlugin(options?: BlockDragOptions): Plugin {
  return new Plugin({
    key: blockDragKey,
    view(editorView: EditorView) {
      const handle = document.createElement("div");
      handle.className = "md-block-handle";
      handle.setAttribute("contenteditable", "false");
      handle.setAttribute("aria-hidden", "true");
      handle.title = "拖拽调整段落顺序";
      handle.innerHTML =
        "<span></span><span></span><span></span><span></span><span></span><span></span>";
      document.body.appendChild(handle);
      const line = document.createElement("div");
      line.className = "md-drop-indicator";
      line.setAttribute("aria-hidden", "true");

      const addBtn = options?.onRequestInsertMenu ? document.createElement("button") : null;
      if (addBtn) {
        addBtn.type = "button";
        addBtn.className = "md-block-add";
        addBtn.setAttribute("contenteditable", "false");
        addBtn.setAttribute("aria-label", "在下方插入块");
        addBtn.title = "点击插入标题、表格、代码块、图表或公式";
        addBtn.textContent = "+";
        document.body.appendChild(addBtn);
      }

      let hovered: BlockAt | null = null;
      let hoveredRect: DOMRect | null = null;
      let drag: DragState | null = null;

      const hideHandle = () => {
        handle.classList.remove("is-visible");
        addBtn?.classList.remove("is-visible");
        hovered = null;
        hoveredRect = null;
        delete handle.dataset.blockPos;
        if (addBtn) delete addBtn.dataset.blockPos;
      };

      /** 手柄纵向对齐块的中心，横向贴在块左缘外侧 */
      const positionHandle = (block: BlockAt, rect: DOMRect) => {
        hovered = block;
        hoveredRect = rect;

        // 手柄高度跟随块高（限定在合理区间），并严格以块中心为准
        const handleHeight = Math.min(Math.max(rect.height, 22), 30);
        const centerY = rect.top + rect.height / 2;
        const top = centerY - handleHeight / 2;
        const handleLeft = Math.round(rect.left - HANDLE_OFFSET);

        handle.style.top = `${Math.round(top)}px`;
        handle.style.left = `${handleLeft}px`;
        handle.style.height = `${Math.round(handleHeight)}px`;
        handle.classList.add("is-visible");
        handle.dataset.blockPos = String(block.pos);

        if (addBtn && !block.list) {
          addBtn.style.top = `${Math.round(centerY - 11)}px`;
          addBtn.style.left = `${Math.max(6, handleLeft - 22)}px`;
          addBtn.classList.add("is-visible");
          addBtn.dataset.blockPos = String(block.pos);
        } else if (addBtn) {
          addBtn.classList.remove("is-visible");
          delete addBtn.dataset.blockPos;
        }
      };

      /** 判断指针是否位于手柄或 `+` 按钮（含少量外扩）矩形内 */
      const isOverHandle = (event: MouseEvent): boolean => {
        if (!handle.classList.contains("is-visible")) return false;
        const r = handle.getBoundingClientRect();
        const pad = 6;
        const overDrag =
          event.clientX >= r.left - pad &&
          event.clientX <= r.right + pad &&
          event.clientY >= r.top - pad &&
          event.clientY <= r.bottom + pad;
        if (overDrag) return true;
        if (addBtn?.classList.contains("is-visible")) {
          const ar = addBtn.getBoundingClientRect();
          return (
            event.clientX >= ar.left - pad &&
            event.clientX <= ar.right + pad &&
            event.clientY >= ar.top - pad &&
            event.clientY <= ar.bottom + pad
          );
        }
        return false;
      };

      /** 指针位于某个块的左侧感应带内时，返回该块 */
      const blockFromReach = (clientX: number, clientY: number): BlockGeometry | null => {
        const doc = editorView.state.doc;
        let found: BlockGeometry | null = null;

        doc.forEach((node, offset) => {
          if (found) return;
          const rect = rectOf(editorView, offset);
          if (!rect) return;

          const verticallyInside = clientY >= rect.top - 4 && clientY <= rect.bottom + 4;
          const horizontallyNear = clientX >= rect.left - HANDLE_REACH && clientX <= rect.left;
          if (verticallyInside && horizontallyNear) {
            found = {
              block: { pos: offset, node, end: offset + node.nodeSize },
              rect,
            };
          }
        });

        return found;
      };

      /**
       * 对齐到下一帧再执行：滚动或窗口刚变化时，
       * 本次 mousemove 读到的矩形可能是布局完成前的旧值。
       */
      let realignFrame = 0;
      const scheduleAlign = (block: BlockAt) => {
        if (realignFrame) cancelAnimationFrame(realignFrame);
        realignFrame = requestAnimationFrame(() => {
          realignFrame = 0;
          if (drag || !hovered || hovered.pos !== block.pos) return;
          const rect = rectOf(editorView, block.pos);
          if (rect) positionHandle(block, rect);
        });
      };

      const onMouseMove = (event: MouseEvent) => {
        if (drag) return;

        // 1) 指针在手柄附近：保持当前块的手柄可见
        if (isOverHandle(event) && hovered && hoveredRect) {
          positionHandle(hovered, hoveredRect);
          return;
        }

        // 正文命中与左侧感应带共用列表项命中规则。
        const hit = editorView.posAtCoords({ left: event.clientX, top: event.clientY });
        const block = hit ? blockAt(editorView.state.doc, hit.pos) : null;
        const rect = block ? rectOf(editorView, block.pos) : null;
        const candidate = block && rect && event.clientY >= rect.top - 4 && event.clientY <= rect.bottom + 4
          ? { block, rect }
          : blockFromReach(event.clientX, event.clientY);
        if (candidate) {
          const list = listAtPoint(editorView, candidate.block, event.clientX, event.clientY);
          const geometry = (list && itemAtY(editorView, list, event.clientY)) || candidate;
          positionHandle(geometry.block, geometry.rect);
          scheduleAlign(geometry.block);
          return;
        }

        hideHandle();
      };

      const onHandleMouseDown = (event: MouseEvent) => {
        if (event.button !== 0 || !hovered) return;
        event.preventDefault();
        event.stopPropagation();

        drag = {
          source: hovered,
          startY: event.clientY,
          active: false,
          target: null,
          x: event.clientX,
          y: event.clientY,
        };

        document.body.classList.add("md-block-dragging");
        handle.classList.add("is-dragging");
      };

      const updateTarget = (state: DragState) => {
        state.target = findDropTarget(editorView, state.source, state.x, state.y);
        if (state.target) showIndicator(editorView, state.target.gap, line);
        else line.remove();
      };

      const onDocumentMouseMove = (event: MouseEvent) => {
        if (!drag) return;
        if (!drag.active && Math.abs(event.clientY - drag.startY) < DRAG_THRESHOLD) return;
        drag.active = true;

        drag.x = event.clientX;
        drag.y = event.clientY;
        updateTarget(drag);
      };

      const finishDrag = (commit: boolean) => {
        if (!drag) return;
        const state = drag;
        drag = null;

        document.body.classList.remove("md-block-dragging");
        handle.classList.remove("is-dragging");
        line.remove();
        if (commit && state.active && state.target) moveBlock(editorView, state.source, state.target);
      };

      const onDocumentMouseUp = () => finishDrag(true);
      /** 按当前滚动位置重新对齐手柄（滚动结束后调用最可靠） */
      const realignHandle = () => {
        if (!hovered) return;
        const rect = rectOf(editorView, hovered.pos);
        if (rect) positionHandle(hovered, rect);
        else hideHandle();
      };

      const onScroll = () => {
        if (drag) {
          if (drag.active) updateTarget(drag);
          return;
        }
        // 滚动过程中布局可能尚未稳定，等一帧后再对齐
        requestAnimationFrame(realignHandle);
      };

      const onWindowBlur = () => {
        finishDrag(false);
        hideHandle();
      };

      const onAddClick = (event: MouseEvent) => {
        if (!addBtn?.classList.contains("is-visible") || !options?.onRequestInsertMenu) return;
        const pos = Number(addBtn.dataset.blockPos);
        const targetPos = Number.isFinite(pos) ? pos : hovered?.pos;
        if (typeof targetPos !== "number") return;
        event.preventDefault();
        event.stopPropagation();
        options.onRequestInsertMenu(targetPos, addBtn.getBoundingClientRect());
      };

      document.addEventListener("mousemove", onMouseMove);
      document.addEventListener("mousemove", onDocumentMouseMove);
      document.addEventListener("mouseup", onDocumentMouseUp);
      handle.addEventListener("mousedown", onHandleMouseDown);
      addBtn?.addEventListener("mousedown", (e) => e.preventDefault());
      addBtn?.addEventListener("click", onAddClick);
      window.addEventListener("scroll", onScroll, true);
      window.addEventListener("resize", onScroll);
      window.addEventListener("blur", onWindowBlur);

      return {
        update(view, prevState) {
          if (!prevState.doc.eq(view.state.doc)) {
            finishDrag(false);
            hideHandle();
          }
        },
        destroy() {
          finishDrag(false);
          document.removeEventListener("mousemove", onMouseMove);
          document.removeEventListener("mousemove", onDocumentMouseMove);
          document.removeEventListener("mouseup", onDocumentMouseUp);
          handle.removeEventListener("mousedown", onHandleMouseDown);
          addBtn?.removeEventListener("click", onAddClick);
          window.removeEventListener("scroll", onScroll, true);
          window.removeEventListener("resize", onScroll);
          window.removeEventListener("blur", onWindowBlur);
          if (realignFrame) cancelAnimationFrame(realignFrame);
          line.remove();
          handle.remove();
          addBtn?.remove();
        },
      };
    },
  });
}
