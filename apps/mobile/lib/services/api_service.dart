import 'dart:async';
import 'dart:convert';
import 'dart:io' show SocketException;
import 'dart:math';
import 'package:flutter/foundation.dart' show visibleForTesting;
import 'package:http/http.dart' as http;
import '../models/breakdown.dart';
import '../models/social.dart';
import '../models/wealth.dart';
import 'storage_service.dart';

/// What went wrong with a request, so callers can react without parsing text.
enum ApiErrorKind {
  /// No connection, DNS failure, refused connection.
  offline,

  /// No answer within [ApiService.requestTimeout].
  timeout,

  /// 401: not signed in, or the token expired.
  unauthorized,

  /// 404: the resource does not exist (e.g. a month that was never created).
  notFound,

  /// 409: conflict, including a duplicate write still in progress.
  conflict,

  /// Other 4xx: the request was rejected (validation and similar).
  rejected,

  /// 5xx.
  server,

  /// The server answered 2xx with a body the app could not read.
  badResponse,
}

class ApiException implements Exception {
  final String message;
  final int statusCode;
  final ApiErrorKind kind;

  /// Server error code from the envelope, e.g. `VALIDATION_ERROR`.
  final String? code;

  /// What the server added to the error, e.g. the entry a question is about.
  final Object? details;

  ApiException(this.message, [this.statusCode = 0, ApiErrorKind? kind, this.code, this.details])
      : kind = kind ?? _kindForStatus(statusCode);

  static ApiErrorKind _kindForStatus(int status) {
    if (status == 401) return ApiErrorKind.unauthorized;
    if (status == 404) return ApiErrorKind.notFound;
    if (status == 409) return ApiErrorKind.conflict;
    if (status >= 500) return ApiErrorKind.server;
    if (status >= 400) return ApiErrorKind.rejected;
    return ApiErrorKind.badResponse;
  }

  /// The request may not have reached the server, or the server failed in a
  /// way that is not about this request.
  bool get isTransient =>
      kind == ApiErrorKind.offline || kind == ApiErrorKind.timeout || kind == ApiErrorKind.server;

  /// The server is still working on an earlier send of this same write.
  bool get isInProgress => statusCode == 409 && code == 'IDEMPOTENCY_IN_PROGRESS';

  @override
  String toString() => message;
}

/// Resources that have an /api/v1 route use it. Auth, settings and AI have no
/// v1 counterpart yet (docs/api-v1-migration.md).
const String _v1 = '/api/v1';

final Random _random = Random.secure();

/// RFC 4122 version 4 UUID.
String newIdempotencyKey() {
  final b = List<int>.generate(16, (_) => _random.nextInt(256));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  final h = b.map((x) => x.toRadixString(16).padLeft(2, '0')).join();
  return '${h.substring(0, 8)}-${h.substring(8, 12)}-${h.substring(12, 16)}-'
      '${h.substring(16, 20)}-${h.substring(20)}';
}

class ApiService {
  static final ApiService _instance = ApiService._internal();
  factory ApiService() => _instance;
  ApiService._internal();

  /// Shown to people, so without the server's address or the socket's own words.
  static const _offline = 'Can’t reach the server. Check your connection and try again.';

  String _baseUrl = StorageService.defaultBaseUrl;
  http.Client _client = http.Client();

  /// How long one attempt may take before it fails with [ApiErrorKind.timeout].
  Duration requestTimeout = const Duration(seconds: 15);

  /// The AI answers can take much longer than anything else.
  Duration aiTimeout = const Duration(seconds: 60);

  /// Pause before the single retry of a transient failure.
  Duration retryDelay = const Duration(milliseconds: 600);

  /// Pauses between questions while the server is still working on the first
  /// attempt (409 `IDEMPOTENCY_IN_PROGRESS`).
  List<Duration> inProgressDelays = const [
    Duration(seconds: 1),
    Duration(seconds: 2),
    Duration(seconds: 4),
    Duration(seconds: 8),
  ];

  /// How long an unanswered write keeps its key.
  Duration unansweredKeyLife = const Duration(minutes: 10);

  /// Writes that may or may not have reached the server, by what they ask.
  /// Pressing Save again sends the same key, so the server can't run them twice.
  final Map<String, ({String key, DateTime until})> _unanswered = {};

  Future<void> init() async {
    _baseUrl = await StorageService.getBaseUrl();
  }

  void updateBaseUrl(String url) {
    _baseUrl = url.trim().replaceAll(RegExp(r'/+$'), '');
  }

  String get baseUrl => _baseUrl;

  /// Swaps the HTTP client, e.g. for a `MockClient` in tests.
  @visibleForTesting
  set client(http.Client client) => _client = client;

