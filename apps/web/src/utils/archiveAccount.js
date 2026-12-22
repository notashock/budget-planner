/**
 * What to ask before archiving an account that isn't empty: an archived account leaves Plan
 * and the totals, so the money in it goes somewhere else first. The server refuses it too.
 * @param {object} account
 * @param {(minor: number) => string} money - formats an amount without its sign
 * @returns {object|null} dialog text, or null when the account is empty and can be archived
 */
export function moveMoneyFirstPrompt(account, money) {
  const balance = Number(account?.currentBalance) || 0;
  if (balance === 0) return null;
  const name = account.name || 'This account';
  if (balance < 0) {
    return {
      title: `${name} is overdrawn by ${money(balance)}`,
      message: 'Bring it back to zero, then archive it.',
      confirmLabel: 'OK',
      canMove: false
    };
  }
  return {
    title: `Move ${money(balance)} out first`,
    message: `${name} still holds money. Move it to another account, then archive it.`,
    confirmLabel: 'Move money',
    canMove: true
  };
}
