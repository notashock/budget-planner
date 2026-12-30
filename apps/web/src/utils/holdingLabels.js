/** What an entry of an investment or asset did (ADR 0100), or null for any other entry. */
const LABELS = { buy: 'Investment', back: 'Money back', gain: 'Gain', payout: 'Paid by investment' };

export const holdingEntryType = (tx) => (tx?.holdingId && LABELS[tx.holdingRole]) || null;
