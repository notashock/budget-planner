import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../providers/auth_provider.dart';
import '../services/api_service.dart';
import '../theme/app_palette.dart';
import '../theme/app_typography.dart';
import '../widgets/auth_field.dart';
import '../widgets/form_rows.dart';
import '../widgets/screen_header.dart';

enum AccountChange {
  password('Change password'),
  email('Change email'),
  confirmEmail('Confirm email'),

  /// Google came back; the password connects it.
  google('Connect Google');

  const AccountChange(this.title);
  final String title;
}

/// Change the password, move the account to a new email, or confirm the one it
/// has. The email ones finish with a code sent to that address.
class AccountSecurityScreen extends StatefulWidget {
  const AccountSecurityScreen(this.change, {super.key});
  final AccountChange change;

  @override
  State<AccountSecurityScreen> createState() => _AccountSecurityScreenState();
}

class _AccountSecurityScreenState extends State<AccountSecurityScreen> {
  final _password = TextEditingController();
  final _newPassword = TextEditingController();
  final _email = TextEditingController();
  final _code = TextEditingController();
  bool _codeSent = false;
  bool _busy = false;
  String? _error;

  bool get _isPassword => widget.change == AccountChange.password;
  bool get _isGoogle => widget.change == AccountChange.google;

  /// Signed up with Google: a code stands in for the current password.
  late final bool _setting = _isPassword && !context.read<AuthProvider>().hasPassword;

  @override
  void initState() {
    super.initState();
    if (widget.change == AccountChange.confirmEmail || _setting) {
      _email.text = context.read<AuthProvider>().user?['email']?.toString() ?? '';
    }
  }

  @override
  void dispose() {
    for (final c in [_password, _newPassword, _email, _code]) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _run(Future<void> Function() action) async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await action();
    } catch (e) {
      if (mounted) setState(() => _error = e is ApiException ? e.message : 'Could not save. Please try again.');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _sendCode() async {
    final auth = context.read<AuthProvider>();
    await (_setting ? auth.sendPasswordCode() : auth.requestEmailChange(_email.text, _password.text));
    if (!mounted) return;
    _code.clear();
    setState(() => _codeSent = true);
  }

  Future<void> _submit() async {
    if ((!_isPassword || _setting) && !_isGoogle && !_codeSent) return _sendCode();
    final auth = context.read<AuthProvider>();
    final messenger = ScaffoldMessenger.of(context);
    final navigator = Navigator.of(context);
    if (_isGoogle) {
      await auth.linkGoogle(_password.text);
    } else if (_isPassword) {
      await auth.changePassword(_password.text, _newPassword.text, code: _setting ? _code.text : null);
    } else {
      await auth.confirmEmailChange(_code.text);
    }
    messenger.showSnackBar(SnackBar(content: Text(_isGoogle
        ? 'Google connected'
        : _setting
            ? 'Password set'
            : _isPassword
                ? 'Password changed'
                : 'Email confirmed')));
    if (mounted) navigator.pop();
  }

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    final label = _isGoogle
        ? 'Connect'
        : _isPassword && !_setting
            ? 'Change password'
            : !_codeSent
                ? 'Send code'
                : _setting
                    ? 'Set password'
                    : 'Confirm';

    Widget row(String label, String key, AuthFieldKind kind, TextEditingController c, {bool enabled = true}) => FormRow(
          label: label,
          labelWidth: 144,
          child: AuthField(kind, controller: c, enabled: enabled, key: ValueKey(key)),
        );

    return SubPage(
      title: _setting ? 'Set password' : widget.change.title,
      child: AutofillGroup(
        child: ListView(padding: const EdgeInsets.all(16), children: [
          if (_codeSent)
            Padding(
              padding: const EdgeInsets.fromLTRB(4, 0, 4, 12),
              child: Text('Code sent to ${_email.text.trim()}', style: AppTypography.inter(fontSize: 14, color: p.textSecondary)),
            ),
          FormGroup(children: [
            if (_codeSent) ...[
              row('Code', 'account-code', AuthFieldKind.code, _code),
              if (_setting) row('New password', 'account-new-password', AuthFieldKind.newPassword, _newPassword),
            ] else ...[
              if ((!_isPassword || _setting) && !_isGoogle)
                row(widget.change == AccountChange.email ? 'New email' : 'Email', 'account-email', AuthFieldKind.email, _email,
                    enabled: widget.change == AccountChange.email),
              if (!_setting) row(_isPassword ? 'Current password' : 'Password', 'account-password', AuthFieldKind.password, _password),
              if (_isPassword && !_setting) row('New password', 'account-new-password', AuthFieldKind.newPassword, _newPassword),
            ],
          ]),
          if (_error != null)
            Padding(
              padding: const EdgeInsets.fromLTRB(4, 12, 4, 0),
              child: Text(_error!, style: AppTypography.inter(fontSize: 13, color: p.badInk)),
            ),
          const SizedBox(height: 16),
          FilledButton(
            key: const ValueKey('account-submit'),
            onPressed: _busy ? null : () => _run(_submit),
            child: Text(_busy ? 'Please wait…' : label),
          ),
          if (_codeSent)
            TextButton(
              key: const ValueKey('account-resend'),
              onPressed: _busy ? null : () => _run(_sendCode),
              child: const Text('Send a new code'),
            ),
        ]),
      ),
    );
  }
}
