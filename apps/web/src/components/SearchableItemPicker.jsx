import React, { useRef, useState } from 'react';
import { formatCurrency, formatDisplayDate } from '@budget/engine';
import { MenuChevron, MenuItem, MenuPanel, openWithArrows } from './ui/Menu.jsx';

/** A form field that picks one entry from a list, with a search box when the list is long. */
export function SearchableItemPicker({
  items = [],
  selectedId = '',
  onSelect,
  currencySymbol = '₹',
  placeholder = 'Unexpected spending',
  // Wording for the "not linked" option, the search box and an empty search.
  // Defaults suit planned bills; a refund passes its own (past spends).
  noneLabel = 'Unexpected spending',
  searchPlaceholder = 'Search planned transactions...',
  emptyText = 'No planned items match',
  // Show each item's date (past spends)
  showDate = false,
  // Optional accessible name prefix (the refund picker uses "Refund for"); by default the visible text names the button
  ariaLabel = ''
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [search, setSearch] = useState('');
  const triggerRef = useRef(null);
  const searchInputRef = useRef(null);

  const close = () => {
    setIsOpen(false);
    setSearch('');
  };

  const selectedItem = (items || []).find((it) => it._id === selectedId);

  const filteredItems = (items || []).filter((it) =>
    String(it.name || '').toLowerCase().includes(search.toLowerCase())
  );

  const handleChoose = (id) => {
    onSelect?.(id);
    close();
  };

  const noteOf = (item) => [
    formatCurrency(item.amount, currencySymbol),
    showDate && item.date ? formatDisplayDate(item.date, false) : null
  ].filter(Boolean).join(' · ');
  const tagOf = (item) => (item.type !== 'recurring' ? null : item.isFixed ? 'Fixed' : 'Recurring');

  return (
    <div className="searchable-item-picker-container">
      <button
        ref={triggerRef}
        type="button"
        className={`app-select-trigger ${isOpen ? 'active' : ''}`}
        onClick={() => (isOpen ? close() : setIsOpen(true))}
        onKeyDown={openWithArrows(() => setIsOpen(true))}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-label={ariaLabel ? (selectedItem ? `${ariaLabel}: ${selectedItem.name}` : `${ariaLabel}: ${placeholder}`) : undefined}
      >
        <span className={selectedItem ? 'app-select-value' : 'app-select-placeholder'}>
          {selectedItem ? selectedItem.name : placeholder}
        </span>
        {selectedItem && tagOf(selectedItem) && <span className="app-dropdown-tag">{tagOf(selectedItem)}</span>}
        {selectedItem && <span className="app-dropdown-detail tabular-nums">{noteOf(selectedItem)}</span>}
        <MenuChevron />
      </button>

      <MenuPanel
        open={isOpen}
        onClose={close}
        anchorRef={triggerRef}
        initialFocusRef={searchInputRef}
        matchWidth
        role="listbox"
      >
        {(items || []).length > 2 && (
          <div className="app-dropdown-search">
            <input
              autoComplete="off"
              ref={searchInputRef}
              type="text"
              placeholder={searchPlaceholder}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
        )}

        <MenuItem role="option" checked={!selectedId} onClick={() => handleChoose('')}>{noneLabel}</MenuItem>

        {filteredItems.map((item) => (
          <MenuItem
            key={item._id}
            role="option"
            checked={selectedId === item._id}
            tag={tagOf(item)}
            detail={noteOf(item)}
            onClick={() => handleChoose(item._id)}
          >
            {item.name}
          </MenuItem>
        ))}

        {filteredItems.length === 0 && search && (
          <div className="app-dropdown-empty">{emptyText} "{search}"</div>
        )}
      </MenuPanel>
    </div>
  );
}
