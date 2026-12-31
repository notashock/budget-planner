const BASE_API_URL = import.meta.env.VITE_API_URL || '';
// Auth now lives in an httpOnly cookie set by the server, which page scripts
// cannot read. A token an older version left in localStorage is sent once to
// /api/auth/me so the server can move it into the cookie, then deleted.
const LEGACY_TOKEN_STORAGE_KEY = 'budget_auth_token';
function takeLegacyToken() {
  try {
    if (typeof localStorage === 'undefined') return null;
    const token = localStorage.getItem(LEGACY_TOKEN_STORAGE_KEY);
    if (token) localStorage.removeItem(LEGACY_TOKEN_STORAGE_KEY);
    return token;
  } catch {
    return null; // storage unavailable (private mode)
  }
}

// Resources that have an /api/v1 route use it. Auth, settings, salary templates
// and AI have no v1 counterpart yet (docs/api-v1-migration.md).
const V1 = '/api/v1';

function accountsUrl(type, includeArchived) {
  const params = new URLSearchParams();
  if (type) params.set('type', type);
  if (includeArchived) params.set('includeArchived', 'true');
  const qs = params.toString();
  return `${V1}/accounts${qs ? `?${qs}` : ''}`;
}

// In-flight request deduplication map to eliminate redundant concurrent network calls
const pendingRequests = new Map();

// Micro-cache for idempotent GET calls (TTL-based with automatic mutation invalidation)
const responseCache = new Map();
const DEFAULT_CACHE_TTL_MS = 25000; // 25 seconds

// Counts finished writes. A read that started before a write finished may carry
// the data from before it, so its answer is not kept for later reads.
let writesFinished = 0;

// A write finished (or may have, when no answer came): reads from now on must
// ask the server again, not reuse saved answers or join reads already running.
function forgetReadsBeforeWrite() {
  writesFinished += 1;
  responseCache.clear();
  pendingRequests.clear();
}

export function clearApiCache(pattern = null) {
  if (!pattern) {
    responseCache.clear();
    return;
  }
  for (const key of responseCache.keys()) {
    if (key.includes(pattern)) {
      responseCache.delete(key);
    }
  }
}

// How long one request may take before it fails with code TIMEOUT. AI calls
// pass a longer timeoutMs.
const REQUEST_TIMEOUT_MS = 30000;

function timeoutSignal(ms) {
  return typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
    ? AbortSignal.timeout(ms)
    : undefined;
}

function isTimeout(err) {
  return err?.name === 'TimeoutError' || err?.name === 'AbortError';
}

/** fetch failed before any answer: no connection, or no answer in time. */
function networkError(cause) {
  const timedOut = isTimeout(cause);
  const err = new Error(timedOut
    ? 'The server did not answer in time. Check your connection and try again.'
    : 'Could not reach the server. Check your connection and try again.');
  err.code = timedOut ? 'TIMEOUT' : 'NETWORK_ERROR';
  err.status = 0;
  err.cause = cause;
  return err;
}

// Called when the server answers 401 to a signed-in request: the auth cookie
// expired or was revoked. The app sets it to go back to the sign-in screen.
// Sign-in, sign-up, sign-out and the session check report 401 themselves.
let onUnauthorized = null;
export function setUnauthorizedHandler(handler) {
  onUnauthorized = typeof handler === 'function' ? handler : null;
}
const AUTH_PATHS = ['/api/auth/login', '/api/auth/register', '/api/auth/logout', '/api/auth/me'];

// Bumped on login/logout so cached GET responses never leak across users.
let authEpoch = 0;

// A new record is sent with an Idempotency-Key. When no answer came back, the save may have
// gone through all the same: the key is kept, so saving the same thing again gives back the
// first result instead of adding a second entry. Any real answer ends the key.
const KEPT_KEY_MS = 10 * 60 * 1000;
const IN_PROGRESS_WAITS_MS = [500, 1000, 2000, 4000];
const unansweredKeys = new Map();

function newKey() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return `web-${Date.now()}-${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`;
}

/** The key for this save: the one kept from an unanswered attempt at the same thing, or a new one. */
function idempotencyKeyFor(signature) {
  const now = Date.now();
  for (const [sig, kept] of unansweredKeys) {
    if (now - kept.at > KEPT_KEY_MS) unansweredKeys.delete(sig);
  }
  const kept = unansweredKeys.get(signature);
  if (kept) return kept.key;
  const key = newKey();
  unansweredKeys.set(signature, { key, at: now });
  return key;
}

