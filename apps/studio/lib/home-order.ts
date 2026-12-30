// Which part of the front page comes first: the one this person uses most.
// The order is kept in this browser, so the page opens in it at once.

export type HomePart = "practice" | "courses" | "projects";
/** Days with any use, and the same days counted for less the older they are. */
export type HomeUse = Record<HomePart, { days: number; score: number }>;

export const USUAL_ORDER: HomePart[] = ["practice", "courses", "projects"];
/** Fewer days than this say too little about a person. */
export const ENOUGH_DAYS = 3;
/** How far ahead another part must be to take first place, so that the page
 *  does not change back and forth for someone who uses two parts equally. */
const LEAD = 1.25;

export function orderFor(use: HomeUse, now: HomePart[] = USUAL_ORDER): HomePart[] {
  const byUse = [...USUAL_ORDER].sort((a, b) => use[b].score - use[a].score);
  let first = byUse[0];
  if (use[first].days < ENOUGH_DAYS) return USUAL_ORDER;
  if (use[now[0]].score * LEAD >= use[first].score) first = now[0];
  return [first, ...byUse.filter((p) => p !== first)];
}

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;
export type SavedOrder = { user: string; day: string; order: HomePart[] };

export const HOME_ORDER_KEY = "studio-home-order";

export function readOrder(store: Store): SavedOrder | null {
  try {
    const saved = JSON.parse(store.getItem(HOME_ORDER_KEY) || "null") as SavedOrder | null;
    const whole = Array.isArray(saved?.order) && saved.order.length === USUAL_ORDER.length && USUAL_ORDER.every((p) => saved.order.includes(p));
    return saved && whole && typeof saved.user === "string" ? saved : null;
  } catch {
    return null;
  }
}

export function writeOrder(store: Store, saved: SavedOrder | null): void {
  try {
    if (saved) store.setItem(HOME_ORDER_KEY, JSON.stringify(saved));
    else store.removeItem(HOME_ORDER_KEY);
  } catch {
    // Storage is full or blocked. The usual order still works.
  }
}

/** Runs before the page is drawn, so the usual first part does not flash up. */
export const HOLD_HOME = `try{var o=JSON.parse(localStorage.getItem("${HOME_ORDER_KEY}")).order[0];if(o!=="practice")document.documentElement.dataset.homeFirst=o}catch(e){}`;
