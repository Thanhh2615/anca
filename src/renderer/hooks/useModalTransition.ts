import { useState, useEffect } from 'react';

/**
 * Manages modal entrance and exit animations so that when isOpen becomes false,
 * the component delays unmounting until the exit animation finishes.
 */
export function useModalTransition(isOpen: boolean, durationMs = 150) {
  const [shouldRender, setShouldRender] = useState(isOpen);
  const [isClosing, setIsClosing] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setShouldRender(true);
      setIsClosing(false);
    } else if (shouldRender) {
      setIsClosing(true);
      const timer = setTimeout(() => {
        setShouldRender(false);
        setIsClosing(false);
      }, durationMs);
      return () => clearTimeout(timer);
    }
  }, [isOpen, shouldRender, durationMs]);

  return { shouldRender, isClosing };
}
