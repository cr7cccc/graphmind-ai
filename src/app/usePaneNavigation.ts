import { useEffect, useRef } from 'react';

/** 在三维画布上拖动后，触控浏览器有时只派发 touchend，不合成 click。
 * 只接管同一链接上的短点按，继续交给 Link 管理地址、历史与键盘操作。 */
export function usePaneNavigation() {
  const nav = useRef<HTMLElement>(null);
  useEffect(() => {
    const root = nav.current;
    if (!root) return;
    let press: { a: HTMLAnchorElement; x: number; y: number; id: number; time: number } | null = null;
    const cancel = () => { press = null; };
    const start = (event: TouchEvent) => {
      cancel();
      const a = event.target instanceof Element ? event.target.closest('a') : null;
      if (!a || event.touches.length !== 1 || event.defaultPrevented) return;
      const p = event.touches[0];
      press = { a, x:p.clientX, y:p.clientY, id:p.identifier, time:event.timeStamp };
    };
    const moved = (p: Touch) => !press || press.id !== p.identifier ||
      Math.hypot(p.clientX-press.x, p.clientY-press.y) > 9;
    const move = (event: TouchEvent) => {
      if (event.touches.length !== 1 || moved(event.touches[0])) cancel();
    };
    const end = (event: TouchEvent) => {
      const p = event.changedTouches[0];
      const tap = press;
      const valid = tap && p && !moved(p) && !event.touches.length && event.timeStamp-tap.time < 500;
      cancel();
      if (!valid || !event.cancelable || event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
      if (!tap.a.contains(document.elementFromPoint(p.clientX,p.clientY))) return;
      event.preventDefault(); // 已处理的点按不再生成第二个鼠标点击
      tap.a.click();
    };
    root.addEventListener('touchstart',start,{passive:true});
    root.addEventListener('touchmove',move,{passive:true});
    root.addEventListener('touchend',end,{passive:false});
    root.addEventListener('touchcancel',cancel,{passive:true});
    return () => {
      root.removeEventListener('touchstart',start);
      root.removeEventListener('touchmove',move);
      root.removeEventListener('touchend',end);
      root.removeEventListener('touchcancel',cancel);
    };
  },[]);
  return nav;
}
