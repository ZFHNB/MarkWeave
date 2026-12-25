import type { Node as PMNode } from "prosemirror-model";
import { NodeSelection, Plugin, PluginKey } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { schema } from "../schema";

/**
 * 图片工作流：
 * - 从本地文件选择插入图片
 * - 拖放图片文件到编辑器
 * - 粘贴剪贴板中的图片（转为 data URL）
 * - 相对路径解析（桌面版使用 file:// 绝对路径展示）
 */

const IMAGE_EXTENSIONS = /\.(png|jpe?g|gif|webp|svg|bmp|avif)$/i;

export const imagePluginKey = new PluginKey("markweave-images");

export interface ImageInsertOptions {
  /** 桌面版可将本地路径转换为可显示 URL */
  resolveSrc?: (path: string) => string;
  /**
   * 把图片落到磁盘并返回写进 Markdown 的 src。
   *
   * 返回 null 表示"做不到"（未保存的文档、写入失败等），调用方会退回
   * data URL 内联，保证图片至少看得见。
   */
  persistFile?: (file: File) => Promise<string | null>;
  /**
   * 把 HTML 剪贴板里的图片地址（http / data / file）落盘，返回写入 Markdown 的 src。
   * 返回 null 时调用方退回 `fetchImageAsDataUrl`。
   */
  persistImageSrc?: (src: string) => Promise<string | null>;
  /** 把图片地址读成 data URL（HTML 剪贴板与远程图片的内联兜底） */
  fetchImageAsDataUrl?: (src: string) => Promise<string | null>;
}

/**
 * 从剪贴板 HTML 中提取图片地址。
 *
 * 纯函数，便于单测：优先 data: 内联，其次是 http(s) / file 绝对路径。
 * 相对路径无法判断基准，直接丢弃。
 */
export function extractClipboardHtmlImages(html: string): string[] {
  if (!html || typeof html !== "string") return [];
  const out: string[] = [];
  const seen = new Set<string>();
  // 只做轻量解析：不引入 DOMParser，Node 单测环境也能跑。
  const regex = /<img\b[^>]*\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(html))) {
    const raw = (match[1] ?? match[2] ?? match[3] ?? "").trim();
    if (!raw || seen.has(raw)) continue;
    // 只接受可直接读取的来源；相对路径在剪贴板里没有可靠的基准目录
    if (!/^(data:image\/|https?:\/\/|file:\/\/|[a-zA-Z]:[\\/])/i.test(raw)) continue;
    seen.add(raw);
    out.push(raw);
  }
  return out;
}

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