  Future<Map<String, String>> _headers() async {
    final token = await StorageService.getToken();
    final headers = {
      'Content-Type': 'application/json',
      'Accept': 'application/json',
      // The server works out "today" in the user's timezone (minutes east of UTC)
      'X-Timezone-Offset': '${DateTime.now().timeZoneOffset.inMinutes}',
    };
    if (token != null && token.isNotEmpty) {
      headers['Authorization'] = 'Bearer $token';
    }
    return headers;
  }

  static const Set<String> _writeMethods = {'POST', 'PUT', 'PATCH', 'DELETE'};

  /// Sends a request and returns the unwrapped envelope `data`.
  ///
  /// Writes to /api/v1 carry an `Idempotency-Key` that stays the same across
  /// the retry, so the server runs the write at most once
  /// (apps/server/src/middleware/idempotency.js). One retry is made for:
  /// - offline or timeout (any request with a key, and every GET);
  /// - 5xx on a GET or on a keyed write.
  /// 409 `IDEMPOTENCY_IN_PROGRESS` (the first attempt is still running) is asked
  /// again after each of [inProgressDelays]. A write that still has no answer
  /// keeps its key for the user's next try (see [_unanswered]).
  /// A write without a key (auth, settings, AI) is resent only after a dropped
  /// connection, never after a timeout or a 5xx.
  Future<dynamic> _request(
    String method,
    String path, {
    Map<String, dynamic>? body,
    String? idempotencyKey,
    Duration? timeout,
  }) async {
    final verb = method.toUpperCase();
    if (verb != 'GET' && !_writeMethods.contains(verb)) {
      throw ApiException('Unsupported HTTP method $method', 0, ApiErrorKind.rejected);
    }
    final isWrite = _writeMethods.contains(verb);
    if (idempotencyKey != null || !isWrite || !path.startsWith(_v1)) {
      return _sendWithRetry(verb, path, body, idempotencyKey, timeout ?? requestTimeout);
    }

    final now = DateTime.now();
    _unanswered.removeWhere((_, u) => u.until.isBefore(now));
    final signature = '$verb $path ${body == null ? '' : jsonEncode(body)}';
    // Taken out while it runs: a second identical write sent meanwhile is its own.
    final key = _unanswered.remove(signature)?.key ?? newIdempotencyKey();
    try {
      return await _sendWithRetry(verb, path, body, key, timeout ?? requestTimeout);
    } on ApiException catch (e) {
      if (e.isTransient || e.isInProgress || e.kind == ApiErrorKind.badResponse) {
        _unanswered[signature] = (key: key, until: DateTime.now().add(unansweredKeyLife));
      }
      rethrow;
    }
  }

  Future<dynamic> _sendWithRetry(
      String verb, String path, Map<String, dynamic>? body, String? key, Duration timeout) async {
    final safeToResend = verb == 'GET' || key != null;
    var retried = false;
    var polls = 0;
    while (true) {
      try {
        return await _send(verb, path, body, key, timeout);
      } on ApiException catch (e) {
        if (e.isInProgress) {
          if (polls == inProgressDelays.length) rethrow;
          await Future<void>.delayed(inProgressDelays[polls++]);
          continue;
        }
        final retry = (safeToResend && e.isTransient) ||
            // Unkeyed writes are auth, settings and AI calls, which are harmless to
            // repeat after a dropped connection; a timeout is still not resent.
            (!safeToResend && e.kind == ApiErrorKind.offline);
        if (!retry || retried) rethrow;
        retried = true;
        await Future<void>.delayed(retryDelay);
      }
    }
  }

