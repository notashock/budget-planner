export const normalizeId = (val) => {
  if (!val) return null;
  if (typeof val === 'string') return val.trim();
  if (val._id) return String(val._id).trim();
  if (val.id) return String(val.id).trim();
  if (val.accountId) return String(val.accountId).trim();
  if (typeof val.toString === 'function') {
    const s = val.toString();
    if (s && s !== '[object Object]') return s.trim();
  }
  return null;
};

export const toPlainObj = (x) => {
  if (!x) return x;
  if (typeof x.toObject === 'function') return x.toObject();
  if (x._doc) return { ...x._doc };
  return x;
};

// Your own money on each day: the balance minus what you hold for others
export const toOwnPoints = (points, byDay) => (points || []).map((p) => ({
  day: p.day,
  date: p.date,
  balance: p.balance - Math.max(0, (byDay && byDay[p.day]) || 0)
}));
