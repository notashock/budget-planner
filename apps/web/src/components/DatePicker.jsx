import React, { useState, useRef, useEffect } from 'react';
import { formatDate, getRelativeDay } from '@budget/engine';
import { CalendarIcon, ChevronLeftIcon, ChevronRightIcon } from './Icons.jsx';
import { MenuChevron, MenuPanel, openWithArrows } from './ui/Menu.jsx';

export function DatePicker({
  value = '',
  onChange,
  placeholder = 'Select date',
  disabled = false,
  month = null,
  required = false,
  maxDate = null,
  minDate = null,
  compact = false,
  id = undefined,
  label = undefined // names the trigger for screen readers
}) {
  const [isOpen, setIsOpen] = useState(false);
  const triggerRef = useRef(null);

  // Parse current value or fallback to today/month
  const today = new Date();
  const parsedDate = value ? new Date(value + 'T00:00:00') : null;

  const defaultYear = parsedDate
    ? parsedDate.getFullYear()
    : month?.year || today.getFullYear();
  const defaultMonth = parsedDate
    ? parsedDate.getMonth()
    : (month?.month ? month.month - 1 : today.getMonth());

  const [viewYear, setViewYear] = useState(defaultYear);
  const [viewMonth, setViewMonth] = useState(defaultMonth);

  // Sync view when value changes
  useEffect(() => {
    if (value) {
      const d = new Date(value + 'T00:00:00');
      if (!isNaN(d.getTime())) {
        setViewYear(d.getFullYear());
        setViewMonth(d.getMonth());
      }
    }
  }, [value]);

  const monthNames = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'
  ];

  const handlePrevMonth = () => {
    if (viewMonth === 0) {
      setViewMonth(11);
      setViewYear((y) => y - 1);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const handleNextMonth = () => {
    if (viewMonth === 11) {
      setViewMonth(0);
      setViewYear((y) => y + 1);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  const handleSelectDay = (dayNum, targetYear, targetMonth) => {
    const pad = (n) => String(n).padStart(2, '0');
    const formatted = `${targetYear}-${pad(targetMonth + 1)}-${pad(dayNum)}`;
    onChange?.(formatted);
    setIsOpen(false);
  };

  const handleSelectToday = () => {
    const now = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const formatted = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
    onChange?.(formatted);
    setIsOpen(false);
  };

  const handleSelectYesterday = () => {
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    const pad = (n) => String(n).padStart(2, '0');
    const formatted = `${yesterday.getFullYear()}-${pad(yesterday.getMonth() + 1)}-${pad(yesterday.getDate())}`;
    onChange?.(formatted);
    setIsOpen(false);
  };

  const handleClear = () => {
    onChange?.('');
    setIsOpen(false);
  };

  // Build calendar matrix
  const firstDayOfWeek = new Date(viewYear, viewMonth, 1).getDay();
  const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
  const daysInPrevMonth = new Date(viewYear, viewMonth, 0).getDate();

  const days = [];

  // Prev month filler days
  for (let i = firstDayOfWeek - 1; i >= 0; i--) {
    days.push({
      day: daysInPrevMonth - i,
      month: viewMonth === 0 ? 11 : viewMonth - 1,
      year: viewMonth === 0 ? viewYear - 1 : viewYear,
      isCurrentMonth: false
    });
  }

  // Current month days
  for (let i = 1; i <= daysInMonth; i++) {
    days.push({
      day: i,
      month: viewMonth,
      year: viewYear,
      isCurrentMonth: true
    });
  }

  // Next month filler days (fill up to multiple of 7)
  const remaining = 7 - (days.length % 7);
  if (remaining < 7) {
    for (let i = 1; i <= remaining; i++) {
      days.push({
        day: i,
        month: viewMonth === 11 ? 0 : viewMonth + 1,
        year: viewMonth === 11 ? viewYear + 1 : viewYear,
        isCurrentMonth: false
      });
    }
  }

  // Formatted trigger label
  const renderTriggerLabel = () => {
    if (!value) {
      return <span style={{ color: 'var(--text-muted)' }}>{placeholder}</span>;
    }

    const d = new Date(value + 'T00:00:00');
    if (isNaN(d.getTime())) return value;

    const monthStr = monthNames[d.getMonth()]?.slice(0, 3);
    const dayStr = d.getDate();
    const yearStr = d.getFullYear();

    // Check if pre-month
    if (month?.year && month?.month) {
      const relDay = getRelativeDay(value, month.year, month.month);
      if (relDay < 0) {
        return (
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
            <span style={{ fontSize: 'var(--fs-2xs)', fontWeight: 600, color: 'var(--brand)' }}>Day {relDay}</span>
            <span>·</span>
            <span>{monthStr} {dayStr}, {yearStr}</span>
          </span>
        );
      }
    }

    return `${monthStr} ${dayStr}, ${yearStr}`;
  };

  const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  const yesterdayStr = `${yesterday.getFullYear()}-${String(yesterday.getMonth() + 1).padStart(2, '0')}-${String(yesterday.getDate()).padStart(2, '0')}`;

  const renderCompactLabel = () => {
    if (!value) {
      return <span style={{ color: 'var(--text-muted)' }}>{placeholder || 'Date'}</span>;
    }
    const d = new Date(value + 'T00:00:00');
    if (isNaN(d.getTime())) return value;
    const monthStr = monthNames[d.getMonth()]?.slice(0, 3);
    const dayStr = d.getDate();
    return <span className="tabular-nums" style={{ fontWeight: 600 }}>{`${dayStr} ${monthStr}`}</span>;
  };

  return (
    <div className={`datepicker-container ${compact ? 'compact' : ''}`}>
      <button
        ref={triggerRef}
        id={id}
        aria-label={label ? `${label}: ${value || placeholder}` : undefined}
        type="button"
        className={`datepicker-trigger ${compact ? 'compact' : ''} ${isOpen ? 'open' : ''}`}
        disabled={disabled}
        onClick={() => setIsOpen((v) => !v)}
        onKeyDown={openWithArrows(() => setIsOpen(true))}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
      >
        <span style={{ display: 'flex', alignItems: 'center', gap: compact ? '6px' : '8px' }}>
          <CalendarIcon size={14} color="var(--text-secondary)" />
          {compact ? renderCompactLabel() : renderTriggerLabel()}
        </span>
        <MenuChevron />
      </button>

      <MenuPanel
        open={isOpen}
        onClose={() => setIsOpen(false)}
        anchorRef={triggerRef}
        align={compact ? 'end' : 'start'}
        className="datepicker-popover"
        role="dialog"
        aria-label="Choose Date"
      >
        {/* Quick Shortcuts Header */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', paddingBottom: '6px', borderBottom: '1px solid var(--border)' }}>
          <button
            type="button"
            className="btn-subtle"
            disabled={Boolean(maxDate && todayStr > maxDate) || Boolean(minDate && todayStr < minDate)}
            style={{
              flex: 1,
              fontSize: 'var(--fs-2xs)',
              padding: '3px 8px',
              justifyContent: 'center',
              opacity: (maxDate && todayStr > maxDate) || (minDate && todayStr < minDate) ? 0.3 : 1
            }}
            onClick={handleSelectToday}
          >
            Today
          </button>
          <button
            type="button"
            className="btn-subtle"
            disabled={Boolean((minDate && yesterdayStr < minDate) || (maxDate && yesterdayStr > maxDate))}
            style={{
              flex: 1,
              fontSize: 'var(--fs-2xs)',
              padding: '3px 8px',
              justifyContent: 'center',
              opacity: (minDate && yesterdayStr < minDate) ? 0.3 : 1
            }}
            onClick={handleSelectYesterday}
          >
            Yesterday
          </button>
          {!required && value && (
            <button
              type="button"
              className="btn-subtle"
              style={{ fontSize: 'var(--fs-2xs)', padding: '3px 8px', color: 'var(--text-muted)' }}
              onClick={handleClear}
              title="Clear date selection"
            >
              Clear
            </button>
          )}
        </div>

        {/* Month Navigator */}
        <div className="datepicker-header">
          <button
            type="button"
            className="datepicker-nav-btn"
            onClick={handlePrevMonth}
            title="Previous month"
            aria-label="Previous month"
          >
            <ChevronLeftIcon size={12} />
          </button>
          <span className="datepicker-title">
            {monthNames[viewMonth]} {viewYear}
          </span>
          <button
            type="button"
            className="datepicker-nav-btn"
            onClick={handleNextMonth}
            title="Next month"
            aria-label="Next month"
          >
            <ChevronRightIcon size={12} />
          </button>
        </div>

        {/* Weekday labels */}
        <div className="datepicker-weekdays">
          <span>Su</span>
          <span>Mo</span>
          <span>Tu</span>
          <span>We</span>
          <span>Th</span>
          <span>Fr</span>
          <span>Sa</span>
        </div>

        {/* Days Grid */}
        <div className="datepicker-days-grid">
          {days.map((item, index) => {
            const pad = (n) => String(n).padStart(2, '0');
            const cellDateStr = `${item.year}-${pad(item.month + 1)}-${pad(item.day)}`;
            const isSelected = value === cellDateStr;
            const isToday = todayStr === cellDateStr;
            const isPastMax = maxDate && cellDateStr > maxDate;
            const isBeforeMin = minDate && cellDateStr < minDate;
            const isDisabledDay = Boolean(isPastMax || isBeforeMin);

            return (
              <button
                key={`${item.year}-${item.month}-${item.day}-${index}`}
                type="button"
                disabled={isDisabledDay}
                className={`datepicker-day ${item.isCurrentMonth ? '' : 'outside-month'} ${isSelected ? 'selected' : ''} ${isToday ? 'today' : ''}`}
                onClick={() => !isDisabledDay && handleSelectDay(item.day, item.year, item.month)}
                style={isDisabledDay ? { opacity: 0.25, cursor: 'not-allowed', textDecoration: 'line-through' } : {}}
              >
                {item.day}
              </button>
            );
          })}
        </div>
      </MenuPanel>
    </div>
  );
}
