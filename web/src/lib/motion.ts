import { useLayoutEffect, useRef, type RefObject } from 'react';

const EASE_OUT = 'cubic-bezier(0.23, 1, 0.32, 1)';

export function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/**
 * Hardware-accelerated WAAPI FLIP glide for a persistent pill or tab underline.
 * Reads live mid-flight rects so rapid interruptions reverse seamlessly without JS frame loops.
 */
export function useSlidingIndicator(
  containerRef: RefObject<HTMLElement | null>,
  activeRef: RefObject<HTMLElement | null>,
  indicatorRef: RefObject<HTMLElement | null>,
  activeKey: string,
  {
    instant = false,
    duration = 240,
    insetX = 0,
    trackVertical = false,
  }: { instant?: boolean; duration?: number; insetX?: number; trackVertical?: boolean } = {},
) {
  const animRef = useRef<Animation | null>(null);
  const initializedRef = useRef(false);
  const prevKeyRef = useRef(activeKey);

  useLayoutEffect(() => {
    const container = containerRef.current;
    const activeEl = activeRef.current;
    const indicator = indicatorRef.current;
    if (!container || !indicator) return;

    if (!activeKey || !activeEl) {
      animRef.current?.cancel();
      indicator.style.opacity = '0';
      prevKeyRef.current = activeKey;
      return;
    }

    const cRect = container.getBoundingClientRect();
    const aRect = activeEl.getBoundingClientRect();
    if (cRect.width === 0 || aRect.width === 0) {
      initializedRef.current = true;
      prevKeyRef.current = activeKey;
      return;
    }

    const canAnimate =
      initializedRef.current &&
      Boolean(prevKeyRef.current) &&
      prevKeyRef.current !== activeKey &&
      !instant &&
      !prefersReducedMotion() &&
      typeof indicator.animate === 'function';

    const prevRect = canAnimate ? indicator.getBoundingClientRect() : null;

    const targetLeft = aRect.left - cRect.left + container.scrollLeft + insetX;
    const targetWidth = Math.max(0, aRect.width - insetX * 2);

    animRef.current?.cancel();
    indicator.style.left = `${targetLeft}px`;
    indicator.style.width = `${targetWidth}px`;
    if (trackVertical) {
      indicator.style.top = `${aRect.top - cRect.top + container.scrollTop}px`;
      indicator.style.height = `${aRect.height}px`;
    }
    indicator.style.opacity = '1';

    if (canAnimate && prevRect && prevRect.width > 0 && targetWidth > 0) {
      const nextRect = indicator.getBoundingClientRect();
      const dx = prevRect.left - nextRect.left;
      const dy = trackVertical ? prevRect.top - nextRect.top : 0;
      const sx = prevRect.width / nextRect.width;
      if (Math.abs(dx) >= 0.5 || Math.abs(dy) >= 0.5 || Math.abs(sx - 1) >= 0.01) {
        animRef.current = indicator.animate(
          [
            {
              transformOrigin: 'left center',
              transform: `translate3d(${dx}px, ${dy}px, 0) scaleX(${sx})`,
            },
            {
              transformOrigin: 'left center',
              transform: 'translate3d(0, 0, 0) scaleX(1)',
            },
          ],
          { duration, easing: EASE_OUT },
        );
      }
    }

    const syncPosition = () => {
      const nextCRect = container.getBoundingClientRect();
      const nextARect = activeEl.getBoundingClientRect();
      if (nextCRect.width === 0 || nextARect.width === 0) return;
      indicator.style.left = `${nextARect.left - nextCRect.left + container.scrollLeft + insetX}px`;
      indicator.style.width = `${Math.max(0, nextARect.width - insetX * 2)}px`;
      if (trackVertical) {
        indicator.style.top = `${nextARect.top - nextCRect.top + container.scrollTop}px`;
        indicator.style.height = `${nextARect.height}px`;
      }
      indicator.style.opacity = '1';
    };

    initializedRef.current = true;
    prevKeyRef.current = activeKey;

    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(syncPosition);
    ro.observe(container);
    ro.observe(activeEl);
    return () => ro.disconnect();
  }, [containerRef, activeRef, indicatorRef, activeKey, instant, duration, insetX, trackVertical]);
}

/**
 * Lightweight WAAPI settle transition on key change, skipped under reduced-motion or keyboard nav.
 */
export function useSettleEffect(
  key: string,
  { y = 4, duration = 170, startOpacity = 0.2, skip = false } = {},
) {
  const ref = useRef<HTMLDivElement | null>(null);
  const animRef = useRef<Animation | null>(null);
  const prevKeyRef = useRef(key);

  useLayoutEffect(() => {
    if (prevKeyRef.current === key) return;
    prevKeyRef.current = key;

    const el = ref.current;
    if (!el || skip || prefersReducedMotion() || typeof el.animate !== 'function') return;

    animRef.current?.cancel();
    animRef.current = el.animate(
      [
        { opacity: startOpacity, transform: `translate3d(0, ${y}px, 0)` },
        { opacity: 1, transform: 'translate3d(0, 0, 0)' },
      ],
      { duration, easing: EASE_OUT },
    );
  }, [key, y, duration, startOpacity, skip]);

  return ref;
}
