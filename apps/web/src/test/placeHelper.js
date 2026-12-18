import { fireEvent } from '@testing-library/react';

/** Spends and income need a place before they save: type one into the sheet's Place field. */
export function fillPlace(value = 'Home') {
  const el = document.getElementById('entry-place');
  if (el) fireEvent.change(el, { target: { value } });
}