  Future<dynamic> _send(
      String verb, String path, Map<String, dynamic>? body, String? idempotencyKey, Duration timeout) async {
    final uri = Uri.parse('$_baseUrl$path');
    final headers = await _headers();
    if (idempotencyKey != null) headers['Idempotency-Key'] = idempotencyKey;
    final encoded = body != null ? jsonEncode(body) : null;

    http.Response response;
    try {
      final Future<http.Response> pending = switch (verb) {
        'GET' => _client.get(uri, headers: headers),
        'POST' => _client.post(uri, headers: headers, body: encoded),
        'PUT' => _client.put(uri, headers: headers, body: encoded),
        'PATCH' => _client.patch(uri, headers: headers, body: encoded),
        _ => _client.delete(uri, headers: headers),
      };
      response = await pending.timeout(timeout);
    } on TimeoutException {
      throw ApiException(
        'The server did not answer in time. Check your connection and try again.',
        0,
        ApiErrorKind.timeout,
      );
    } on SocketException {
      throw ApiException(_offline, 0, ApiErrorKind.offline);
    } on http.ClientException {
      throw ApiException(_offline, 0, ApiErrorKind.offline);
    }

    dynamic responseData;
    var parsed = true;
    if (response.body.isNotEmpty) {
      try {
        responseData = jsonDecode(response.body);
      } catch (_) {
        parsed = false;
      }
    }

    if (response.statusCode >= 200 && response.statusCode < 300) {
      if (!parsed) {
        throw ApiException(
          'The server sent a response the app could not read (${response.statusCode}).',
          response.statusCode,
          ApiErrorKind.badResponse,
        );
      }
      // Unwrap the response envelope { status: 'success', data, metadata, timestamp }
      if (responseData is Map && responseData['status'] == 'success' && responseData.containsKey('data')) {
        return responseData['data'];
      }
      return responseData;
    }

    String errorMsg = 'Request failed (${response.statusCode})';
    String? code;
    Object? details;
    if (responseData is Map && responseData['error'] != null) {
      final err = responseData['error'];
      if (err is Map) {
        if (err['message'] != null) errorMsg = err['message'].toString();
        if (err['code'] != null) code = err['code'].toString();
        details = err['details'];
      } else {
        errorMsg = err.toString();
      }
    }
    throw ApiException(errorMsg, response.statusCode, null, code, details);
  }

  String _accountsPath(String? type, bool includeArchived) {
    final params = <String, String>{
      if (type != null) 'type': type,
      if (includeArchived) 'includeArchived': 'true',
    };
    final qs = Uri(queryParameters: params.isEmpty ? null : params).query;
    return '$_v1/accounts${qs.isEmpty ? '' : '?$qs'}';
  }

  // Auth Endpoints
  /// A POST to an account route; a new login in the answer replaces the saved one.
  Future<Map<String, dynamic>> _authPost(String path, Map<String, dynamic> body) async {
    final data = await _request('POST', '/api/auth/$path', body: body);
    if (data is Map && data['token'] != null) {
      await StorageService.setToken(data['token'].toString());
    }
    return Map<String, dynamic>.from(data);
  }

  static String _email(String email) => email.trim().toLowerCase();

  /// Answers `codeSent` when the server confirms emails ([confirmRegister]
  /// then signs in), or the new user when it doesn't.
  Future<Map<String, dynamic>> register(String email, String password) =>
      _authPost('register', {'email': _email(email), 'password': password, 'emailCode': true});

  Future<Map<String, dynamic>> confirmRegister(String email, String password, String code) =>
      _authPost('register/confirm', {'email': _email(email), 'password': password, 'code': code});

  Future<Map<String, dynamic>> login(String email, String password) =>
      _authPost('login', {'email': _email(email), 'password': password});

  Future<Map<String, dynamic>> forgotPassword(String email) => _authPost('password/forgot', {'email': _email(email)});

  Future<Map<String, dynamic>> resetPassword(String email, String password, String code) =>
      _authPost('password/reset', {'email': _email(email), 'password': password, 'code': code});

  /// Signs out every other device and stops their SMS capture; this one gets a
  /// new login and keeps its own capture, [captureTokenId].
  /// [code]: emailed by [forgotPassword], instead of [current] for an account that has no password.
  Future<Map<String, dynamic>> changePassword(String current, String next, {String? code, String? captureTokenId}) =>
      _authPost('password/change',
          {'currentPassword': current, 'newPassword': next, 'code': ?code, 'captureTokenId': ?captureTokenId});

  Future<Map<String, dynamic>> requestEmailChange(String newEmail, String password) =>
      _authPost('email/change', {'newEmail': _email(newEmail), 'password': password});

  Future<Map<String, dynamic>> confirmEmailChange(String code) => _authPost('email/confirm', {'code': code});

  // Continue with Google (ADR 0107)

  Future<bool> googleAvailable() async {
    final data = await _request('GET', '/api/auth/google');
    return data is Map && data['available'] == true;
  }

  /// Google's page. [connect]: for the account that is signed in, not to sign in.
  Future<String> startGoogle({required bool connect, required String challenge}) async =>
      '${(await _authPost(connect ? 'google/connect' : 'google/start', {'from': 'app', 'challenge': challenge}))['url']}';

  /// A login, the `connected` user, or `needsPassword` with the `email` and the `ticket` for [linkGoogle].
  Future<Map<String, dynamic>> finishGoogle({required String code, required String state, required String verifier}) =>
      _authPost('google/finish', {'code': code, 'state': state, 'verifier': verifier});

  Future<Map<String, dynamic>> linkGoogle(String ticket, String password) =>
      _authPost('google/link', {'ticket': ticket, 'password': password});

