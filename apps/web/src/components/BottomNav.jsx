import React from 'react';
import { PlusIcon, ZapIcon } from './Icons.jsx';
import { NAV_TABS } from './AppSidebar.jsx';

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
  // Slots left to right, like Android's dock: tab, tab, +, tab, tab
  const slots = [...NAV_TABS.slice(0, 2), null, ...NAV_TABS.slice(2)];
  const activeSlot = slots.findIndex((tab) => tab?.id === activeTab);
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
      <div className="dock-row">
        <nav className="bottom-nav" aria-label="Tabs">
          <span
            className="dock-indicator"
            aria-hidden="true"
            style={{ '--dock-slot': Math.max(activeSlot, 0), opacity: activeSlot < 0 ? 0 : 1 }}
          />
          {slots.map((tab) => {
            if (!tab) {
              return (
                <div key="add" className="dock-add-slot">
                  {!isReviewMode && (
                    <button type="button" className="dock-add" onClick={() => onOpenUnifiedEntry?.('log')} aria-label="Quick Add Entry" title="Add an entry">
                      <PlusIcon size={22} color="currentColor" strokeWidth={2.4} />
                    </button>
                  )}
                </div>
              );
            }
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                className={`nav-tab ${isActive ? 'active' : ''}`}
                aria-current={isActive ? 'page' : undefined}
                title={tab.label}
                onClick={() => onSelectTab(tab.id)}
              >
                <tab.Icon size={22} color="currentColor" strokeWidth={isActive ? 2.3 : 1.9} />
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
