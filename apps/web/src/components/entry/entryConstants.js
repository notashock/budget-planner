import { DEFAULT_SPEND_CATEGORIES } from '@budget/engine';

/** Spend and plan categories (the pills; also what suggestions may pick). */
export const SPEND_CATEGORIES = [...DEFAULT_SPEND_CATEGORIES, 'Other'];

/**
 * Quick amounts per mode. Tapping one sets the amount (it no longer adds to it).
 */
export const QUICK_INCREMENTS = {
  log: [100, 500, 1000, 2000],
  plan: [100, 500, 1000, 2000],
  income: [500, 1000, 5000, 10000],
  transfer: [500, 1000, 2000, 5000]
};

/**
 * Income sources to start with. Once any source has been used, only the used ones are offered.
 * Salary is deliberately not one of them: the salary schedule is the only source of salary, so
 * logging it here would count it twice. What an investment paid is logged under Invest.
 */
export const INCOME_CATEGORIES = ['Freelance', 'Bonus', 'Gift'];

/** Income source until one is chosen, used or suggested. */
export const DEFAULT_INCOME_TAG = 'Other';

export const isSalaryName = (name) => /^\s*salary\s*$/i.test(name || '');

// Every spend and income carries a place
export const PLACE_REQUIRED = 'Add a place: type it, pick a recent one or use your location.';

/** The place fields an entry sends: an empty name clears the place (and its coordinates). */
export function placePayload(place) {
  const name = (place?.name || '').trim();
  if (!name) return { location: '' };
  return {
    location: name,
    locationLat: place.lat ?? null,
    locationLng: place.lng ?? null
  };
}

// Saved plans carry `recurrence`; only the old items had type 'recurring'
export const isMonthlyPlan = (item) => item?.type === 'recurring' || Boolean(item?.recurrence);