  Future<Map<String, dynamic>> disconnectGoogle() async =>
      Map<String, dynamic>.from(await _request('DELETE', '/api/auth/google'));

  Future<void> logout() async {
    try {
      await _request('POST', '/api/auth/logout');
    } finally {
      await StorageService.clearAll();
    }
  }

  /// Cancels every login of this user on the server, this phone's too.
  /// The caller still clears this phone ([logout]).
  Future<void> logoutEverywhere() async {
    await _request('POST', '/api/auth/logout-everywhere');
  }

  Future<Map<String, dynamic>?> getMe() async {
    final data = await _request('GET', '/api/auth/me');
    if (data is Map<String, dynamic>) return data;
    return null;
  }

  // Settings
  Future<Map<String, dynamic>> getSettings() async {
    final data = await _request('GET', '/api/settings');
    return Map<String, dynamic>.from(data);
  }

  /// First-run setup's salary: amount, expectedCreditDay, receivingAccountId,
  /// periodType, effectiveDate, markCredited (as web's api.saveSalaryTemplate).
  Future<Map<String, dynamic>> saveSalaryTemplate(Map<String, dynamic> body) async {
    final data = await _request('POST', '/api/salary-templates', body: body);
    return data is Map ? Map<String, dynamic>.from(data) : <String, dynamic>{};
  }

  Future<Map<String, dynamic>> updateSettings(Map<String, dynamic> updates) async {
    final data = await _request('PUT', '/api/settings', body: updates);
    return Map<String, dynamic>.from(data);
  }

  /// A short place name for GPS coordinates (server asks OpenStreetMap), or null.
  Future<String?> reversePlace(double lat, double lng) async {
    final data = await _request('GET', '$_v1/places/reverse?lat=$lat&lng=$lng');
    final name = data is Map ? data['name'] : null;
    return name is String && name.trim().isNotEmpty ? name.trim() : null;
  }

  /// The user's own labelled spends, which their category model learns from.
  /// { entries, incomes }: the labelled spends, and incomes with their source, oldest first.
  Future<Map<String, dynamic>> getCategoryEntries() async {
    final data = await _request('GET', '$_v1/categories/entries');
    return data is Map ? Map<String, dynamic>.from(data) : const {};
  }

  // Budget periods (months)
  Future<List<dynamic>> getMonths() async {
    final data = await _request('GET', '$_v1/periods');
    return data is List ? data : [];
  }

  Future<Map<String, dynamic>> createMonth(Map<String, dynamic> body) async {
    final data = await _request('POST', '$_v1/periods', body: body);
    return Map<String, dynamic>.from(data);
  }

  Future<Map<String, dynamic>> getMonthDetail(int year, int month) async {
    final data = await _request('GET', '$_v1/periods/$year/$month');
    return Map<String, dynamic>.from(data);
  }

  Future<Map<String, dynamic>> updateMonth(int year, int month, Map<String, dynamic> updates) async {
    final data = await _request('PATCH', '$_v1/periods/$year/$month', body: updates);
    return Map<String, dynamic>.from(data);
  }

  /// The next salary's window, or null before any salary has been credited.
  Future<Map<String, dynamic>?> getSalaryWindow() async {
    final data = await _request('GET', '$_v1/periods/salary-window');
    return data is Map ? Map<String, dynamic>.from(data) : null;
  }

  Future<Map<String, dynamic>> creditSalary(int year, int month, [Map<String, dynamic> data = const {}]) async {
    final res = await _request('POST', '$_v1/periods/$year/$month/credit-salary', body: data);
    return Map<String, dynamic>.from(res);
  }

  Future<Map<String, dynamic>> rolloverMonth(int year, int month, {bool carryBalance = true, bool rolloverUnpaid = false}) async {
    final res = await _request('POST', '$_v1/periods/$year/$month/rollover', body: {
      'carryBalance': carryBalance,
      'rolloverUnpaidOneTimeItems': rolloverUnpaid,
    });
    return Map<String, dynamic>.from(res);
  }

  Future<void> deleteMonth(int year, int month, {bool force = false}) async {
    await _request('DELETE', '$_v1/periods/$year/$month${force ? '?force=true' : ''}');
  }

  Future<Map<String, dynamic>> recommendPurchaseDate(int year, int month, num purchaseAmount) async {
    final data = await _request('POST', '$_v1/periods/$year/$month/recommend-purchase-date', body: {
      'amount': purchaseAmount,
      'purchaseAmount': purchaseAmount,
    });
    return data is Map ? Map<String, dynamic>.from(data) : <String, dynamic>{};
  }

