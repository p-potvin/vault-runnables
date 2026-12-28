// The window's own tooltips, for every element with a title: write title="…" as always. While the mouse is on it the
// title is set aside, so Windows draws none, and it is put back when the mouse leaves. A text the element already shows
// in full is not repeated.
const WAIT_MS = 450;
let cur: { el: Element; text: string; named: boolean } | null = null;
let box: HTMLDivElement | null = null;
let timer = 0;
let x = 0;

const cutOff = (el: Element) => [el, ...el.querySelectorAll("*")].some((n) => n.scrollWidth > n.clientWidth + 1 && getComputedStyle(n).overflowX !== "visible");

const watch = new MutationObserver(() => {                 // its text changed under the mouse
  if (!cur?.el.hasAttribute("title")) return;
  cur.text = cur.el.getAttribute("title") ?? "";
  setAside();
  if (box) show();
});

function setAside() {
  if (!cur) return;
  const { el, text } = cur;
  if (cur.named || (text && !el.hasAttribute("aria-label") && !el.textContent?.trim())) { el.setAttribute("aria-label", text); cur.named = true; }
  el.removeAttribute("title");
  watch.takeRecords();
}

function hide() {
  clearTimeout(timer);
  box?.remove();
  box = null;
}

function leave() {
  hide();
  if (!cur) return;
  watch.disconnect();
  if (!cur.el.hasAttribute("title")) cur.el.setAttribute("title", cur.text);
  if (cur.named) cur.el.removeAttribute("aria-label");
  cur = null;
}

function enter(el: Element | null) {
  if (cur?.el === el) return;
  leave();
  const text = el?.getAttribute("title") ?? "";
  if (!el || !text.trim()) return;
  cur = { el, text, named: false };
  setAside();
  watch.observe(el, { attributes: true, attributeFilter: ["title"] });
  timer = window.setTimeout(show, WAIT_MS);
}

function show() {
  box?.remove();
  box = null;
  const text = cur?.text.trim();
  if (!cur || !text || !cur.el.isConnected || (cur.el.textContent?.trim() === text && !cutOff(cur.el))) return;
  box = document.createElement("div");
  box.className = "rn-hint";
  box.setAttribute("role", "tooltip");
  box.textContent = text;
  document.body.append(box);
  const r = cur.el.getBoundingClientRect(), w = box.offsetWidth, h = box.offsetHeight;
  const mid = r.width > 320 ? x : r.left + r.width / 2;    // a wide cell or a grip: where the mouse is
  box.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, mid - w / 2))}px`;
  box.style.top = `${r.top - h - 8 >= 8 ? r.top - h - 8 : Math.min(innerHeight - h - 8, r.bottom + 8)}px`;
}

/** The nearest element with a title; the one the mouse is on has lost its own for now. */
function titled(n: Element | null): Element | null {
  for (; n; n = n.parentElement) if (n === cur?.el || n.hasAttribute("title")) return n;
  return null;
}

export function startTooltips() {
  document.addEventListener("mouseover", (e) => enter(titled(e.target instanceof Element ? e.target : null)));
  document.addEventListener("mousemove", (e) => { x = e.clientX; }, { passive: true });
  document.addEventListener("mouseout", (e) => { if (!e.relatedTarget) leave(); });
  window.addEventListener("blur", leave);
  for (const k of ["mousedown", "keydown", "scroll", "wheel"]) window.addEventListener(k, hide, { capture: true, passive: true });
  setInterval(() => { if (cur && !cur.el.isConnected) leave(); }, 500);      // redrawn under the mouse
}
