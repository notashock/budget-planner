import React from 'react';
import { OTHER as OTHER_CATEGORY, resolveCategory } from '../../utils/categoryBook.js';
import { INCOME_CATEGORIES } from './entryConstants.js';

/** Category (or income source) pills, with a name field under Other. */
export function CategorySection({
  mode, tag, setTag, incomeTag, setIncomeTag, otherOpen, setOtherOpen, customCategory, setCustomCategory,
  setCategoryTouched, tagSuggested, setTagSuggested, spendCategories, knownSpendCategories, categoryRowLabel
}) {
  return (
    <div className="form-group entry-box-3" data-testid="category-row">
      <div className="entry-row-3">
        <span className="form-label entry-box-3">
          {categoryRowLabel}
          {mode !== 'income' && tagSuggested && <span className="field-suggested"> · suggested</span>}
        </span>
      </div>
      <div className="entry-pill-strip" role="listbox" aria-label={categoryRowLabel}>
        {(mode === 'income'
          ? INCOME_CATEGORIES
          : [
              ...spendCategories.top,
              // A chosen category from under Other stays visible beside the top ones
              ...(tag && !otherOpen && !spendCategories.top.includes(tag) && tag !== OTHER_CATEGORY ? [tag] : []),
              OTHER_CATEGORY
            ]
        ).map((t) => {
          const isOtherPill = mode !== 'income' && t === OTHER_CATEGORY;
          const selected = mode === 'income' ? incomeTag === t : (isOtherPill ? otherOpen || tag === OTHER_CATEGORY : !otherOpen && tag === t);
          return (
            <button
              key={t}
              type="button"
              role="option"
              aria-selected={selected}
              className={`entry-choice-pill ${selected ? 'is-selected' : ''}`}
              onClick={() => {
                if (mode === 'income') {
                  setIncomeTag(t);
                  return;
                }
                setCategoryTouched(true);
                setTagSuggested(false);
                if (isOtherPill) {
                  setOtherOpen(true);
                  setTag(customCategory.trim() ? resolveCategory(customCategory, knownSpendCategories) : OTHER_CATEGORY);
                } else {
                  setOtherOpen(false);
                  setTag(t);
                }
              }}
            >
              {t}
            </button>
          );
        })}
      </div>
      {mode !== 'income' && otherOpen && (
        <div className="entry-other-category" data-testid="other-category">
          <input
            autoComplete="off"
            type="text"
            className="input-field"
            aria-label="Category name"
            placeholder="Name it: Rent, Pets, Gifts…"
            maxLength={40}
            value={customCategory}
            autoFocus
            onChange={(e) => {
              setCustomCategory(e.target.value);
              setTag(e.target.value.trim() ? resolveCategory(e.target.value, knownSpendCategories) : OTHER_CATEGORY);
            }}
          />
          {spendCategories.rest.length > 0 && (
            <div className="entry-pill-strip entry-other-list" role="listbox" aria-label="Your other categories">
              {spendCategories.rest.map((c) => (
                <button
                  key={c}
                  type="button"
                  role="option"
                  aria-selected={tag === c}
                  className={`entry-choice-pill is-quiet ${tag === c ? 'is-selected' : ''}`}
                  onClick={() => {
                    setTag(c);
                    setCustomCategory('');
                    setOtherOpen(false);
                  }}
                >
                  {c}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