export function createImagePlugin(options: ImageInsertOptions = {}): Plugin {
  return new Plugin({
    key: imagePluginKey,
    props: {
      handleDOMEvents: {
        drop(view, event) {
          const files = Array.from(event.dataTransfer?.files || []).filter(
            (file) => file.type.startsWith("image/") || IMAGE_EXTENSIONS.test(file.name)
          );
          if (files.length === 0) return false;
          event.preventDefault();

          const position = view.posAtCoords({ left: event.clientX, top: event.clientY });
          const insertPos = position?.pos ?? view.state.selection.from;

          void (async () => {
            const nodes: PMNode[] = [];
            for (const file of files) {
              const src = options.persistFile
                ? (await options.persistFile(file)) ?? (await readAsDataUrl(file))
                : await readAsDataUrl(file);
              nodes.push(
                schema.nodes.image.create({
                  src: options.resolveSrc ? options.resolveSrc(src) : src,
                  alt: file.name.replace(/\.[^.]+$/, ""),
                  title: null,
                })
              );
            }
            if (nodes.length > 0) {
              let tr = view.state.tr.insert(insertPos, nodes);
              if (nodes.length === 1) {
                let insertedPos: number | null = null;
                tr.doc.descendants((n, pos) => {
                  if (n === nodes[0]) {
                    insertedPos = pos;
                    return false;
                  }
                  return insertedPos === null;
                });
                if (insertedPos !== null) {
                  try {
                    tr = tr.setSelection(NodeSelection.create(tr.doc, insertedPos));
                  } catch {
                    /* keep selection if non-selectable */
                  }
                }
              }
              view.dispatch(tr.scrollIntoView());
            }
          })();

          return true;
        },
        paste(view, event) {
          const data = event.clipboardData;
          if (!data) return false;

          // 不同平台/测试桩提供的字段并不齐全，逐项取用并容错。
          const items = Array.from(data.items || []);
          const imageItem = items.find((item) => item?.type?.startsWith("image/"));
          // 2) 资源管理器 / 某些截图工具只把文件放进 files
          const files = Array.from(data.files || []);
          const imageFile = files.find(
            (file) => file.type?.startsWith("image/") || IMAGE_EXTENSIONS.test(file.name ?? "")
          );
          // 3) 从网页复制的图片常在 HTML 里以 <img src> 出现
          const html = typeof data.getData === "function" ? data.getData("text/html") : "";
          const htmlImages = html ? extractClipboardHtmlImages(html) : [];
          const plainText = typeof data.getData === "function" ? data.getData("text/plain") : "";

          if (!imageItem && !imageFile && htmlImages.length === 0) return false;

          // 同时带文字/表格时优先让其它插件处理纯文本场景：
          // 只有「确实有图片且没有可解析文本」时才吞掉粘贴。
          const hasText = Boolean(plainText?.trim());
          const hasHtml = Boolean(html);
          if ((hasText || hasHtml) && !imageItem && !imageFile) return false;

          event.preventDefault();

          void (async () => {
            const insertImage = (src: string, alt: string) => {
              const node = schema.nodes.image.create({
                src: options.resolveSrc ? options.resolveSrc(src) : src,
                alt,
                title: null,
              });
              let tr = view.state.tr.replaceSelectionWith(node);
              let insertedPos: number | null = null;
              tr.doc.descendants((n, pos) => {
                if (n === node) {
                  insertedPos = pos;
                  return false;
                }
                return insertedPos === null;
              });
              if (insertedPos !== null) {
                try {
                  tr = tr.setSelection(NodeSelection.create(tr.doc, insertedPos));
                } catch {
                  /* keep default selection */
                }
              }
              view.dispatch(tr.scrollIntoView());
            };

            const file = imageItem?.getAsFile() ?? imageFile ?? null;
            if (file) {
              const src = options.persistFile
                ? (await options.persistFile(file)) ?? (await readAsDataUrl(file))
                : await readAsDataUrl(file);
              insertImage(src, "pasted-image");
              return;
            }

            // HTML 里的图片：本地可持久化路径（桌面版）优先落盘，其次内联 data URL。
            for (const src of htmlImages) {
              const persisted = options.persistImageSrc
                ? await options.persistImageSrc(src)
                : null;
              if (persisted) {
                insertImage(persisted, "pasted-image");
                continue;
              }
              const dataUrl = await options.fetchImageAsDataUrl?.(src);
              if (dataUrl) insertImage(dataUrl, "pasted-image");
            }
          })();

          return true;
        },
      },
    },
  });
}

/** 打开系统文件选择框插入本地图片 */
export function pickLocalImage(onPick: (file: File) => void): void {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = "image/*";
  input.style.display = "none";
  input.addEventListener("change", () => {
    const file = input.files?.[0];
    if (file) onPick(file);
    input.remove();
  });
  // 用户点了「取消」时不会触发 change，靠 cancel 事件把临时 input 收掉
  input.addEventListener("cancel", () => input.remove());
  document.body.appendChild(input);
  input.click();
}

/** 把图片插入当前选区 */
export function insertImageNode(view: EditorView, src: string, alt = "", title: string | null = null): void {
  const node = schema.nodes.image.create({ src, alt, title });
  view.dispatch(view.state.tr.replaceSelectionWith(node).scrollIntoView());
}