  // Legacy Item Aliases (Delegating to unified Transactions)
  Future<Map<String, dynamic>> createItem(int year, int month, Map<String, dynamic> item) async {
    final payload = {
      ...item,
      'status': item['isPaid'] == true ? 'successful' : 'planned',
      'origin': 'planned',
      'plannedAmount': item['plannedAmount'] ?? item['amount'],
      'plannedDate': item['plannedDate'] ?? item['date'],
    };
    final data = await _request('POST', '$_v1/periods/$year/$month/transactions', body: payload);
    return Map<String, dynamic>.from(data);
  }

  Future<Map<String, dynamic>> updateItem(String id, Map<String, dynamic> updates) => updateTransaction(id, updates);

  Future<void> deleteItem(String id) => deleteTransaction(id);

  // Unified Transactions
  Future<List<dynamic>> getTransactions(int year, int month) async {
    final data = await _request('GET', '$_v1/periods/$year/$month/transactions');
    return data is List ? data : [];
  }

  Future<Map<String, dynamic>> createTransaction(int year, int month, Map<String, dynamic> tx) async {
    final data = await _request('POST', createTransactionPath(year, month), body: tx);
    return Map<String, dynamic>.from(data);
  }

  Future<Map<String, dynamic>> createGlobalTransaction(Map<String, dynamic> tx) async {
    final data = await _request('POST', allTransactionsPath, body: tx);
    return Map<String, dynamic>.from(data);
  }

  /// Entries of every period, newest first: what a user without months has.
  Future<List<dynamic>> getAllTransactions() async {
    final data = await _request('GET', allTransactionsPath);
    return data is List ? data : [];
  }

  static const String allTransactionsPath = '$_v1/transactions';
  static String createTransactionPath(int year, int month) => '$_v1/periods/$year/$month/transactions';
  static String payTransactionPath(String id) => '$_v1/transactions/$id/pay';

  /// Body of POST [payTransactionPath].
  static Map<String, dynamic> payBody({String? accountId, num? amount, String? date, Map<String, dynamic>? remainder}) => {
        'accountId': ?accountId,
        'amount': ?amount,
        'date': ?date,
        'remainder': ?remainder,
      };

  /// Sends a write captured in the outbox (ADR 0071) with the key it was
  /// captured with, so a replay of a write that already reached the server
  /// is answered from the server's idempotency store, not run again.
  Future<dynamic> sendCapturedWrite(String path, Map<String, dynamic> body, String idempotencyKey) =>
      _request('POST', path, body: body, idempotencyKey: idempotencyKey);

  Future<Map<String, dynamic>> updateTransaction(String id, Map<String, dynamic> updates) async {
    final data = await _request('PATCH', '$_v1/transactions/$id', body: updates);
    return Map<String, dynamic>.from(data);
  }

  Future<Map<String, dynamic>> payTransaction(String id, {String? accountId, num? amount, String? date}) async {
    final data = await _request('POST', payTransactionPath(id), body: payBody(accountId: accountId, amount: amount, date: date));
    return Map<String, dynamic>.from(data);
  }

  /// Takes back a mark as paid: the entry is a plan again.
  Future<void> undoPayment(String id, {String? accountId}) async {
    await _request('POST', '${payTransactionPath(id)}/undo', body: {'accountId': ?accountId});
  }

  Future<Map<String, dynamic>> cancelTransaction(String id, {String? goalAction}) async {
    final body = <String, dynamic>{};
    if (goalAction != null) body['goalAction'] = goalAction;
    final data = await _request('POST', '$_v1/transactions/$id/cancel', body: body);
    return Map<String, dynamic>.from(data);
  }

  /// Takes back a cancellation: the entry is a plan again.
  Future<void> undoCancel(String id) async {
    await _request('POST', '$_v1/transactions/$id/cancel/undo', body: const {});
  }

  Future<void> deleteTransaction(String id) async {
    await _request('DELETE', '$_v1/transactions/$id');
  }

  // Goals
  // A null year and month: the goals of a user without months (variable income).
  String _goalsPath(int? year, int? month) => year == null ? '$_v1/goals' : '$_v1/periods/$year/$month/goals';

  Future<List<dynamic>> getGoals([int? year, int? month]) async {
    final data = await _request('GET', _goalsPath(year, month));
    return data is List ? data : [];
  }

  Future<Map<String, dynamic>> createGoal(int? year, int? month, Map<String, dynamic> goal) async {
    final data = await _request('POST', _goalsPath(year, month), body: goal);
    return Map<String, dynamic>.from(data);
  }

