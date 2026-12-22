'use client';

import { useEffect, useState } from 'react';

/**
 * How many pixels of the page the on-screen keyboard is covering. iOS lays the keyboard over the
 * page without resizing it (dvh included), so anything pinned to the bottom needs this to stay
 * reachable. 0 where there is no keyboard or no visualViewport.
 */
export function useKeyboardInset(): number {
  const [inset, setInset] = useState(0);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const update = () => {
      const covered = Math.round(window.innerHeight - vv.height - vv.offsetTop);
      // Browser toolbars also shrink the visual viewport a little; a keyboard is far taller.
      setInset(covered > 120 ? covered : 0);
    };
    update();
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    return () => {
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
    };
  }, []);
  return inset;
}
