import { useEffect, useRef } from 'react';

/**
 * Hook cho phép cuộn ngang bảng dữ liệu khi giữ phím Ctrl + lăn chuột (Ctrl + MouseWheel).
 */
export function useCtrlScroll<T extends HTMLElement = HTMLDivElement>() {
  const containerRef = useRef<T | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey) {
        // Chặn zoom trình duyệt mặc định khi người dùng giữ Ctrl cuộn trong bảng
        e.preventDefault();
        // Chuyển lực lăn chuột deltaY thành cuộn ngang scrollLeft
        el.scrollLeft += e.deltaY;
      }
    };

    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', onWheel);
    };
  }, []);

  return containerRef;
}
