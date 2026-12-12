// L3 — GEB
// Input: The page-data owner in an Astro document shared by several routes.
// Output: Registration of just the workspace mounted on the current page.
// Pos: [Map](L2-2.md); browser entry for multi-purpose document components.
// Effects/Dependencies: Loads one Lit module on entry or swap and reports failed imports to Base.
const workspaces = new Map<string, () => Promise<unknown>>([
  ["catalog-screen", () => import("../lit/catalog-screen")],
  ["mission-workspace", () => import("../lit/mission-workspace")],
  ["tgw-card-workspace", () => import("../lit/tgw-card-workspace")],
  ["arena-workspace", () => import("../lit/arena-workspace")],
  ["studio-workspace", () => import("../lit/studio-workspace")],
  ["story-workspace", () => import("../lit/story-workspace")],
  ["announcement-detail", () => import("../lit/announcement-detail")],
  ["announcement-feed", () => import("../lit/announcement-feed")],
]);

function loadWorkspace() {
  const owner = document.querySelector("main#main-content [data-page-data]");
  if (!owner || customElements.get(owner.localName)) return;
  const load = workspaces.get(owner.localName);
  if (!load) return;
  void load().catch((error: unknown) => {
    if (!owner.isConnected || customElements.get(owner.localName)) return;
    console.error("Workspace module failed", owner.localName, error);
    owner.dispatchEvent(new Event("haneoka:workspace-error", { bubbles: true }));
  });
}

loadWorkspace();
document.addEventListener("astro:after-swap", loadWorkspace);
