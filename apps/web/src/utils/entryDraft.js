/**
 * What is typed in the open entry sheet, so it survives the sheet being torn
 * down while the user signs in again after their login ends. Kept in memory
 * only, for one sheet at a time, and dropped when the sheet closes, on sign-out
 * and when a different user signs in.
 */
let draft = null; // { key, values }
let heldFor = null; // the user whose login ended with a sheet open
let held = false; // the sheet may be torn down without losing the draft

export function rememberEntryDraft(key, values) {
  draft = { key, values };
}

/** The draft for this sheet ('new' or the edited entry's id), or null. */
export function readEntryDraft(key) {
  return draft && draft.key === key ? draft.values : null;
}

export function clearEntryDraft() {
  draft = null;
  heldFor = null;
  held = false;
}

/** The sheet left the page. Only a login that ended keeps what was typed. */
export function releaseEntryDraft() {
  if (!held) draft = null;
}

/** The login ended: keep the draft for this user only. */
export function holdEntryDraft(userId) {
  heldFor = userId ? String(userId) : null;
  held = true;
}

/** Someone signed in. False (and nothing kept) when it is not the user the draft was held for. */
export function claimEntryDraft(userId) {
  const same = !heldFor || heldFor === String(userId || '');
  heldFor = null;
  if (!same) clearEntryDraft();
  return same;
}