const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

async function request(url, options = {}) {
  const method = (options.method || 'GET').toUpperCase();
  const fullUrl = url.startsWith('http') ? url : `${BASE_API_URL}${url}`;
  const isGet = method === 'GET';

  // Invalidate cache on mutations to prevent stale UI state
  if (!isGet) {
    clearApiCache();
  }

  // Check TTL cache for GET requests
  const cacheKey = `${authEpoch}:${fullUrl}`;
  if (isGet && !options.bypassCache) {
    const cached = responseCache.get(cacheKey);
    if (cached && Date.now() - cached.timestamp < (options.cacheTtlMs || DEFAULT_CACHE_TTL_MS)) {
      return cached.data;
    }
  }

  // Deduplicate simultaneous in-flight GET requests
  if (isGet && pendingRequests.has(cacheKey)) {
    return pendingRequests.get(cacheKey);
  }

  // Only /api/v1 replays a repeated key; edits and deletes are safe to repeat as they are
  const writeSignature = method === 'POST' && url.startsWith(V1)
    ? `${authEpoch} ${url} ${options.body || ''}`
    : null;

  const executeRequest = async () => {
    const writesAtStart = writesFinished;
    const headers = {
      'Content-Type': 'application/json',
      // Required by the server's CSRF guard for cookie-authenticated writes
      'X-Requested-With': 'fetch',
      // The server works out "today" in the user's timezone (minutes east of UTC)
      'X-Timezone-Offset': String(-new Date().getTimezoneOffset()),
      ...(writeSignature ? { 'Idempotency-Key': idempotencyKeyFor(writeSignature) } : {}),
      ...options.headers
    };

    const send = () => fetch(fullUrl, {
      ...options,
      headers,
      credentials: 'include',
      // A caller's own signal wins; otherwise a request that never answers
      // fails after a while instead of leaving a spinner up for good.
      signal: options.signal ?? timeoutSignal(options.timeoutMs ?? REQUEST_TIMEOUT_MS),
      keepalive: options.keepalive ?? isGet
    });

    let res;
    try {
      res = await send();
    } catch (err) {
      if (options.signal?.aborted) throw err; // the caller cancelled
      // A dropped connection on a read is safe to try once more; a write is
      // left to the user, whose retry carries the same Idempotency-Key.
      if (isGet && !isTimeout(err)) {
        try {
          res = await send();
        } catch (retryErr) {
          throw networkError(retryErr);
        }
      } else {
        throw networkError(err);
      }
    }

    let payload = await res.json().catch(() => ({}));
    // The first attempt is still being saved: wait for its result
    for (const ms of IN_PROGRESS_WAITS_MS) {
      if (!writeSignature || payload?.error?.code !== 'IDEMPOTENCY_IN_PROGRESS') break;
      await wait(ms);
      try {
        res = await send();
      } catch (err) {
        throw networkError(err);
      }
      payload = await res.json().catch(() => ({}));
    }
    // A 5xx can come from a gateway that gave up while the server was still saving
    if (writeSignature && res.status < 500 && payload?.error?.code !== 'IDEMPOTENCY_IN_PROGRESS') {
      unansweredKeys.delete(writeSignature);
    }
    if (!res.ok) {
      if (res.status === 401 && onUnauthorized && !AUTH_PATHS.some((p) => url.startsWith(p))) {
        authEpoch += 1;
        clearApiCache();
        onUnauthorized();
      }
      const errorMsg = (payload.error && payload.error.message) || payload.error || `Request failed with status ${res.status}`;
      const err = new Error(errorMsg);
      err.code = payload.error?.code || 'REQUEST_FAILED';
      err.details = payload.error?.details || null;
      err.status = res.status;
      throw err;
    }

    // Unwrap the response envelope { status: 'success', data, metadata, timestamp }
    const data = (payload && payload.status === 'success' && payload.data !== undefined)
      ? payload.data
      : payload;

    // Cache successful GET responses
    if (isGet && !options.bypassCache && writesAtStart === writesFinished) {
      responseCache.set(cacheKey, { timestamp: Date.now(), data });
    }

    return data;
  };

  const reqPromise = executeRequest().finally(() => {
    if (!isGet) {
      forgetReadsBeforeWrite();
    } else if (pendingRequests.get(cacheKey) === reqPromise) {
      pendingRequests.delete(cacheKey);
    }
  });

  if (isGet) {
    pendingRequests.set(cacheKey, reqPromise);
  }

  return reqPromise;
}

