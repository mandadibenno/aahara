import { useEffect } from "react";
import type { RefObject } from "react";

/**
 * For a row that scrolls sideways (section tabs, segmented controls, pill rows): keeps the selected
 * item in view and sets data-more="start end" so CSS can fade whichever edge hides more items.
 * `selector` finds the selected item; `key` re-runs it when the selection changes.
 */
export function useScrollFade(ref: RefObject<HTMLElement | null>, selector: string, key: unknown) {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const active = el.querySelector<HTMLElement>(selector);
    if (active && el.scrollWidth > el.clientWidth) {
      const left = active.offsetLeft - el.offsetLeft;
      if (left < el.scrollLeft || left + active.offsetWidth > el.scrollLeft + el.clientWidth) {
        el.scrollLeft = Math.max(0, left - (el.clientWidth - active.offsetWidth) / 2);
      }
    }
    const mark = () => {
      const more = [el.scrollLeft > 2 ? "start" : "", el.scrollLeft + el.clientWidth < el.scrollWidth - 2 ? "end" : ""].filter(Boolean).join(" ");
      if (more) el.dataset.more = more;
      else delete el.dataset.more;
    };
    mark();
    el.addEventListener("scroll", mark, { passive: true });
    const ro = new ResizeObserver(mark);
    ro.observe(el);
    return () => {
      el.removeEventListener("scroll", mark);
      ro.disconnect();
    };
  }, [ref, selector, key]);
}
