import 'package:flutter/material.dart';
import '../services/api_service.dart';
import '../services/capture_service.dart';
import '../services/storage_service.dart';

class AuthProvider with ChangeNotifier {
  final ApiService _api = ApiService();

  bool _isLoading = true;
  bool _isAuthenticated = false;
  Map<String, dynamic>? _user;
  Map<String, dynamic>? _settings;
  String? _error;

  bool get isLoading => _isLoading;
  bool get isAuthenticated => _isAuthenticated;
  Map<String, dynamic>? get user => _user;
  Map<String, dynamic>? get settings => _settings;
  String? get error => _error;

  /// The background check of a saved session that [init] started, or a done
  /// future when there was none. Tests await it; the app does not need to.
  Future<void> get sessionChecked => _sessionCheck;
  Future<void> _sessionCheck = Future<void>.value();

  /// Decides which screen the app opens on.
  ///
  /// With a saved token and the user it belongs to, the app opens straight
  /// away as that user and the server confirms the session in the background
  /// ([sessionChecked]). Before, the first frame waited for /api/auth/me: a
  /// full round trip (a serverless cold start, or up to two 15-second timeouts
  /// on a bad network) behind the splash screen. The month data loads in
  /// parallel and has its own 401 handling, so a rejected token still ends at
  /// the sign-in screen, now a moment after the cached month shows.
  Future<void> init() async {
    _isLoading = true;
    notifyListeners();

    try {
      await _api.init();
      final token = await StorageService.getToken();
      if (token == null || token.isEmpty) {
        _isAuthenticated = false;
        return;
      }
      final known = await StorageService.getUser();
      if (known != null) {
        _user = known;
        _isAuthenticated = true;
        _sessionCheck = _checkSession(token, knownUser: known);
      } else {
        // No user saved yet (an older app version): the first screen needs one.
        await _checkSession(token, knownUser: null);
      }
    } catch (_) {
      _isAuthenticated = false;
    } finally {
      _isLoading = false;
      notifyListeners();
    }
  }

  /// Asks the server who [token] belongs to and applies the answer, unless the
  /// session changed meanwhile (signed out, or signed in as someone else).
  Future<void> _checkSession(String token, {required Map<String, dynamic>? knownUser}) async {
    try {
      final me = await _api.getMe();
      if (await StorageService.getToken() != token) return;
      if (me != null && me['user'] is Map) {
        _user = Map<String, dynamic>.from(me['user'] as Map);
        _settings = me['settings'] is Map ? Map<String, dynamic>.from(me['settings'] as Map) : null;
        _isAuthenticated = true;
        await StorageService.setUser(_user);
        // A login in regular use is renewed by the server before it runs out
        final renewed = me['token'];
        if (renewed is String && renewed.isNotEmpty) await StorageService.setToken(renewed);
      } else {
        // The server no longer knows this token's user: sign out.
        await _signOutLocally(knownUser != null);
      }
    } on ApiException catch (e) {
      if (await StorageService.getToken() != token) return;
      // Offline or a server hiccup is not a sign-out: keep the user last seen
      // here, so saved data and captured entries stay usable (ADR 0071). A
      // rejected token (401) still signs out.
      // With no saved user (knownUser null) the app stays on sign-in, as before.
      if (e.kind == ApiErrorKind.unauthorized) await _signOutLocally(knownUser != null);
    } catch (_) {
      // An unreadable answer: keep what the app started with. The month load
      // reports its own errors.
    }
    if (knownUser != null) notifyListeners();
  }

  Future<void> _signOutLocally(bool wasSignedIn) async {
    await StorageService.setToken(null);
    _user = null;
    _settings = null;
    _isAuthenticated = false;
    if (wasSignedIn) _error = 'Your session expired. Please sign in again.';
  }

  Future<bool> login(String email, String password) async {
    _isLoading = true;
    _error = null;
    notifyListeners();

    try {
      final res = await _api.login(email, password);
      _user = res['user'] as Map<String, dynamic>;
      await StorageService.setUser(_user);
      _isAuthenticated = true;
      _isLoading = false;
      notifyListeners();
      return true;
    } catch (e) {
      _error = e.toString();
      _isLoading = false;
      notifyListeners();
      return false;
    }
  }

  Future<bool> register(String email, String password) async {
    _isLoading = true;
    _error = null;
    notifyListeners();

    try {
      final res = await _api.register(email, password);
      _user = res['user'] as Map<String, dynamic>;
      await StorageService.setUser(_user);
      _isAuthenticated = true;
      _isLoading = false;
      notifyListeners();
      return true;
    } catch (e) {
      _error = e.toString();
      _isLoading = false;
      notifyListeners();
      return false;
    }
  }

  Future<void> logout() async {
    _isLoading = true;
    notifyListeners();

    try {
      // SMS capture: revoke this phone's capture token while still signed in, and wipe its queue.
      try {
        await CaptureService.instance.disable();
      } catch (_) {
        // Never block sign-out on capture clean-up.
      }
      await _api.logout();
    } catch (_) {
      // The token is cleared locally either way (ApiService.logout); an
      // offline or expired session must still sign out.
    } finally {
      _user = null;
      _settings = null;
      _isAuthenticated = false;
      _isLoading = false;
      notifyListeners();
    }
  }

  /// Signs out every device, then this one. Returns null when done, or why it
  /// failed; then nobody is signed out, so a lost phone isn't thought cancelled.
  Future<String?> logoutEverywhere() async {
    try {
      await _api.logoutEverywhere();
    } catch (e) {
      return e is ApiException ? e.message : 'Could not sign out everywhere. Please try again.';
    }
    await logout();
    return null;
  }

  /// The server rejected the token (401): sign out locally, no server call.
  Future<void> sessionExpired() async {
    if (!_isAuthenticated) return;
    await StorageService.setToken(null);
    _user = null;
    _settings = null;
    _isAuthenticated = false;
    _error = 'Your session expired. Please sign in again.';
    notifyListeners();
  }

  Future<void> updateServerHost(String url) async {
    await StorageService.setBaseUrl(url);
    _api.updateBaseUrl(url);
    await init();
  }
}