const goalsPath = (year, month) => (year == null ? `${V1}/goals` : `${V1}/periods/${year}/${month}/goals`);

export const api = {
  clearCache: clearApiCache,
  // Auth
  // The server sets the httpOnly auth cookie; the token in the response body
  // is for API clients like the mobile app and is deliberately not stored here.
  // register answers { codeSent: true } when the server confirms emails; confirmRegister then signs in.
  register: async (email, password) => {
    const data = await request('/api/auth/register', { method: 'POST', body: JSON.stringify({ email, password, emailCode: true }) });
    authEpoch += 1;
    clearApiCache();
    return data;
  },
  confirmRegister: async (body) => {
    const data = await request('/api/auth/register/confirm', { method: 'POST', body: JSON.stringify(body) });
    authEpoch += 1;
    clearApiCache();
    return data;
  },
  forgotPassword: (email) => request('/api/auth/password/forgot', { method: 'POST', body: JSON.stringify({ email }) }),
  resetPassword: async (body) => {
    const data = await request('/api/auth/password/reset', { method: 'POST', body: JSON.stringify(body) });
    authEpoch += 1;
    clearApiCache();
    return data;
  },
  // Signs out every other device; the server gives this one a new cookie
  // `code` instead of the current password, for an account that has none
  changePassword: (currentPassword, newPassword, code) =>
    request('/api/auth/password/change', { method: 'POST', body: JSON.stringify({ currentPassword, newPassword, code }) }),
  requestEmailChange: (newEmail, password) =>
    request('/api/auth/email/change', { method: 'POST', body: JSON.stringify({ newEmail, password }) }),
  confirmEmailChange: (code) => request('/api/auth/email/confirm', { method: 'POST', body: JSON.stringify({ code }) }),
  // Continue with Google (ADR 0107). The next two answer { url } of Google's page.
  startGoogle: () => request('/api/auth/google/start', { method: 'POST', body: '{}' }),
  connectGoogle: () => request('/api/auth/google/connect', { method: 'POST', body: '{}' }),
  // Both can sign in. finishGoogle may instead answer { needsPassword, email, ticket } for linkGoogle.
  finishGoogle: async (body) => {
    const data = await request('/api/auth/google/finish', { method: 'POST', body: JSON.stringify(body) });
    authEpoch += 1;
    clearApiCache();
    return data;
  },
  linkGoogle: async (ticket, password) => {
    const data = await request('/api/auth/google/link', { method: 'POST', body: JSON.stringify({ ticket, password }) });
    authEpoch += 1;
    clearApiCache();
    return data;
  },
  disconnectGoogle: () => request('/api/auth/google', { method: 'DELETE' }),
  login: async (email, password) => {
    const data = await request('/api/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) });
    authEpoch += 1;
    clearApiCache();
    return data;
  },
  logout: async () => {
    try {
      return await request('/api/auth/logout', { method: 'POST' });
    } finally {
      authEpoch += 1;
      clearApiCache();
    }
  },
  // Cancels every login of this user, this one too. When it fails nothing is signed out.
  logoutEverywhere: async () => {
    const data = await request('/api/auth/logout-everywhere', { method: 'POST' });
    authEpoch += 1;
    clearApiCache();
    return data;
  },
  getMe: () => {
    const legacyToken = takeLegacyToken();
    return legacyToken
      ? request('/api/auth/me', { bypassCache: true, headers: { Authorization: `Bearer ${legacyToken}` } })
      : request('/api/auth/me');
  },

  // Settings
  getSettings: () => request('/api/settings'),
  updateSettings: (updates) => request('/api/settings', { method: 'PUT', body: JSON.stringify(updates) }),

  // Budget periods (months)
  getMonths: () => request(`${V1}/periods`),
  getMonthDetail: (year, month) => request(`${V1}/periods/${year}/${month}`),
  getMonthSummary: (year, month) => request(`${V1}/periods/${year}/${month}/summary`, { bypassCache: true }),
  updateMonth: (year, month, updates) => request(`${V1}/periods/${year}/${month}`, { method: 'PATCH', body: JSON.stringify(updates) }),
  // advance: false keeps a cycle open when the salary logged is its own
  creditSalary: (year, month, salary) => request(`${V1}/periods/${year}/${month}/credit-salary`, { method: 'POST', body: JSON.stringify({ ...salary, advance: false }) }),
  getSalaryWindow: () => request(`${V1}/periods/salary-window`),
  rolloverMonth: (year, month, carryBalance = true, rolloverUnpaidOneTimeItems = false) => request(`${V1}/periods/${year}/${month}/rollover`, { method: 'POST', body: JSON.stringify({ carryBalance, rolloverUnpaidOneTimeItems }) }),

  // Items (planned transactions)
  createItem: (year, month, item) => request(`${V1}/periods/${year}/${month}/transactions`, { method: 'POST', body: JSON.stringify({ ...item, origin: 'planned', status: 'planned' }) }),
  updateItem: (id, updates) => request(`${V1}/transactions/${id}`, { method: 'PATCH', body: JSON.stringify(updates) }),
  deleteItem: (id) => request(`${V1}/transactions/${id}`, { method: 'DELETE' }),

  // What the user's category model learns from (utils/categoryLearner.js)
  getCategoryEntries: () => request(`${V1}/categories/entries`),

  // Transactions (Unified Financial Entity & Lifecycle)
  getGlobalTransactions: (query = {}) => {
    const params = new URLSearchParams();
    if (query.status) params.set('status', query.status);
    if (query.origin) params.set('origin', query.origin);
    if (query.accountId) params.set('accountId', query.accountId);
    if (query.startDate) params.set('startDate', query.startDate);
    if (query.endDate) params.set('endDate', query.endDate);
    if (query.limit) params.set('limit', query.limit);
    if (query.today) params.set('today', query.today);
    const qs = params.toString() ? `?${params.toString()}` : '';
    return request(`${V1}/transactions${qs}`);
  },
  createTransaction: (year, month, tx) => request(`${V1}/periods/${year}/${month}/transactions`, { method: 'POST', body: JSON.stringify(tx) }),
  createGlobalTransaction: (tx) => request(`${V1}/transactions`, { method: 'POST', body: JSON.stringify(tx) }),
  updateTransaction: (id, updates) => request(`${V1}/transactions/${id}`, { method: 'PATCH', body: JSON.stringify(updates) }),
  payTransaction: (id, payload = {}) => request(`${V1}/transactions/${id}/pay`, { method: 'POST', body: JSON.stringify(payload) }),
  undoPayment: (id, payload = {}) => request(`${V1}/transactions/${id}/pay/undo`, { method: 'POST', body: JSON.stringify(payload) }),
  cancelTransaction: (id, payload = {}) => request(`${V1}/transactions/${id}/cancel`, { method: 'POST', body: JSON.stringify(payload) }),
  undoCancel: (id) => request(`${V1}/transactions/${id}/cancel/undo`, { method: 'POST', body: JSON.stringify({}) }),
  deleteTransaction: (id) => request(`${V1}/transactions/${id}`, { method: 'DELETE' }),
  getMonthEndReview: (year, month, accountId) => request(`${V1}/periods/${year}/${month}/month-end-review${accountId && accountId !== 'all' ? `?accountId=${encodeURIComponent(accountId)}` : ''}`),
  getIrregularReports: (query = {}) => {
    const qs = query.asOfDate ? `?asOfDate=${encodeURIComponent(query.asOfDate)}` : '';
    return request(`${V1}/reports/irregular${qs}`);
  },
  /** The entries behind one month of the breakdown, or a whole year when month is null. */
  getBreakdownEntries: (year, month, accountId) => request(`${V1}/reports/breakdown/${year}${month ? `/${month}` : ''}/entries${accountId && accountId !== 'all' ? `?accountId=${encodeURIComponent(accountId)}` : ''}`),
  getBreakdown: (accountId) => request(`${V1}/reports/breakdown${accountId && accountId !== 'all' ? `?accountId=${encodeURIComponent(accountId)}` : ''}`),
  // Salary templates have no v1 counterpart yet (docs/api-v1-migration.md)
  saveSalaryTemplate: (data) => request('/api/salary-templates', { method: 'POST', body: JSON.stringify(data) }),
  recommendPurchaseDate: (year, month, amount, currentDay = new Date().getDate()) => request(`${V1}/periods/${year}/${month}/recommend-purchase-date`, { method: 'POST', body: JSON.stringify({ amount, currentDay }) }),

  // Goals (Purchase Goals & Safe Date Recommendation)
  // Without a year and month: the goals of a user who has no months (variable income)
  getGoals: (year, month) => request(goalsPath(year, month)),
  createGoal: (year, month, goal) => request(goalsPath(year, month), { method: 'POST', body: JSON.stringify(goal) }),
  scheduleGoal: (id, payload = {}) => request(`${V1}/goals/${id}/schedule`, { method: 'POST', body: JSON.stringify(payload) }),
  updateGoal: (id, updates) => request(`${V1}/goals/${id}`, { method: 'PATCH', body: JSON.stringify(updates) }),
  deferGoal: (id) => request(`${V1}/goals/${id}/defer`, { method: 'POST' }),
  reactivateGoal: (id) => request(`${V1}/goals/${id}/reactivate`, { method: 'POST' }),
  deleteGoal: (id) => request(`${V1}/goals/${id}`, { method: 'DELETE' }),

  // Accounts: bank, wallet and cash share /api/v1/accounts; `type` narrows a list
  getMigrationStatus: () => request(`${V1}/accounts/migration-status`),
  migrateLegacyData: (data) => request(`${V1}/accounts/migrate`, { method: 'POST', body: JSON.stringify(data) }),
  getBankAccounts: (includeArchived = false) => request(accountsUrl('bank', includeArchived)),
  getAllAccounts: (includeArchived = false) => request(accountsUrl(null, includeArchived)),
  createAccount: (data) => request(`${V1}/accounts`, { method: 'POST', body: JSON.stringify(data) }),
  createBankAccount: (data) => request(`${V1}/accounts`, { method: 'POST', body: JSON.stringify(data) }),
  updateBankAccount: (id, updates) => request(`${V1}/accounts/${id}`, { method: 'PATCH', body: JSON.stringify(updates) }),
  deleteBankAccount: (id) => request(`${V1}/accounts/${id}`, { method: 'DELETE' }),

  // Wallets
  getWallets: (includeArchived = false) => request(accountsUrl('wallet', includeArchived)),
  createWallet: (data) => request(`${V1}/accounts`, { method: 'POST', body: JSON.stringify({ ...data, type: 'wallet' }) }),
  updateWallet: (id, updates) => request(`${V1}/accounts/${id}`, { method: 'PATCH', body: JSON.stringify(updates) }),
  deleteWallet: (id) => request(`${V1}/accounts/${id}`, { method: 'DELETE' }),

  // Transfers
  createTransfer: (data) => request(`${V1}/transfers`, { method: 'POST', body: JSON.stringify(data) }),
  updateTransfer: (id, data) => request(`${V1}/transfers/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  deleteTransfer: (id) => request(`${V1}/transfers/${id}`, { method: 'DELETE' }),

  // "Use current location" on the entry sheet: a short place name for these coordinates
  reversePlace: (lat, lng) => request(`${V1}/places/reverse?lat=${encodeURIComponent(lat)}&lng=${encodeURIComponent(lng)}`, { cacheTtlMs: 10 * 60 * 1000 }),

  // Payments read from bank SMS and emails, waiting for an answer (ADR 0078, 0105)
  getDetections: () => request(`${V1}/detections?status=pending`, { bypassCache: true }),
  confirmDetection: (id, data) => request(`${V1}/detections/${id}/confirm`, { method: 'POST', body: JSON.stringify(data) }),
  ignoreDetection: (id) => request(`${V1}/detections/${id}/ignore`, { method: 'POST', body: '{}' }),
  getGmail: () => request(`${V1}/gmail`, { bypassCache: true }),
  connectGmail: () => request(`${V1}/gmail/connect`, { method: 'POST', body: JSON.stringify({ from: 'web' }) }),
  syncGmail: () => request(`${V1}/gmail/sync`, { method: 'POST', body: '{}', timeoutMs: 45000 }),
  disconnectGmail: () => request(`${V1}/gmail`, { method: 'DELETE' }),

  // Held & Lent money (ADR 0069): one record per person; entries never count as income or expense
  getPersonFunds: (query = {}) => {
    const params = new URLSearchParams();
    if (query.status) params.set('status', query.status);
    if (query.direction) params.set('direction', query.direction);
    if (query.year) params.set('year', String(query.year));
    if (query.month) params.set('month', String(query.month));
    const qs = params.toString() ? `?${params.toString()}` : '';
    return request(`${V1}/person-funds${qs}`);
  },
  getPersonFund: (id) => request(`${V1}/person-funds/${id}`),
  createPersonFund: (data) => request(`${V1}/person-funds`, { method: 'POST', body: JSON.stringify(data) }),
  updatePersonFund: (id, data) => request(`${V1}/person-funds/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  deletePersonFund: (id, { withEntries = false } = {}) => request(`${V1}/person-funds/${id}${withEntries ? '?withEntries=true' : ''}`, { method: 'DELETE' }),
  addPersonFundEntry: (id, data) => request(`${V1}/person-funds/${id}/entries`, { method: 'POST', body: JSON.stringify(data) }),
  reclassifyTransaction: (id, data) => request(`${V1}/transactions/${id}/reclassify`, { method: 'POST', body: JSON.stringify(data) }),

  // Profiles and following (ADR 0094). Each call answers the whole page: { profile, following, followers }
  getProfile: () => request(`${V1}/profile`, { bypassCache: true }),
  saveProfile: (data) => request(`${V1}/profile`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteProfile: () => request(`${V1}/profile`, { method: 'DELETE' }),
  follow: (handle) => request(`${V1}/follows`, { method: 'POST', body: JSON.stringify({ handle }) }),
  acceptFollow: (id) => request(`${V1}/follows/${id}/accept`, { method: 'POST' }),
  endFollow: (id) => request(`${V1}/follows/${id}`, { method: 'DELETE' }),
  setFollowRecords: (id, personFundIds) => request(`${V1}/follows/${id}/records`, { method: 'PUT', body: JSON.stringify({ personFundIds }) }),

  // The balance sheet and money plan (ADR 0098). Each call answers the whole page.
  getWealth: () => request(`${V1}/wealth`, { bypassCache: true }),
  // One past month: what it began and ended with, and its needs, wants and savings
  getWealthMonth: (year, month) => request(`${V1}/wealth/${year}/${month}`),
  addHolding: (data) => request(`${V1}/wealth/holdings`, { method: 'POST', body: JSON.stringify(data) }),
  updateHolding: (id, data) => request(`${V1}/wealth/holdings/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  // Money put into, taken out of or paid by a holding (ADR 0101); `entryId` is any entry of the move
  addHoldingMove: (data) => request(`${V1}/wealth/moves`, { method: 'POST', body: JSON.stringify(data) }),
  updateHoldingMove: (entryId, data) => request(`${V1}/wealth/moves/${entryId}`, { method: 'PATCH', body: JSON.stringify(data) }),
  deleteHolding: (id) => request(`${V1}/wealth/holdings/${id}`, { method: 'DELETE' }),

  // Credit cards (ADR 0070): created and edited as accounts with type 'credit_card'
  getCards: ({ year, month } = {}) => {
    const qs = year && month ? `?year=${encodeURIComponent(year)}&month=${encodeURIComponent(month)}` : '';
    return request(`${V1}/cards${qs}`, { bypassCache: true });
  },
  getCard: (id) => request(`${V1}/cards/${id}`, { bypassCache: true }),
  createCard: (data) => request(`${V1}/accounts`, { method: 'POST', body: JSON.stringify({ ...data, type: 'credit_card' }) }),
  updateCard: (id, data) => request(`${V1}/accounts/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  archiveCard: (id) => request(`${V1}/accounts/${id}`, { method: 'DELETE' }),
  confirmCardStatement: (statementId, data) => request(`${V1}/cards/statements/${statementId}/confirm`, { method: 'POST', body: JSON.stringify(data) }),
  payCardStatement: (statementId, data) => request(`${V1}/cards/statements/${statementId}/pay`, { method: 'POST', body: JSON.stringify(data) }),

  // AI Assistant (Gated by settings toggle)
  parseText: (text) => request('/api/ai/parse-text', { method: 'POST', body: JSON.stringify({ text }), timeoutMs: 60000 }),
  explainTimeline: (timelineSummary, safetyFloor) => request('/api/ai/explain-timeline', { method: 'POST', body: JSON.stringify({ timelineSummary, safetyFloor }), timeoutMs: 60000 })
};
