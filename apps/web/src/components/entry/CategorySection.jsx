import React from 'react';
import { OTHER as OTHER_CATEGORY, resolveCategory } from '../../utils/categoryBook.js';

/**
 * Category or income source pills, with a name field under Other. `ranked` is rankCategories' answer:
 * the most used are pills, the rest are under Other.
 */
export function CategorySection({
  label, hint, tag, setTag, otherOpen, setOtherOpen, customCategory, setCustomCategory,
  setCategoryTouched, tagSuggested, setTagSuggested, ranked
}) {
  const known = [...ranked.top, ...ranked.rest];
  return (
    <div className="form-group entry-box-3" data-testid="category-row">
      <div className="entry-row-3">
        <span className="form-label entry-box-3">
          {label}
          {tagSuggested && <span className="field-suggested"> · suggested</span>}
        </span>
      </div>
      <div className="entry-pill-strip" role="listbox" aria-label={label}>
        {[
          ...ranked.top,
          // A chosen category from under Other stays visible beside the top ones
          ...(tag && !otherOpen && !ranked.top.includes(tag) && tag !== OTHER_CATEGORY ? [tag] : []),
          OTHER_CATEGORY
        ].map((t) => {
          const isOtherPill = t === OTHER_CATEGORY;
          const selected = isOtherPill ? otherOpen || tag === OTHER_CATEGORY : !otherOpen && tag === t;
          return (
            <button
              key={t}
              type="button"
              role="option"
              aria-selected={selected}
              className={`entry-choice-pill ${selected ? 'is-selected' : ''}`}
              onClick={() => {
                setCategoryTouched(true);
                setTagSuggested(false);
                if (isOtherPill) {
                  setOtherOpen(true);
                  setTag(customCategory.trim() ? resolveCategory(customCategory, known) : OTHER_CATEGORY);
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
      {otherOpen && (
        <div className="entry-other-category" data-testid="other-category">
          <input
            autoComplete="off"
            type="text"
            className="input-field"
            aria-label={`${label} name`}
            placeholder={hint}
            maxLength={40}
            value={customCategory}
            autoFocus
            onChange={(e) => {
              setCustomCategory(e.target.value);
              setTag(e.target.value.trim() ? resolveCategory(e.target.value, known) : OTHER_CATEGORY);
            }}
          />
          {ranked.rest.length > 0 && (
            <div className="entry-pill-strip entry-other-list" role="listbox" aria-label={label === 'Source' ? 'Your other sources' : 'Your other categories'}>
              {ranked.rest.map((c) => (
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
