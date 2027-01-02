import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { PlusIcon, ZapIcon } from './Icons.jsx';
import { LiquidDrop } from './LiquidDrop.jsx';
import { useDockSwipe } from '../hooks/useDockSwipe.js';
import { NAV_TABS } from './AppSidebar.jsx';
import { isSettling, isViewing, leaveView, onViewingChange } from '../utils/viewing.js';

/**
 * False while the user views something: scrolls down the page, has an entry open
 * or searches. True again as soon as they scroll up, reach the top, close it or
 * change tab.
 */
function useShownWhileScrolling(activeTab) {
  const [shown, setShown] = useState(true);
  const viewing = useSyncExternalStore(onViewingChange, isViewing);
  const lastY = useRef(0);

  useEffect(() => {
    lastY.current = window.scrollY;
    setShown(true);
  }, [activeTab]);

  useEffect(() => {
    const onScroll = () => {
      // Clamped: the rubber band at either end of the page is not reading on
      const end = document.documentElement.scrollHeight - window.innerHeight;
      const y = Math.max(0, Math.min(window.scrollY, end));
      const moved = y - lastY.current;
      if (isSettling()) {
        lastY.current = y;
        return;
      }
      if (y > 8 && Math.abs(moved) < 8) return;
      lastY.current = y;
      setShown(y <= 8 || moved < 0);
      if (moved < 0) leaveView();
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  return shown && !viewing;
}

export function BottomNav({
  activeTab,
  onSelectTab,
  onOpenUnifiedEntry,
  isReviewMode = false,
  hasActivePlanningMonth = true,
  onOpenRollover,
  nextMonthLabel = 'Next Month',
  youMenu = null
}) {
  const activeSlot = NAV_TABS.findIndex((tab) => tab.id === activeTab);
  const addShown = useShownWhileScrolling(activeTab);
  const { drag, handlers } = useDockSwipe(activeSlot, NAV_TABS.length, (i) => onSelectTab(NAV_TABS[i].id));
  const youVisible = activeTab === 'plan';

  return (
    <div className="bottom-dock">
      {isReviewMode && !hasActivePlanningMonth && onOpenRollover && (
        <button
          type="button"
          className="dock-rollover"
          onClick={onOpenRollover}
          aria-label={`Start ${nextMonthLabel || 'Next Month'}`}
          data-testid="bottom-nav-rollover-btn"
        >
          <ZapIcon size={14} /><span>Start {nextMonthLabel || 'Next Month'}</span>
        </button>
      )}
      {/* Above the "You" bubble; keyboard focus brings it back while it is away */}
      {!isReviewMode && (
        <button
          type="button"
          className={`dock-add${addShown ? '' : ' is-away'}`}
          onClick={() => onOpenUnifiedEntry?.('log')}
          aria-label="Quick Add Entry"
          title="Add an entry"
        >
          <PlusIcon size={26} color="currentColor" strokeWidth={2.2} />
        </button>
      )}
      <div className="dock-row">
        <nav className="bottom-nav" aria-label="Tabs" {...handlers}>
          <LiquidDrop slot={Math.max(drag ?? activeSlot, 0)} slots={NAV_TABS.length} hidden={activeSlot < 0} />
          {NAV_TABS.map((tab, i) => {
            const isActive = activeTab === tab.id;
            // The icon the drop is over is the lit one
            const lit = drag === null ? isActive : Math.round(drag) === i;
            return (
              <button
                key={tab.id}
                type="button"
                className={`nav-tab ${lit ? 'active' : ''}`}
                aria-current={isActive ? 'page' : undefined}
                title={tab.label}
                onClick={() => onSelectTab(tab.id)}
              >
                <tab.Icon size={22} color="currentColor" strokeWidth={lit ? 2.3 : 1.9} />
                <span className="sr-only">{tab.label}</span>
              </button>
            );
          })}
        </nav>
        {/* "You" sits beside the dock on Plan and tucks away on the other tabs */}
        {youMenu && <div className={`dock-you${youVisible ? '' : ' is-away'}`} aria-hidden={youVisible ? undefined : true}>{youMenu}</div>}
      </div>
    </div>
  );
}
