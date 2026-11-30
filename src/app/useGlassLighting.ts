import { useEffect, type RefObject } from 'react';

export function useGlassLighting(shell: RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    const root = shell.current;
    if (!root) return;
    const motion = window.matchMedia('(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)');
    let active: HTMLElement | null = null;
    let frame = 0;
    let scrollFrame = 0;
    let x = 0;
    let y = 0;

    const reset = () => {
      cancelAnimationFrame(frame);
      frame = 0;
      active?.removeAttribute('data-lit');
      active = null;
    };
    const point = (event: PointerEvent) => {
      if (!motion.matches || event.pointerType === 'touch') return;
      const surface = event.target instanceof Element
        ? event.target.closest<HTMLElement>('[data-glass-light]')
        : null;
      if (surface !== active) {
        reset();
        active = surface;
      }
      if (!active) return;
      x = event.clientX;
      y = event.clientY;
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        if (!active) return;
        const bounds = active.getBoundingClientRect();
        if (!bounds.width || !bounds.height) return;
        active.style.setProperty('--glass-x', `${x - bounds.left}px`);
        active.style.setProperty('--glass-y', `${y - bounds.top}px`);
        active.setAttribute('data-lit', '');
      });
    };
    const leave = (event: PointerEvent) => {
      if (active && (!(event.relatedTarget instanceof Node) || !active.contains(event.relatedTarget))) reset();
    };
    const scroll = () => {
      if (scrollFrame) return;
      scrollFrame = requestAnimationFrame(() => {
        scrollFrame = 0;
        root.toggleAttribute('data-scrolled', window.scrollY > 24);
      });
    };
    root.addEventListener('pointermove', point, { passive: true });
    root.addEventListener('pointerout', leave, { passive: true });
    root.addEventListener('pointercancel', reset);
    window.addEventListener('scroll', scroll, { passive: true });
    motion.addEventListener?.('change', reset);
    scroll();
    return () => {
      reset();
      cancelAnimationFrame(scrollFrame);
      root.removeEventListener('pointermove', point);
      root.removeEventListener('pointerout', leave);
      root.removeEventListener('pointercancel', reset);
      window.removeEventListener('scroll', scroll);
      motion.removeEventListener?.('change', reset);
    };
  }, [shell]);
}
