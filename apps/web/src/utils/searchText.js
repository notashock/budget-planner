/** Search words that look like money, without currency sign or commas: '₹6,102' gives '6102'. */
const asAmount = (word) => (/^[^\p{L}\d]*\d[\d,]*(\.\d{0,2})?$/u.test(word) ? word.replace(/[^\d.]/g, '') : null);

/** True when every word is in `text` (lower case) or starts the amount, in minor units. */
export function matchesSearch(words, text, amountMinor) {
  const amount = (Math.abs(Number(amountMinor) || 0) / 100).toFixed(2);
  return words.every((word) => {
    if (text.includes(word)) return true;
    const typed = asAmount(word);
    return typed !== null && amount.startsWith(typed);
  });
}
