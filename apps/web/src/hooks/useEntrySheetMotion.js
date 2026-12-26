import { useRef, useEffect, useCallback } from 'react';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import { clearEntryDraft, releaseEntryDraft } from '../utils/entryDraft.js';

/** The sheet's slide in and out, and the pill that slides under the chosen tab. */
export function useEntrySheetMotion({ onClose, shouldRender, setShouldRender, setIsExpanded, mode }) {
  // DOM and Animation Refs
  const containerRef = useRef(null);
  const overlayRef = useRef(null);
  const contentRef = useRef(null);
  const indicatorRef = useRef(null);
  const isClosingRef = useRef(false);

  // Tab button refs
  const logBtnRef = useRef(null);
  const incomeBtnRef = useRef(null);
  const planBtnRef = useRef(null);
  const transferBtnRef = useRef(null);

  const { contextSafe } = useGSAP({ scope: containerRef });

  // Update sliding segmented pill position
  const updateTabIndicator = useCallback((targetMode, immediate = false) => {
    if (!indicatorRef.current) return;
    let targetEl = logBtnRef.current;
    if (targetMode === 'income') targetEl = incomeBtnRef.current;
    else if (targetMode === 'plan') targetEl = planBtnRef.current;
    else if (targetMode === 'transfer') targetEl = transferBtnRef.current;
    if (!targetEl) return;

    const { offsetLeft, offsetWidth } = targetEl;

    if (immediate) {
      gsap.set(indicatorRef.current, { x: offsetLeft, width: offsetWidth });
    } else {
      gsap.to(indicatorRef.current, {
        x: offsetLeft,
        width: offsetWidth,
        duration: 0.22,
        ease: 'power2.out'
      });
    }
  }, []);

  // Exit animation execution
  const triggerExit = contextSafe((onDone) => {
    if (isClosingRef.current) return;
    isClosingRef.current = true;

    const isMobile = typeof window !== 'undefined' && window.innerWidth < 768;
    const tl = gsap.timeline({
      onComplete: () => {
        setShouldRender(false);
        isClosingRef.current = false;
        setIsExpanded(false);
        clearEntryDraft();
        if (typeof onDone === 'function') onDone();
        onClose?.();
      }
    });

    if (contentRef.current) {
      tl.to(
        contentRef.current,
        {
          y: isMobile ? '100%' : 16,
          scale: isMobile ? 1 : 0.985,
          opacity: isMobile ? 1 : 0,
          duration: 0.18,
          ease: 'power2.in'
        },
        0
      );
    }

    if (overlayRef.current) {
      tl.to(
        overlayRef.current,
        { opacity: 0, duration: 0.18, ease: 'power2.in' },
        0
      );
    }
  });

  // Entrance animation on mount
  useGSAP(() => {
    if (!shouldRender || isClosingRef.current) return;

    const isMobile = typeof window !== 'undefined' && window.innerWidth < 768;
    gsap.killTweensOf([overlayRef.current, contentRef.current]);

    if (overlayRef.current) {
      gsap.fromTo(
        overlayRef.current,
        { opacity: 0 },
        { opacity: 1, duration: 0.24, ease: 'power2.out' }
      );
    }

    if (contentRef.current) {
      gsap.fromTo(
        contentRef.current,
        {
          y: isMobile ? '100%' : 18,
          scale: isMobile ? 1 : 0.985,
          opacity: isMobile ? 1 : 0
        },
        {
          y: 0,
          scale: 1,
          opacity: 1,
          duration: 0.28,
          ease: 'power3.out'
        }
      );
    }

    requestAnimationFrame(() => {
      updateTabIndicator(mode, true);
    });
  }, { dependencies: [shouldRender], scope: containerRef });

  // Re-measure the tab indicator when the tab strip changes size (web font
  // loading, container-query layout, rotation); measuring once on open can leave
  // it half a tab off.
  useEffect(() => {
    if (!shouldRender || typeof ResizeObserver === 'undefined') return undefined;
    const track = indicatorRef.current?.parentElement;
    if (!track) return undefined;
    const observer = new ResizeObserver(() => updateTabIndicator(mode, true));
    observer.observe(track);
    track.querySelectorAll('.modal-tab-btn').forEach((btn) => observer.observe(btn));
    return () => observer.disconnect();
  }, [shouldRender, mode, updateTabIndicator]);

  // Mode change animation & indicator sync
  useGSAP(() => {
    if (!shouldRender) return;
    updateTabIndicator(mode, false);
  }, { dependencies: [mode], scope: containerRef });

  // Clean up GSAP tweens on unmount
  useEffect(() => {
    return () => {
      releaseEntryDraft();
      if (contentRef.current) gsap.killTweensOf(contentRef.current);
      if (overlayRef.current) gsap.killTweensOf(overlayRef.current);
      if (indicatorRef.current) gsap.killTweensOf(indicatorRef.current);
    };
  }, []);

  return {
    containerRef, overlayRef, contentRef, indicatorRef, isClosingRef, logBtnRef, incomeBtnRef, planBtnRef,
    transferBtnRef, contextSafe, triggerExit
  };
}
