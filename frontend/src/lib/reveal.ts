// Scroll the page just enough that something that opened in place (the deadline editor, its When picker, the
// delete question) is fully in view, under the sticky top bar. When it's taller than the screen, its top goes to
// the top. The jump is instant on purpose: it's made while a morph is running (lib/morph.ts), which slides the page
// instead, and a page that keeps scrolling after a tap moves the next tap's target out from under the finger.
export function reveal(el: HTMLElement) {
  const roof = (document.querySelector(".nav-wrap")?.getBoundingClientRect().bottom ?? 0) + 12;
  const floor = window.innerHeight - 16;
  const { top, height } = el.getBoundingClientRect();
  let by = 0;
  if (top < roof) by = top - roof;
  else if (top + height > floor) by = Math.min(top + height - floor, top - roof);
  if (Math.abs(by) >= 2) window.scrollBy({ top: by, behavior: "instant" });
}