  /// Schedules a goal as a planned transaction.
  Future<Map<String, dynamic>> convertGoalToTransaction(String id) async {
    final data = await _request('POST', '$_v1/goals/$id/schedule', body: const {});
    return Map<String, dynamic>.from(data);
  }

  Future<Map<String, dynamic>> convertGoalToItem(String id) => convertGoalToTransaction(id);

  Future<Map<String, dynamic>> deferGoal(String id) async {
    final data = await _request('POST', '$_v1/goals/$id/defer');
    return Map<String, dynamic>.from(data);
  }

  Future<Map<String, dynamic>> reactivateGoal(String id) async {
    final data = await _request('POST', '$_v1/goals/$id/reactivate');
    return Map<String, dynamic>.from(data);
  }

  Future<void> deleteGoal(String id) async {
    await _request('DELETE', '$_v1/goals/$id');
  }

  /// Edit a goal: name, targetAmount, priority, fundingAccountId.
  Future<Map<String, dynamic>> updateGoal(String id, Map<String, dynamic> updates) async {
    final data = await _request('PATCH', '$_v1/goals/$id', body: updates);
    return data is Map ? Map<String, dynamic>.from(data) : <String, dynamic>{};
  }

  // Bank Accounts (bank, wallet and cash share /api/v1/accounts; `type` narrows a list)
  Future<List<dynamic>> getBankAccounts([bool includeArchived = false]) async {
    final data = await _request('GET', _accountsPath('bank', includeArchived));
    return data is List ? data : [];
  }

  Future<Map<String, dynamic>> createBankAccount(Map<String, dynamic> body) async {
    final data = await _request('POST', '$_v1/accounts', body: body);
    return Map<String, dynamic>.from(data);
  }

  Future<Map<String, dynamic>> updateBankAccount(String id, Map<String, dynamic> updates) async {
    final data = await _request('PATCH', '$_v1/accounts/$id', body: updates);
    return Map<String, dynamic>.from(data);
  }

  Future<void> deleteBankAccount(String id) async {
    await _request('DELETE', '$_v1/accounts/$id');
  }

  // Wallets
  Future<List<dynamic>> getWallets([bool includeArchived = false]) async {
    final data = await _request('GET', _accountsPath('wallet', includeArchived));
    return data is List ? data : [];
  }

  Future<Map<String, dynamic>> createWallet(Map<String, dynamic> body) async {
    final data = await _request('POST', '$_v1/accounts', body: {...body, 'type': 'wallet'});
    return Map<String, dynamic>.from(data);
  }

  Future<Map<String, dynamic>> updateWallet(String id, Map<String, dynamic> updates) async {
    final data = await _request('PATCH', '$_v1/accounts/$id', body: updates);
    return Map<String, dynamic>.from(data);
  }

  Future<void> deleteWallet(String id) async {
    await _request('DELETE', '$_v1/accounts/$id');
  }

  /// The month-end review (web getMonthEndReview): unplanned and matched spend,
  /// the category breakdown and the suggested cushion for next month.
  Future<Map<String, dynamic>> getMonthEndReview(int year, int month, {String? accountId}) async {
    final qs = accountId != null && accountId != 'all' ? '?accountId=${Uri.encodeQueryComponent(accountId)}' : '';
    final data = await _request('GET', '$_v1/periods/$year/$month/month-end-review$qs');
    return data is Map<String, dynamic> ? data : {};
  }

  /// Every month and year next to the one before (web getBreakdown), for all accounts or one.
  /// For a card, balances read as what it owes.
  Future<Breakdown> getBreakdown({String? accountId, bool isCard = false}) async {
    final qs = accountId != null ? '?accountId=${Uri.encodeQueryComponent(accountId)}' : '';
    final json = await _request('GET', '$_v1/reports/breakdown$qs');
    return isCard ? Breakdown.ofCard(json) : Breakdown.fromJson(json);
  }

  /// The entries behind one month of the breakdown, or a whole year when [month] is null (web getBreakdownEntries).
  Future<List<BreakdownEntry>> getBreakdownEntries(int year, int? month, {String? accountId}) async {
    final qs = accountId != null ? '?accountId=${Uri.encodeQueryComponent(accountId)}' : '';
    final data = await _request('GET', '$_v1/reports/breakdown/$year${month == null ? '' : '/$month'}/entries$qs');
    return [for (final e in data as List) BreakdownEntry.fromJson(e)];
  }

  /// The month summary; its netWorth is { total, cash, lent, cardsOwed, held } (web getMonthSummary).
  Future<Map<String, dynamic>> getMonthSummary(int year, int month) async {
    final data = await _request('GET', '$_v1/periods/$year/$month/summary');
    return data is Map<String, dynamic> ? data : {};
  }

