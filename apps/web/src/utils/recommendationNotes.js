/**
 * Short notes for the recommender's extra fields (ADRs 0072-0077): salary dependency,
 * confidence, why earlier days were skipped, the card alternative, the next-cycle date,
 * the saving plan and the floor advice. Shared by the entry modal and the Goals page.
 */

const SKIP_REASON = {
  floor: 'scheduled bills would take you below your minimum',
  pace: 'your usual day-to-day spending would take you below your minimum',
  goal_reserve: 'money set aside for your other goals would be used',
  day_balance: 'the balance that day is too low',
  account_min: 'the paying account would drop below its minimum',
  headroom: 'waiting keeps much more spare'
};

const CONFIDENCE = {
  high: 'High confidence: based on your past months.',
  medium: 'Medium confidence: little spending history yet.',
  low: 'Low confidence: this date can still move.'
};

/** `money(minor)` and `date(iso)` format values for display. Returns an array of strings. */
export function recommendationNotes(rec, { money, date }) {
  if (!rec) return [];
  const notes = [];

  const first = rec.skippedDays?.[0];
  if (first && SKIP_REASON[first.reason]) {
    notes.push(`${rec.recommendedDate ? 'Not earlier' : 'Why not this month'}: ${SKIP_REASON[first.reason]}.`);
  }

  if (rec.recommendedDate) {
    if (rec.status === 'tight') notes.push('Tight: it fits, but with little spare.');
    if (rec.dependsOnSalary) {
      notes.push(`Needs your salary${rec.salaryExpectedDate ? ` (expected ${date(rec.salaryExpectedDate)})` : ''} to arrive first.`);
    }
    if (rec.confidence && CONFIDENCE[rec.confidence]) notes.push(CONFIDENCE[rec.confidence]);
  } else if (rec.nextCycle?.recommendedDate) {
    notes.push(`Next month it fits from ${date(rec.nextCycle.recommendedDate)}.`);
  }

  const card = rec.cardOption;
  if (card) {
    notes.push(`Or pay with ${card.cardName} now: the bill is due ${date(card.billDueDate)} (${card.interestFreeDays} days interest-free).`);
  }

  const fund = rec.sinkingFund;
  if (fund && !rec.recommendedDate && fund.perPeriod > 0) {
    notes.push(`Set aside ${money(fund.perPeriod)} a month to buy it by ${date(fund.targetDate)}.`);
  }

  const floor = rec.floorAdvice;
  if (floor) notes.push(`Tip: a minimum of ${money(floor.suggestedFloor)} covers ${floor.months} months of fixed bills.`);

  return notes;
}
