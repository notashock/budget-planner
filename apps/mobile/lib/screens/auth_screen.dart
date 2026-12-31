import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../providers/auth_provider.dart';
import '../theme/app_palette.dart';
import '../theme/app_typography.dart';
import '../services/api_service.dart';
import '../services/server_address.dart';
import '../widgets/switcher.dart';
import '../widgets/server_settings_dialog.dart';
import '../widgets/app_icon.dart';
import '../widgets/auth_field.dart';
import '../widgets/google_mark.dart';
import 'legal_screen.dart';
import 'onboarding_screen.dart' show SetupGroup, SetupPage, SetupRow;

enum _Mode { login, register, forgot }

/// Sign in, create account and reset password (the last two confirm an emailed code), in the grouped style of first-run setup (web's AuthScreen).
class AuthScreen extends StatefulWidget {
  const AuthScreen({super.key, this.testBuild = isTestBuild});

  /// Shows "Advanced", where the server can be changed.
  final bool testBuild;

  @override
  State<AuthScreen> createState() => _AuthScreenState();
}

class _AuthScreenState extends State<AuthScreen> with WidgetsBindingObserver {
  _Mode _mode = _Mode.login;
  bool _codeSent = false;
  bool _showAdvanced = false;
  final _emailCtrl = TextEditingController();
  final _passwordCtrl = TextEditingController();
  final _codeCtrl = TextEditingController();

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      final auth = context.read<AuthProvider>();
      auth.loadGoogle();
      auth.finishGoogle(); // Android may have closed the app while Google's page was open
    });
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) context.read<AuthProvider>().finishGoogle();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _emailCtrl.dispose();
    _passwordCtrl.dispose();
    _codeCtrl.dispose();
    super.dispose();
  }

  void _goTo(_Mode next) {
    final auth = context.read<AuthProvider>();
    auth.clearError();
    if (auth.googleAsk != null) {
      _emailCtrl.text = auth.googleAsk!.email;
      _passwordCtrl.clear();
      auth.forgetGoogleAsk();
    }
    if (next == _Mode.forgot || _mode == _Mode.forgot) _passwordCtrl.clear();
    _codeCtrl.clear();
    setState(() {
      _mode = next;
      _codeSent = false;
    });
  }

  Future<void> _sendCode(AuthProvider auth) async {
    final sent = _mode == _Mode.register
        ? await auth.register(_emailCtrl.text, _passwordCtrl.text)
        : await auth.forgotPassword(_emailCtrl.text);
    if (!mounted || !sent || auth.isAuthenticated) return;
    _codeCtrl.clear();
    setState(() => _codeSent = true);
  }

  Future<void> _submit(AuthProvider auth) async {
    final (email, pass, code) = (_emailCtrl.text, _passwordCtrl.text, _codeCtrl.text);
    if (auth.googleAsk != null) {
      await auth.signInLinkingGoogle(pass);
    } else if (_mode == _Mode.login) {
      await auth.login(email, pass);
    } else if (!_codeSent) {
      await _sendCode(auth);
    } else if (_mode == _Mode.register) {
      await auth.confirmRegister(email, pass, code);
    } else {
      await auth.resetPassword(email, pass, code);
    }
  }

  @override
  Widget build(BuildContext context) {
    final auth = context.watch<AuthProvider>();
    final p = context.palette;
    // Google came back, and this account's password is needed to connect it
    final ask = auth.googleAsk;
    final choosing = ask == null && _mode != _Mode.forgot && !_codeSent;
    final google = choosing && auth.googleAvailable;
    final askPassword = ask != null || (_mode == _Mode.forgot ? _codeSent : !_codeSent);
    final submitLabel = ask != null ? 'Connect and sign in' : switch (_mode) {
      _Mode.login => 'Sign in',
      _Mode.register => _codeSent ? 'Confirm' : 'Create account',
      _Mode.forgot => _codeSent ? 'Set password' : 'Send code',
    };

    Widget link(String key, String label, VoidCallback onPressed) => Center(
          child: TextButton(
            key: ValueKey(key),
            onPressed: auth.isLoading ? null : onPressed,
            child: Text(label, style: AppTypography.inter(fontSize: 15, color: p.text)),
          ),
        );

    return Scaffold(
      backgroundColor: p.surfaceSubtle,
      body: SafeArea(
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 480),
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 20),
              child: Column(children: [
                const SizedBox(height: 44), // the setup pages' Back row
                Expanded(
                  child: AutofillGroup(
                    child: SetupPage(
                      mark: const AppIcon(),
                      title: ask != null ? 'Connect Google' : switch (_mode) {
                        _Mode.login => 'Budget Planner',
                        _Mode.register => 'Create your account',
                        _Mode.forgot => 'Reset password',
                      },
                      subtitle: ask != null ? ask.email : _codeSent ? 'Code sent to ${_emailCtrl.text.trim()}' : 'See where your money goes.',
                      error: auth.error,
                      button: (
                        auth.isLoading ? 'Please wait…' : submitLabel,
                        auth.isLoading ? null : () => _submit(auth),
                      ),
                      buttonKey: 'auth-submit',
                      footer: [
                        if (google) ...[
                          const SizedBox(height: 8),
                          SizedBox(
                            height: 50,
                            child: OutlinedButton.icon(
                              key: const ValueKey('auth-google'),
                              onPressed: auth.isLoading ? null : auth.startGoogle,
                              style: OutlinedButton.styleFrom(
                                backgroundColor: p.surface,
                                foregroundColor: p.text,
                                side: BorderSide(color: p.border),
                                shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
                              ),
                              icon: const GoogleMark(),
                              label: const Text('Continue with Google', style: TextStyle(fontSize: 16, fontWeight: FontWeight.w500)),
                            ),
                          ),
                        ],
                        if (_mode == _Mode.login || ask != null) link('auth-forgot', 'Forgot password?', () => _goTo(_Mode.forgot)),
                        if (_codeSent) link('auth-resend', 'Send a new code', () => _sendCode(auth)),
                        if (ask != null || _codeSent || _mode == _Mode.forgot)
                          link('auth-back', 'Back', () => _goTo(_mode == _Mode.register ? _Mode.register : _Mode.login)),
                        _mode == _Mode.register || google
                            ? const LegalLinks(prefix: 'Signing up accepts the', joiner: 'and')
                            : const LegalLinks(),
                        const LegalNotice(),
                      ],
                      children: [
                        if (choosing) ...[
                          Switcher.of(
                            keyPrefix: 'ob-seg',
                            value: _mode.name,
                            options: const [('login', 'Sign in', null), ('register', 'Create account', null)],
                            onChanged: (v) => _goTo(_Mode.values.byName(v)),
                          ),
                          const SizedBox(height: 16),
                        ],
                        SetupGroup(children: [
                          if (ask != null)
                            ...const <Widget>[]
                          else if (!_codeSent)
                            SetupRow(
                              label: 'Email',
                              labelWidth: 88,
                              child: AuthField(AuthFieldKind.email, controller: _emailCtrl, key: const ValueKey('auth-email')),
                            )
                          else
                            SetupRow(
                              label: 'Code',
                              labelWidth: _mode == _Mode.forgot ? 128 : 88,
                              child: AuthField(AuthFieldKind.code, controller: _codeCtrl, key: const ValueKey('auth-code')),
                            ),
                          if (askPassword)
                            SetupRow(
                              label: _mode == _Mode.forgot ? 'New password' : 'Password',
                              labelWidth: _mode == _Mode.forgot ? 128 : 88,
                              child: AuthField(_mode == _Mode.login ? AuthFieldKind.password : AuthFieldKind.newPassword,
                                  controller: _passwordCtrl, key: const ValueKey('auth-password')),
                            ),
                        ]),
                        // The server is set per build; only a test build can change it.
                        if (widget.testBuild) const SizedBox(height: 8),
                        if (widget.testBuild && !_showAdvanced)
                          Center(
                            child: TextButton(
                              key: const ValueKey('auth-advanced'),
                              onPressed: () => setState(() => _showAdvanced = true),
                              child: Text('Advanced', style: AppTypography.inter(fontSize: 13, color: p.textMuted)),
                            ),
                          )
                        else if (widget.testBuild) ...[
                          Text(
                            'Server: ${ApiService().baseUrl}',
                            key: const ValueKey('auth-server'),
                            textAlign: TextAlign.center,
                            style: AppTypography.inter(fontSize: 12, color: p.textSecondary),
                          ),
                          Center(
                            child: TextButton(
                              onPressed: () async {
                                await showDialog(context: context, builder: (_) => const ServerSettingsDialog());
                                if (mounted) setState(() {}); // show the new server
                              },
                              child: const Text('Change server', style: TextStyle(fontSize: 13)),
                            ),
                          ),
                        ],
                      ],
                    ),
                  ),
                ),
              ]),
            ),
          ),
        ),
      ),
    );
  }
}