  // Transfers
  Future<List<dynamic>> getTransfers([String? monthId]) async {
    final qs = monthId != null ? '?monthId=${Uri.encodeQueryComponent(monthId)}' : '';
    final data = await _request('GET', '$_v1/transfers$qs');
    return data is List ? data : [];
  }

  Future<Map<String, dynamic>> createTransfer(Map<String, dynamic> body) async {
    final data = await _request('POST', '$_v1/transfers', body: body);
    return Map<String, dynamic>.from(data);
  }

  Future<void> deleteTransfer(String id) async {
    await _request('DELETE', '$_v1/transfers/$id');
  }

  /// Whether the user's numbers predate accounts and can move into a bank account.
  Future<Map<String, dynamic>> getMigrationStatus() async {
    final data = await _request('GET', '$_v1/accounts/migration-status');
    return data is Map ? Map<String, dynamic>.from(data) : {'eligible': false};
  }

  Future<void> migrateLegacyData(Map<String, dynamic> body) async {
    await _request('POST', '$_v1/accounts/migrate', body: body);
  }

  // Credit cards (ADR 0070): created as accounts with type 'credit_card'
  Future<List<dynamic>> getCards({int? year, int? month}) async {
    final qs = (year != null && month != null) ? '?year=$year&month=$month' : '';
    final data = await _request('GET', '$_v1/cards$qs');
    return data is List ? data : [];
  }

  Future<Map<String, dynamic>> createCard(Map<String, dynamic> body) async {
    final data = await _request('POST', '$_v1/accounts', body: {...body, 'type': 'credit_card'});
    return Map<String, dynamic>.from(data);
  }

  Future<Map<String, dynamic>> confirmCardStatement(String statementId, Map<String, dynamic> body) async {
    final data = await _request('POST', '$_v1/cards/statements/$statementId/confirm', body: body);
    return Map<String, dynamic>.from(data);
  }

  Future<Map<String, dynamic>> payCardStatement(String statementId, Map<String, dynamic> body) async {
    final data = await _request('POST', '$_v1/cards/statements/$statementId/pay', body: body);
    return Map<String, dynamic>.from(data);
  }

  // The balance sheet and next steps (ADR 0098). Each call answers the whole page.
  Future<Wealth> getWealth() async => Wealth.fromJson(await _request('GET', '$_v1/wealth'));
  Future<WealthMonth> getWealthMonth(int year, int month) async => WealthMonth.fromJson(await _request('GET', '$_v1/wealth/$year/$month'));
  Future<void> addHolding(Map<String, dynamic> body) => _request('POST', '$_v1/wealth/holdings', body: body);
  Future<void> updateHolding(String id, Map<String, dynamic> body) => _request('PATCH', '$_v1/wealth/holdings/$id', body: body);
  /// Money put into, taken out of or paid by a holding (ADR 0101); [entryId] is any entry of the move.
  Future<void> addHoldingMove(Map<String, dynamic> body) => _request('POST', '$_v1/wealth/moves', body: body);
  Future<void> updateHoldingMove(String entryId, Map<String, dynamic> body) => _request('PATCH', '$_v1/wealth/moves/$entryId', body: body);
  Future<void> deleteHolding(String id) => _request('DELETE', '$_v1/wealth/holdings/$id');

  // Profiles and following (ADR 0094). Each call answers the whole page.
  Future<Social> _social(String method, String path, {Map<String, dynamic>? body}) async =>
      Social.fromJson(await _request(method, '$_v1/$path', body: body));

  Future<Social> getProfile() => _social('GET', 'profile');
  Future<Social> saveProfile(String name, String handle) =>
      _social('PUT', 'profile', body: {'name': name, 'handle': handle});
  Future<Social> deleteProfile() => _social('DELETE', 'profile');
  Future<Social> follow(String handle) => _social('POST', 'follows', body: {'handle': handle});
  Future<Social> acceptFollow(String id) => _social('POST', 'follows/$id/accept');

  /// Cancels or declines a request, unfollows, or removes a follower.
  Future<Social> endFollow(String id) => _social('DELETE', 'follows/$id');

  /// Which Held & Lent records are about this follower: they see what is outstanding on those.
  Future<Social> setFollowRecords(String id, List<String> personFundIds) =>
      _social('PUT', 'follows/$id/records', body: {'personFundIds': personFundIds});

  // Held & Lent money (ADR 0069): never income or expense
  Future<Map<String, dynamic>> getPersonFunds({int? year, int? month}) async {
    final qs = (year != null && month != null) ? '?year=$year&month=$month' : '';
    final data = await _request('GET', '$_v1/person-funds$qs');
    return data is Map ? Map<String, dynamic>.from(data) : {'funds': [], 'totals': {'held': 0, 'lent': 0}};
  }

