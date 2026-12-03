// L3 — GEB
// Input: Rendered catalogue, workspace and announcement table headers.
// Output: initTableHeads(); --table-head-offset on each rendered thead, clamped to its table.
// Pos: [Map](L2-2.md); shell behaviour started by AppShell so headers stay visible in their nearest vertical scroller.
// Effects/Dependencies: One capturing scroll listener, a document MutationObserver and a table ResizeObserver; reads all geometry before writing, once per frame.
const HEADS =
  ":is(.data-table, .tb-comparison-table, .tb-timing__steps, .announcement-table-scroll > table) > thead";
let heads = new Map<HTMLTableSectionElement, HTMLTableElement>();
let scrollers = new WeakMap<Element, Element[]>();
let frame = 0;
let stale = true;
let resizes: ResizeObserver | undefined;

/** Horizontal table wrappers have no vertical scrolling. */
function verticalScrollers(table: HTMLTableElement): Element[] {
  const cached = scrollers.get(table);
  if (cached) return cached;
  const found: Element[] = [];
  for (let node = table.parentElement; node && node !== document.scrollingElement; node = node.parentElement) {
    const overflow = getComputedStyle(node).overflowY;
    if (overflow === "auto" || overflow === "scroll") found.push(node);
  }
  scrollers.set(table, found);
  return found;
}

function collect() {
  stale = false;
  const next = new Map<HTMLTableSectionElement, HTMLTableElement>();
  for (const head of document.querySelectorAll<HTMLTableSectionElement>(HEADS)) {
    next.set(head, head.parentElement as HTMLTableElement);
  }
  for (const [head, table] of heads) {
    if (next.get(head) !== table) resizes?.unobserve(table);
  }
  for (const [head, table] of next) {
    if (heads.get(head) !== table) resizes?.observe(table);
  }
  heads = next;
}

function update() {
  frame = 0;
  if (stale) collect();
  const tops = new Map<Element, number>();
  const bottoms = new Map<HTMLTableElement, number>();
  const offsets = new Map<HTMLTableSectionElement, number>();
  for (const [head, table] of heads) {
    if (!head.getClientRects().length) {
      offsets.set(head, 0);
      continue;
    }
    let top = 0;
    for (const scroller of verticalScrollers(table)) {
      const edge = tops.get(scroller) ?? scroller.getBoundingClientRect().top + scroller.clientTop;
      tops.set(scroller, edge);
      top = Math.max(top, edge);
    }
    const outerTable = table.parentElement?.closest("table");
    if (outerTable) top = Math.max(top, bottoms.get(outerTable) ?? 0);
    const bounds = table.getBoundingClientRect();
    const height = head.offsetHeight;
    const offset = Math.round(Math.min(Math.max(top - bounds.top, 0), Math.max(bounds.height - height, 0)));
    offsets.set(head, offset);
    bottoms.set(table, bounds.top + offset + height);
  }
  for (const [head, offset] of offsets) {
    const value = offset ? `${offset}px` : "";
    if (head.style.getPropertyValue("--table-head-offset") !== value) head.style.setProperty("--table-head-offset", value);
  }
}

function scheduleTableHeads() {
  frame ||= requestAnimationFrame(update);
}

function rescan() {
  stale = true;
  scrollers = new WeakMap();
  scheduleTableHeads();
}

export function initTableHeads() {
  if (!resizes) {
    resizes = new ResizeObserver(scheduleTableHeads);
    document.addEventListener("scroll", () => heads.size && scheduleTableHeads(), { capture: true, passive: true });
    window.addEventListener("resize", rescan, { passive: true });
    new MutationObserver(rescan).observe(document.documentElement, { childList: true, subtree: true });
  }
  rescan();
}
