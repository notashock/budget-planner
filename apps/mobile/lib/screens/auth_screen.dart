import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../providers/auth_provider.dart';
import '../theme/app_palette.dart';
import '../theme/app_typography.dart';
import '../services/api_service.dart';
import '../widgets/server_settings_dialog.dart';
import '../widgets/app_icon.dart';
import 'legal_screen.dart';
import 'onboarding_screen.dart' show SetupGroup, SetupPage, SetupRow, SetupSegmented;

/// Sign in / create account, in the grouped style of first-run setup (web's AuthScreen).
class AuthScreen extends StatefulWidget {
  const AuthScreen({super.key});

  @override
  State<AuthScreen> createState() => _AuthScreenState();
}

class _AuthScreenState extends State<AuthScreen> {
  bool _isRegister = false;
  bool _showAdvanced = false;
  final _emailCtrl = TextEditingController();
  final _passwordCtrl = TextEditingController();

  @override
  void dispose() {
    _emailCtrl.dispose();
    _passwordCtrl.dispose();
    super.dispose();
  }

  Future<void> _submit(AuthProvider auth) async {
    final email = _emailCtrl.text.trim();
    final pass = _passwordCtrl.text;
    if (_isRegister) {
      await auth.register(email, pass);
    } else {
      await auth.login(email, pass);
    }
  }

  @override
  Widget build(BuildContext context) {
    final auth = context.watch<AuthProvider>();
    final p = context.palette;

    Widget field(TextEditingController c, String hint, {bool secret = false, Key? key}) => TextField(
          key: key,
          controller: c,
          obscureText: secret,
          keyboardType: secret ? TextInputType.visiblePassword : TextInputType.emailAddress,
          autofillHints: secret ? [_isRegister ? AutofillHints.newPassword : AutofillHints.password] : const [AutofillHints.email],
          style: AppTypography.inter(fontSize: 16, color: p.text),
          decoration: InputDecoration.collapsed(
            hintText: hint,
            hintStyle: AppTypography.inter(fontSize: 16, color: p.textMuted),
          ).copyWith(constraints: const BoxConstraints(minHeight: 44), contentPadding: const EdgeInsets.symmetric(vertical: 12), enabledBorder: InputBorder.none, focusedBorder: InputBorder.none),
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
                      title: _isRegister ? 'Create your account' : 'Budget Planner',
                      subtitle: 'See where your money goes.',
                      error: auth.error,
                      button: (
                        auth.isLoading ? 'Please wait…' : (_isRegister ? 'Create account' : 'Sign in'),
                        auth.isLoading ? null : () => _submit(auth),
                      ),
                      buttonKey: 'auth-submit',
                      footer: [
                        _isRegister ? const LegalLinks(prefix: 'Signing up accepts the', joiner: 'and') : const LegalLinks(),
                        const LegalNotice(),
                      ],
                      children: [
                        SetupSegmented(
                          value: _isRegister ? 'register' : 'login',
                          options: const [('login', 'Sign in', null), ('register', 'Create account', null)],
                          onChanged: (v) => setState(() => _isRegister = v == 'register'),
                        ),
                        const SizedBox(height: 16),
                        SetupGroup(children: [
                          SetupRow(label: 'Email', labelWidth: 88, child: field(_emailCtrl, 'you@example.com', key: const ValueKey('auth-email'))),
                          SetupRow(
                            label: 'Password',
                            labelWidth: 88,
                            child: field(_passwordCtrl, _isRegister ? 'At least 8 characters' : 'Required',
                                secret: true, key: const ValueKey('auth-password')),
                          ),
                        ]),
                        const SizedBox(height: 8),
                        // The server is set per build; changing it is for testing, so it
                        // sits behind "Advanced" (upgrade plan 3.8).
                        if (!_showAdvanced)
                          Center(
                            child: TextButton(
                              key: const ValueKey('auth-advanced'),
                              onPressed: () => setState(() => _showAdvanced = true),
                              child: Text('Advanced', style: AppTypography.inter(fontSize: 13, color: p.textMuted)),
                            ),
                          )
                        else ...[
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