  Future<Map<String, dynamic>> getPersonFund(String id) async {
    final data = await _request('GET', '$_v1/person-funds/$id');
    return Map<String, dynamic>.from(data);
  }

  Future<Map<String, dynamic>> createPersonFund(Map<String, dynamic> body) async {
    final data = await _request('POST', '$_v1/person-funds', body: body);
    return Map<String, dynamic>.from(data);
  }

  Future<void> updatePersonFund(String id, Map<String, dynamic> body) async {
    await _request('PATCH', '$_v1/person-funds/$id', body: body);
  }

  Future<void> deletePersonFund(String id, {bool withEntries = false}) async {
    await _request('DELETE', '$_v1/person-funds/$id${withEntries ? '?withEntries=true' : ''}');
  }

  Future<Map<String, dynamic>> addPersonFundEntry(String id, Map<String, dynamic> body) async {
    final data = await _request('POST', '$_v1/person-funds/$id/entries', body: body);
    return Map<String, dynamic>.from(data);
  }

  Future<Map<String, dynamic>> reclassifyTransaction(String id, Map<String, dynamic> body) async {
    final data = await _request('POST', '$_v1/transactions/$id/reclassify', body: body);
    return Map<String, dynamic>.from(data);
  }

  // SMS capture (ADR 0078, docs/SMS_EMAIL_CAPTURE_PLAN.md)

  /// A revocable token the phone's background code posts detections with.
  Future<Map<String, dynamic>> issueCaptureToken(String deviceName) async {
    final data = await _request('POST', '$_v1/capture/tokens', body: {'deviceName': deviceName});
    return Map<String, dynamic>.from(data);
  }

  Future<void> revokeCaptureToken(String id) async {
    await _request('DELETE', '$_v1/capture/tokens/$id');
  }

  /// The server's bank sender list, as JSON text for the native side.
  Future<String> getCaptureTemplates() async => jsonEncode(await _request('GET', '$_v1/capture/templates'));

  Future<void> saveCaptureBanks(List<Map<String, dynamic>> banks) async {
    await _request('PUT', '$_v1/capture/banks', body: {'banks': banks});
  }

  Future<List<Map<String, dynamic>>> getDetections({String status = 'pending'}) async {
    final data = await _request('GET', '$_v1/detections?status=$status');
    final list = data is Map ? data['detections'] : null;
    return list is List ? [for (final d in list) Map<String, dynamic>.from(d as Map)] : [];
  }

  Future<Map<String, dynamic>> confirmDetection(String id, Map<String, dynamic> body) async {
    final data = await _request('POST', '$_v1/detections/$id/confirm', body: body);
    return data is Map ? Map<String, dynamic>.from(data) : {};
  }

  Future<void> ignoreDetection(String id) async {
    await _request('POST', '$_v1/detections/$id/ignore');
  }

  // Bank emails (ADR 0105)

  /// { available, connected, email, needsReconnect, lastCheckedAt }
  Future<Map<String, dynamic>> getGmail() async {
    final data = await _request('GET', '$_v1/gmail');
    return data is Map ? Map<String, dynamic>.from(data) : {};
  }

  /// Google's permission page for this user.
  Future<String> connectGmail() async => '${(await _request('POST', '$_v1/gmail/connect', body: {'from': 'app'}))['url']}';

  Future<void> finishGmail({required String code, required String state}) async {
    await _request('POST', '$_v1/gmail/finish', body: {'code': code, 'state': state});
  }

  /// Reads new bank emails. The status, plus how many payments were `added`.
  Future<Map<String, dynamic>> syncGmail() async {
    final data = await _request('POST', '$_v1/gmail/sync', timeout: const Duration(seconds: 45));
    return data is Map ? Map<String, dynamic>.from(data) : {};
  }

  Future<void> disconnectGmail() async {
    await _request('DELETE', '$_v1/gmail');
  }

  // AI Assistant
  Future<Map<String, dynamic>> parseTextAi(String text) async {
    final data = await _request('POST', '/api/ai/parse-text', body: {'text': text}, timeout: aiTimeout);
    return Map<String, dynamic>.from(data);
  }

  Future<Map<String, dynamic>> explainTimelineAi(Map<String, dynamic> timelineSummary, int safetyFloor) async {
    final data = await _request('POST', '/api/ai/explain-timeline', body: {
      'timelineSummary': timelineSummary,
      'safetyFloor': safetyFloor,
    }, timeout: aiTimeout);
    return Map<String, dynamic>.from(data);
  }
}
