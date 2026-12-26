import { useRef } from 'react';
import gsap from 'gsap';

/** Swiping the phone sheet: up to expand, down to shrink or close. */
export function useSheetDrag({
  isExpanded, setIsExpanded, setConfirmDiscard, overlayRef, contentRef, triggerExit, isDirty
}) {
  // Touch gesture tracking for mobile bottom-sheet
  const touchStartY = useRef(0);
  const touchStartTime = useRef(0);
  const touchStartScrollTop = useRef(0);
  const isDraggingSheet = useRef(false);
  // A touch that starts inside an open dropdown list scrolls that list, never the sheet
  const touchInDropdown = useRef(false);

  // Smooth scroll handler
  const handleScroll = (e) => {
    if (typeof window === 'undefined' || window.innerWidth >= 768) return;
    if (e.target.scrollTop > 10 && !isExpanded) {
      setIsExpanded(true);
    }
  };

  // Touch gesture physics for mobile sheet
  const handleTouchStart = (e) => {
    if (typeof window === 'undefined' || window.innerWidth >= 768) return;
    touchStartY.current = e.touches[0].clientY;
    touchStartTime.current = Date.now();
    touchInDropdown.current = Boolean(e.target.closest?.('.app-dropdown-menu, .datepicker-popover, [role="listbox"]'));
    // Drag the sheet down only when whatever is under the finger is scrolled to its top
    let scroller = e.target;
    while (scroller && scroller !== contentRef.current && !(scroller.scrollHeight > scroller.clientHeight && /auto|scroll/.test(getComputedStyle(scroller).overflowY))) {
      scroller = scroller.parentElement;
    }
    touchStartScrollTop.current = (scroller || contentRef.current)?.scrollTop ?? 0;
    isDraggingSheet.current = false;
  };

  const handleTouchMove = (e) => {
    if (typeof window === 'undefined' || window.innerWidth >= 768 || !contentRef.current) return;
    if (touchInDropdown.current) return;
    const currentY = e.touches[0].clientY;
    const deltaY = currentY - touchStartY.current;

    if (!isExpanded && deltaY < -12) {
      setIsExpanded(true);
    }

    if ((touchStartScrollTop.current <= 0 && deltaY > 0) || isDraggingSheet.current) {
      isDraggingSheet.current = true;
      if (e.cancelable) e.preventDefault();
      const clampedY = gsap.utils.clamp(0, window.innerHeight, deltaY);
      gsap.set(contentRef.current, { y: clampedY });
      const progress = gsap.utils.clamp(0, 1, 1 - clampedY / 320);
      if (overlayRef.current) {
        gsap.set(overlayRef.current, { opacity: progress });
      }
    }
  };

  const handleTouchEnd = (e) => {
    if (!contentRef.current || typeof window === 'undefined' || window.innerWidth >= 768) return;

    if (isDraggingSheet.current) {
      isDraggingSheet.current = false;
      const currentY = e.changedTouches[0].clientY;
      const deltaY = currentY - touchStartY.current;
      const elapsed = Date.now() - touchStartTime.current;
      const velocity = deltaY / (elapsed || 1);

      if (isExpanded) {
        if (deltaY > 50 || (velocity > 0.4 && deltaY > 20)) {
          setIsExpanded(false);
          gsap.to(contentRef.current, { y: 0, duration: 0.18, ease: 'power2.out' });
          if (overlayRef.current) {
            gsap.to(overlayRef.current, { opacity: 1, duration: 0.18, ease: 'power2.out' });
          }
        } else {
          gsap.to(contentRef.current, { y: 0, duration: 0.18, ease: 'power2.out' });
          if (overlayRef.current) {
            gsap.to(overlayRef.current, { opacity: 1, duration: 0.18, ease: 'power2.out' });
          }
        }
      } else {
        if (deltaY > 80 || (velocity > 0.45 && deltaY > 25)) {
          if (isDirty) {
            // Snap back and ask instead of throwing the entry away
            gsap.to(contentRef.current, { y: 0, duration: 0.18, ease: 'power2.out' });
            if (overlayRef.current) gsap.to(overlayRef.current, { opacity: 1, duration: 0.18, ease: 'power2.out' });
            setConfirmDiscard(true);
          } else {
            triggerExit();
          }
        } else {
          gsap.to(contentRef.current, { y: 0, duration: 0.18, ease: 'power2.out' });
          if (overlayRef.current) {
            gsap.to(overlayRef.current, { opacity: 1, duration: 0.18, ease: 'power2.out' });
          }
        }
      }
    }
  };

  return { handleScroll, handleTouchStart, handleTouchMove, handleTouchEnd };
}
