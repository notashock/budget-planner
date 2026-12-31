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

class _AuthScreenState extends State<AuthScreen> {
  _Mode _mode = _Mode.login;
  bool _codeSent = false;
  bool _showAdvanced = false;
  final _emailCtrl = TextEditingController();
  final _passwordCtrl = TextEditingController();
  final _codeCtrl = TextEditingController();

  @override
  void dispose() {
    _emailCtrl.dispose();
    _passwordCtrl.dispose();
    _codeCtrl.dispose();
    super.dispose();
  }

  void _goTo(_Mode next) {
    context.read<AuthProvider>().clearError();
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
    if (_mode == _Mode.login) {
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
    final askPassword = _mode == _Mode.forgot ? _codeSent : !_codeSent;
    final submitLabel = switch (_mode) {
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
                      title: switch (_mode) {
                        _Mode.login => 'Budget Planner',
                        _Mode.register => 'Create your account',
                        _Mode.forgot => 'Reset password',
                      },
                      subtitle: _codeSent ? 'Code sent to ${_emailCtrl.text.trim()}' : 'See where your money goes.',
                      error: auth.error,
                      button: (
                        auth.isLoading ? 'Please wait…' : submitLabel,
                        auth.isLoading ? null : () => _submit(auth),
                      ),
                      buttonKey: 'auth-submit',
                      footer: [
                        if (_mode == _Mode.login) link('auth-forgot', 'Forgot password?', () => _goTo(_Mode.forgot)),
                        if (_codeSent) link('auth-resend', 'Send a new code', () => _sendCode(auth)),
                        if (_codeSent || _mode == _Mode.forgot)
                          link('auth-back', 'Back', () => _goTo(_mode == _Mode.register ? _Mode.register : _Mode.login)),
                        _mode == _Mode.register
                            ? const LegalLinks(prefix: 'Signing up accepts the', joiner: 'and')
                            : const LegalLinks(),
                        const LegalNotice(),
                      ],
                      children: [
                        if (_mode != _Mode.forgot && !_codeSent) ...[
                          Switcher.of(
                            keyPrefix: 'ob-seg',
                            value: _mode.name,
                            options: const [('login', 'Sign in', null), ('register', 'Create account', null)],
                            onChanged: (v) => _goTo(_Mode.values.byName(v)),
                          ),
                          const SizedBox(height: 16),
                        ],
                        SetupGroup(children: [
                          if (!_codeSent)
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
