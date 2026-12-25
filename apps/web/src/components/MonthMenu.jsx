import React, { useState, useMemo, useRef } from 'react';
import { isFuturePeriod, formatPeriodLabel } from '@budget/engine';
import { PlusIcon } from './Icons.jsx';
import { MenuChevron, MenuDivider, MenuHeading, MenuItem, MenuPanel, openWithArrows } from './ui/Menu.jsx';

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'
];

/** Month picker, shown in the Plan and Transactions screen headers. */
export function MonthMenu({
  months = [],
  currentMonth,
  onSelectMonth,
  isReviewMode = false,
  onOpenRollover,
  nextMonthLabel = 'Next Month'
}) {
  const triggerRef = useRef(null);
  const [open, setOpen] = useState(false);

  const monthLabel = currentMonth
    ? (formatPeriodLabel(currentMonth) || 'Select month')
    : 'Select month';

  const activePlanningMonths = useMemo(() => {
    const now = new Date();
    const todayIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const currentYear = now.getFullYear();
    const currentMonthNum = now.getMonth() + 1;

    return months.filter((m) => {
      const isPast = m.endDate
        ? m.endDate < todayIso
        : (m.year < currentYear || (m.year === currentYear && m.month < currentMonthNum));
      // Next month whose salary already landed (e.g. 30 Nov pays December) is listed too
      const isFuture = isFuturePeriod(m, todayIso) && !m.isSalaryCredited;
      return !isPast && !isFuture && !m.isClosed;
    });
  }, [months]);

  const previousPreviewMonths = useMemo(() => {
    const now = new Date();
    const todayIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const currentYear = now.getFullYear();
    const currentMonthNum = now.getMonth() + 1;

    return months.filter((m) => {
      const isPast = m.endDate
        ? m.endDate < todayIso
        : (m.year < currentYear || (m.year === currentYear && m.month < currentMonthNum));
      return isPast;
    });
  }, [months]);


  const monthItem = (m, tag) => (
    <MenuItem
      key={`${m.year}-${m.month}`}
      checked={currentMonth?.year === m.year && currentMonth?.month === m.month}
      tag={tag}
      onClick={() => {
        onSelectMonth(m.year, m.month);
        setOpen(false);
      }}
    >
      {formatPeriodLabel(m) || `${MONTH_NAMES[m.month - 1]} ${m.year}`}
    </MenuItem>
  );

  return (
    <div className="month-menu">
      <button
        ref={triggerRef}
        type="button"
        className="month-picker-btn"
        onClick={() => setOpen((v) => !v)}
        onKeyDown={openWithArrows(() => setOpen(true))}
        aria-label="Select month"
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <span>{monthLabel}</span>
        {isReviewMode && (
          <span className="review-badge-tag" style={{ fontSize: 'var(--fs-2xs)', padding: '1px 5px' }}>
            Preview
          </span>
        )}
        <MenuChevron />
      </button>

      <MenuPanel open={open} onClose={() => setOpen(false)} anchorRef={triggerRef} align="end" role="menu" aria-label="Select month">
        <MenuHeading>Active planning cycle</MenuHeading>
        {activePlanningMonths.map((m) => monthItem(m, 'Current'))}
        {activePlanningMonths.length === 0 && (onOpenRollover ? (
          <MenuItem
            data-testid="header-start-month-btn"
            icon={<PlusIcon size={14} />}
            onClick={() => {
              setOpen(false);
              onOpenRollover();
            }}
          >
            {months.length === 0 ? 'Set up a monthly salary' : `Start ${nextMonthLabel || 'Current Month'}`}
          </MenuItem>
        ) : (
          <div className="app-dropdown-empty">No active planning cycle</div>
        ))}

        {previousPreviewMonths.length > 0 && (
          <>
            <MenuDivider />
            <MenuHeading>Previous</MenuHeading>
            {previousPreviewMonths.map((m) => monthItem(m, 'Preview'))}
          </>
        )}
      </MenuPanel>
    </div>
  );
}
