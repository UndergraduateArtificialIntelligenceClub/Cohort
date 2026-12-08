import { useLayoutEffect, useRef } from "react";

// The highlight that glides to the chosen option instead of jumping: the line under the current nav tab, the pill
// behind the phone tab's icon, and the raised pill in a .seg switch (List / Month, Light / Dark...). Put it inside
// the row, first; `selector` picks the chosen item in that row. It's measured from that item, since options can be
// different widths, and placed straight on the element (no re-render), so it moves in the same frame the choice
// changes. index.css draws each kind (.tab-glider, .btab-glider, .seg-glider).
export default function Glider({ className, selector }: { className: string; selector: string }) {
  const ref = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    const glider = ref.current;
    const row = glider?.parentElement;
    if (!glider || !row) return;
    const place = () => {
      const chosen = row.querySelector<HTMLElement>(selector);
      glider.classList.toggle("is-shown", !!chosen);
      if (!chosen) return;
      glider.style.setProperty("--glide-x", `${chosen.offsetLeft}px`);
      glider.style.setProperty("--glide-w", `${chosen.offsetWidth}px`);
    };
    place();
    // Only glide after the first placement, so it doesn't fly in from the left edge when it appears
    const frame = requestAnimationFrame(() => glider.classList.add("is-ready"));
    // The choice changing (a class, aria-pressed, or aria-selected on a row of tabs like This week · Plan and the
    // Locker's tabs: without it the pill stayed on the old tab), and the options changing width (fonts loading, a
    // resize)
    const changes = new MutationObserver(place);
    changes.observe(row, { subtree: true, attributes: true, attributeFilter: ["class", "aria-pressed", "aria-selected"] });
    const sizes = new ResizeObserver(place);
    sizes.observe(row);
    return () => {
      cancelAnimationFrame(frame);
      changes.disconnect();
      sizes.disconnect();
    };
  }, [selector]);

  return <span ref={ref} aria-hidden="true" className={`glider ${className}`} />;
}
