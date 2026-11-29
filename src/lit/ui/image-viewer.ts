// L3 — GEB
// Input: 图库中按原顺序排列的幻灯片、打开位置与触发控件。
// Output: 共用的放大查看器，含翻图、缩放、焦点管理与保存操作。
// Pos: [Map](L2-2.md)；资料图库与社区帖子共用。
// Effects/Dependencies: 按激活的幻灯片读取原件，通过浏览器或 App 下载通道保存。
import { render } from "lit";
import type PhotoSwipe from "photoswipe";
import type { SlideData } from "photoswipe";
import { downloadBlob } from "../../lib/canvas-capture";
import { trapFocus } from "../../lib/overlay";
import { snackbar } from "../../lib/snackbar";
import { uiText } from "../shared/catalog";
import { icon } from "./icon";
import "../../styles/image-viewer.css";
import "photoswipe/style.css";

type ImageDownload = { source: string; name?: string };
type ViewerSlide = { src: string; width: number; height: number; alt: string; original?: ImageDownload };
type SlideLoader = () => Promise<ViewerSlide | null>;
export type ImageViewer = Pick<PhotoSwipe, "init" | "destroy">;

interface ViewerOptions {
  slides: readonly (ViewerSlide | null | SlideLoader)[];
  index: number;
  locale: string;
  title?: string;
  trigger: HTMLElement;
  onChange: (index: number) => void;
  onDestroy: () => void;
}

async function saveImage({ source, name }: ImageDownload, button: HTMLElement, locale: string, container?: HTMLElement) {
  button.setAttribute("aria-disabled", "true");
  button.setAttribute("aria-busy", "true");
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30_000);
  try {
    const url = new URL(source, document.baseURI);
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) throw new Error("Image download failed");
    const blob = await response.blob();
    const format = /^image\/(?:x-)?([a-z0-9]+)(?:\+xml)?(?:;|$)/u.exec(blob.type)?.[1];
    if (!format || !blob.size) throw new Error("Invalid image response");
    const basename = ["http:", "https:"].includes(url.protocol) ? url.pathname.split("/").pop() : "";
    const filename = name || (basename ? decodeURIComponent(basename) : "image");
    const extension = format === "jpeg" ? "jpg" : format;
    const lowerName = filename.toLowerCase();
    const hasExtension = lowerName.endsWith(`.${format}`) || lowerName.endsWith(`.${extension}`);
    await downloadBlob(blob, hasExtension ? filename : `${filename}.${extension}`);
  } catch {
    snackbar(uiText(locale, "media.images.actions.saveFailed"), {
      error: true,
      container: container?.isConnected ? container : undefined,
    });
  } finally {
    clearTimeout(timeout);
    button.removeAttribute("aria-busy");
    button.removeAttribute("aria-disabled");
  }
}

export async function createImageViewer(options: ViewerOptions): Promise<ImageViewer> {
  const { locale, title, trigger, onChange, onDestroy } = options;
  const unavailable = uiText(locale, "common.states.unavailable");
  const selected = options.slides[options.index];
  if (!selected) throw new Error(unavailable);
  const [{ default: Viewer }, first] = await Promise.all([
    import("photoswipe"), typeof selected === "function" ? selected() : selected,
  ]);
  if (!first) throw new Error(unavailable);
  const indices = options.slides.flatMap((slide, index) => slide ? [index] : []);
  const index = indices.indexOf(options.index);
  const loaders = new Map<number, SlideLoader>();
  const images = indices.map((originalIndex, position) => {
    if (position === index) return first;
    const slide = options.slides[originalIndex]!;
    if (typeof slide !== "function") return slide;
    loaders.set(position, slide);
    return null;
  });
  const dataSource: SlideData[] = images.map((image) => image ?? { type: "html", html: "" });
  const viewer = new Viewer({
    dataSource,
    index,
    ...(typeof selected === "function" ? { preload: [0, 0] as [number, number] } : {}),
    mainClass: "image-viewer",
    appendToEl: trigger.closest<HTMLElement>("dialog[open]") ?? undefined,
    bgOpacity: 1,
    showHideAnimationType: "fade",
    trapFocus: false,
    returnFocus: false,
    wheelToZoom: true,
    imageClickAction: "zoom",
    padding: { top: 64, bottom: 24, left: 12, right: 12 },
    closeTitle: uiText(locale, "common.actions.close"),
    zoomTitle: uiText(locale, "media.models.labels.zoom"),
    arrowPrevTitle: uiText(locale, "media.images.actions.previousImage"),
    arrowNextTitle: uiText(locale, "media.images.actions.nextImage"),
    errorMsg: unavailable,
  });
  viewer.on("uiRegister", () => {
    viewer.ui?.registerElement({
      name: "save-image",
      order: 15,
      isButton: true,
      title: uiText(locale, "media.images.actions.saveImage"),
      onInit: (button) => render(icon("download"), button),
      onClick: (_event, button) => {
        if (button.hasAttribute("aria-disabled")) return;
        const slide = images[viewer.currIndex];
        if (slide) void saveImage(slide.original ?? { source: slide.src }, button, locale, viewer.element);
      },
    });
  });
  let releaseFocus: (() => void) | undefined;
  viewer.on("afterInit", () => {
    if (!viewer.element) return;
    viewer.element.setAttribute("aria-label", title || uiText(locale, "media.images.viewerTitle"));
    releaseFocus = trapFocus(viewer.element, { onDismiss: () => viewer.close(), returnFocus: trigger });
  });
  let active = -1;
  let destroyed = false;
  viewer.on("change", () => {
    const position = viewer.currIndex;
    if (position === active) return;
    active = position;
    onChange(indices[position]!);
    const load = loaders.get(position);
    if (!load) return;
    loaders.delete(position);
    void load().catch(() => null).then((slide) => {
      if (destroyed) return;
      images[position] = slide;
      if (slide) dataSource[position] = slide;
      else {
        const error = document.createElement("div");
        error.className = "pswp__error-msg";
        error.textContent = unavailable;
        dataSource[position] = { type: "html", html: error.outerHTML };
      }
      viewer.refreshSlideContent(position);
    });
  });
  viewer.on("destroy", () => {
    destroyed = true;
    releaseFocus?.();
    onDestroy();
  });
  return viewer;
}
