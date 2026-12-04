import { useEffect } from 'react';

/**
 * Tells the main process to drop the native splash once React has committed and painted a frame.
 * Data panels keep their own loading state, so startup never waits for slow IPC reads.
 */
export function useStartupPaintReady(): void {
  useEffect(() => {
    const frames = { first: 0, second: 0 };
    frames.first = requestAnimationFrame(() => {
      frames.second = requestAnimationFrame(() => window.electronAPI.notifyRendererReady());
    });
    return () => {
      cancelAnimationFrame(frames.first);
      cancelAnimationFrame(frames.second);
    };
  }, []);
}
