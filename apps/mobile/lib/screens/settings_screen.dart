import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../modals/salary_safeline_modal.dart';
import '../models/social.dart';
import '../providers/app_lock_provider.dart';
import '../providers/auth_provider.dart';
import '../providers/notification_provider.dart';
import '../providers/theme_provider.dart';
import '../providers/update_provider.dart';
import '../services/api_service.dart';
import '../services/capture_service.dart';
import '../services/gmail_link.dart';
import '../services/server_address.dart';
import '../theme/app_accent.dart';
import '../theme/app_palette.dart';
import '../theme/app_tokens.dart';
import '../theme/app_typography.dart';
import '../widgets/acct_inset.dart';
import '../widgets/app_update_sheet.dart';
import '../widgets/cycle_button.dart';
import '../widgets/screen_header.dart';
import '../widgets/server_settings_dialog.dart';
import 'account_security_screen.dart';
import 'assistant_screen.dart';
import 'legal_screen.dart';
import 'profile_screen.dart';
import 'sms_capture_screen.dart';

/// Everything behind the profile button, as one page of grouped rows (the
/// Accounts page's sections): who is signed in, money tools, appearance,
/// security, notifications, the app itself and signing out. Simple settings
/// change in place; the rest open over this page and come back to it.
class SettingsScreen extends StatefulWidget {
  const SettingsScreen({super.key});

  static Future<void> open(BuildContext context) =>
      Navigator.of(context).push<void>(MaterialPageRoute(builder: (_) => const SettingsScreen()));

  @override
  State<SettingsScreen> createState() => _SettingsScreenState();
}

class _SettingsScreenState extends State<SettingsScreen> with WidgetsBindingObserver {
  /// The server's Gmail status; null until it answers (and on servers without it).
  Map<String, dynamic>? _gmail;
  bool _gmailBusy = false;
  bool _googleBusy = false;
  Social? _social;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _refreshNotifications();
    gmailChanged.addListener(_loadGmail);
    _loadGmail();
    _loadProfile();
  }

  // Only names the card and counts requests; the profile page reports its own errors.
  Future<void> _loadProfile() async {
    try {
      final social = await ApiService().getProfile();
      if (mounted) setState(() => _social = social);
    } catch (_) {}
  }

  Future<void> _openProfile() async {
    await Navigator.of(context).push<void>(MaterialPageRoute(builder: (_) => const ProfileScreen()));
    if (mounted) await _loadProfile();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    gmailChanged.removeListener(_loadGmail);
    super.dispose();
  }

  // Back from Android's own settings, where notifications may have been switched.
  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) _refreshNotifications();
  }

  void _refreshNotifications() => context.read<NotificationProvider?>()?.refreshSystemAllowed();

  Future<void> _loadGmail() async {
    try {
      final status = await ApiService().getGmail();
      if (mounted) setState(() => _gmail = status);
    } on ApiException {
      // Offline: the row stays as it was
    }
  }

  /// Connects Gmail in the browser, or turns it off again.
  Future<void> _onGmail() async {
    final on = _gmail?['connected'] == true, lost = _gmail?['needsReconnect'] == true;
    final messenger = ScaffoldMessenger.of(context);
    if (on) {
      final choice = await showDialog<String>(
        context: context,
        builder: (ctx) => AlertDialog(
          title: const Text('Bank emails'),
          content: Text('${_gmail?['email']}'),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('Cancel')),
            TextButton(onPressed: () => Navigator.pop(ctx, 'off'), child: const Text('Disconnect')),
            if (lost) FilledButton(onPressed: () => Navigator.pop(ctx, 'connect'), child: const Text('Reconnect')),
          ],
        ),
      );
      if (choice == null || !mounted) return;
      if (choice == 'off') return _runGmail(messenger, ApiService().disconnectGmail);
    }
    await _runGmail(messenger, () async {
      if (!await connectGmail()) messenger.showSnackBar(const SnackBar(content: Text('Couldn\u2019t open the browser')));
    });
  }

  Future<void> _runGmail(ScaffoldMessengerState messenger, Future<void> Function() action) async {
    setState(() => _gmailBusy = true);
    try {
      await action();
      await _loadGmail();
    } on ApiException catch (e) {
      messenger.showSnackBar(SnackBar(content: Text(e.message)));
    } finally {
      if (mounted) setState(() => _gmailBusy = false);
    }
  }

  void _push(Widget page) => Navigator.of(context).push<void>(MaterialPageRoute(builder: (_) => page));

  Future<void> _setLock(AppLockProvider lock, bool on) async {
    final ok = on ? await lock.enable() : await lock.disable();
    if (ok || !mounted) return;
    ScaffoldMessenger.of(context)
        .showSnackBar(SnackBar(content: Text("App lock is ${on ? 'off' : 'still on'}: couldn't confirm it's you.")));
  }

  Future<void> _pickMorningTime(NotificationProvider n) async {
    final picked = await showTimePicker(
      context: context,
      initialTime: TimeOfDay(hour: n.morningMinutes ~/ 60, minute: n.morningMinutes % 60),
    );
    if (picked != null) await n.setMorningMinutes(picked.hour * 60 + picked.minute);
  }

  // Pages above the shell go first, so the sign-in screen isn't left under them.
  /// Connects a Google account in the browser (the app shell finishes it), or disconnects it.
  Future<void> _onGoogle() async {
    final auth = context.read<AuthProvider>();
    final messenger = ScaffoldMessenger.of(context);
    final email = auth.googleEmail;
    if (email != null) {
      final off = await showDialog<bool>(
        context: context,
        builder: (ctx) => AlertDialog(
          title: const Text('Google sign-in'),
          content: Text(email),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
            TextButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Disconnect')),
          ],
        ),
      );
      if (off != true || !mounted) return;
    }
    setState(() => _googleBusy = true);
    try {
      await (email != null ? auth.disconnectGoogle() : auth.startConnectingGoogle());
    } on ApiException catch (e) {
      messenger.showSnackBar(SnackBar(content: Text(e.message)));
    } finally {
      if (mounted) setState(() => _googleBusy = false);
    }
  }

  void _signOut() {
    final auth = context.read<AuthProvider>();
    Navigator.of(context).popUntil((r) => r.isFirst);
    auth.logout();
  }

  Future<void> _signOutEverywhere() async {
    final auth = context.read<AuthProvider>();
    final messenger = ScaffoldMessenger.of(context);
    final navigator = Navigator.of(context);
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Sign out everywhere?'),
        content: const Text('Every phone and browser signed in to your account is signed out, including this one. '
            "You'll need to sign in again."),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Sign out everywhere')),
        ],
      ),
    );
    if (confirmed != true) return;
    final problem = await auth.logoutEverywhere();
    if (problem != null) {
      messenger.showSnackBar(SnackBar(content: Text(problem)));
    } else if (navigator.mounted) {
      navigator.popUntil((r) => r.isFirst);
    }
  }

  @override
  Widget build(BuildContext context) {
    final (hasPassword, canConnectGoogle, googleEmail) =
        context.select<AuthProvider, (bool, bool, String?)>((a) => (a.hasPassword, a.canConnectGoogle, a.googleEmail));
    final p = context.palette;
    final theme = context.watch<ThemeProvider>();
    final lock = context.watch<AppLockProvider>();
    final updates = context.watch<UpdateProvider?>();
    final notify = context.watch<NotificationProvider?>();
    final user = context.watch<AuthProvider>().user;
    final name = _social?.profile?.name ?? '${user?['name'] ?? ''}'.trim(), email = '${user?['email'] ?? ''}'.trim();
    final updateReady = updates?.status == UpdateStatus.available;

    return SubPage(
      title: 'Settings',
      child: ListView(
        padding: EdgeInsets.fromLTRB(16, 8, 16, 24 + MediaQuery.paddingOf(context).bottom),
        children: [
          if (name.isNotEmpty || email.isNotEmpty)
            Padding(padding: const EdgeInsets.only(bottom: 20), child: _Profile(name: name, email: email, requests: _social?.requests.length ?? 0, onTap: _openProfile)),
          AcctSection(
            title: 'Money',
            child: AcctInset(children: [
              _Row(
                key: const ValueKey('settings-salary'),
                icon: Icons.payments_outlined,
                label: 'Salary schedule',
                onTap: () => showModalBottomSheet<void>(
                  context: context,
                  isScrollControlled: true,
                  backgroundColor: Colors.transparent,
                  builder: (_) => const SalarySafelineModal(),
                ),
              ),
              _Row(
                key: const ValueKey('settings-assistant'),
                icon: Icons.auto_awesome_outlined,
                label: 'Assistant',
                onTap: () => _push(const SubPage(title: 'AI assistant', child: AssistantScreen())),
              ),
              // Bank SMS capture setup (Android). Its inbox is the Detected tab.
              if (CaptureService.instance.isSupported)
                _Row(
                  key: const ValueKey('settings-smsCapture'),
                  icon: Icons.sms_outlined,
                  label: 'Bank SMS',
                  onTap: () => _push(const SmsCaptureScreen()),
                ),
              if (_gmail?['available'] == true || _gmail?['connected'] == true)
                _Row(
                  key: const ValueKey('settings-gmail'),
                  icon: Icons.mail_outline,
                  label: 'Bank emails',
                  value: _gmail!['needsReconnect'] == true
                      ? 'Reconnect'
                      : _gmail!['connected'] == true
                      ? 'On'
                      : 'Off',
                  valueColor: _gmail!['needsReconnect'] == true ? p.warnInk : null,
                  onTap: _gmailBusy ? null : _onGmail,
                ),
            ]),
          ),
          AcctSection(
            title: 'Appearance',
            child: AcctInset(children: [
              _Row(
                icon: Icons.brightness_6_outlined,
                label: 'Theme',
                trailing: CycleButton<ThemeMode>(
                  key: const ValueKey('settings-theme'),
                  label: 'Theme',
                  options: const [
                    (ThemeMode.system, 'System'),
                    (ThemeMode.light, 'Light'),
                    (ThemeMode.dark, 'Dark'),
                  ],
                  value: theme.themeMode,
                  onChanged: theme.setTheme,
                ),
              ),
              _AccentRow(value: theme.accent, onChanged: theme.setAccent),
            ]),
          ),
          AcctSection(
            title: 'Security',
            child: AcctInset(children: [
              _SwitchRow(
                switchKey: const ValueKey('app-lock-switch'),
                icon: Icons.lock_outline,
                label: 'App lock',
                caption: lock.isAvailable ? null : 'No screen lock on this phone',
                value: lock.isEnabled,
                onChanged: !lock.isAvailable || lock.isAuthenticating ? null : (on) => _setLock(lock, on),
              ),
              if (lock.isEnabled)
                _Row(
                  icon: Icons.timer_outlined,
                  label: 'Lock',
                  trailing: CycleButton<LockAfter>(
                    key: const ValueKey('app-lock-after'),
                    label: 'Lock',
                    options: [for (final o in LockAfter.values) (o, o.label)],
                    value: lock.lockAfter,
                    onChanged: lock.setLockAfter,
                  ),
                ),
            ]),
          ),
          if (notify != null && notify.isSupported)
            AcctSection(
              title: 'Notifications',
              child: AcctInset(children: [
                if (!notify.systemAllowed)
                  _Row(
                    key: const ValueKey('notify-allow'),
                    icon: Icons.notifications_off_outlined,
                    color: p.warnInk,
                    label: 'Allow notifications',
                    onTap: notify.requestPermission,
                  ),
                _SwitchRow(
                  switchKey: const ValueKey('notify-morning'),
                  icon: Icons.wb_sunny_outlined,
                  label: 'Morning summary',
                  value: notify.morningOn,
                  onChanged: notify.setMorning,
                ),
                if (notify.morningOn)
                  _Row(
                    key: const ValueKey('notify-time'),
                    icon: Icons.schedule_outlined,
                    label: 'Summary time',
                    value: TimeOfDay(hour: notify.morningMinutes ~/ 60, minute: notify.morningMinutes % 60).format(context),
                    onTap: () => _pickMorningTime(notify),
                  ),
                _SwitchRow(
                  switchKey: const ValueKey('notify-bills'),
                  icon: Icons.receipt_long_outlined,
                  label: 'Bill reminders',
                  value: notify.billsOn,
                  onChanged: notify.setBills,
                ),
                _SwitchRow(
                  switchKey: const ValueKey('notify-salary'),
                  icon: Icons.payments_outlined,
                  label: 'Salary reminders',
                  value: notify.salaryOn,
                  onChanged: notify.setSalary,
                ),
              ]),
            ),
          if (isTestBuild || (updates != null && updates.isSupported && updates.installed != null))
            AcctSection(
              title: 'App',
              child: AcctInset(children: [
                if (updates != null && updates.isSupported && updates.installed != null)
                  _Row(
                    key: const ValueKey('settings-updates'),
                    icon: Icons.system_update_outlined,
                    label: 'App updates',
                    value: updateReady ? 'New version' : updates.installed!.versionName,
                    valueColor: updateReady ? p.accent : null,
                    onTap: () => AppUpdateSheet.show(context),
                  ),
                if (isTestBuild)
                  _Row(
                    key: const ValueKey('settings-server'),
                    icon: Icons.settings_ethernet,
                    label: 'Server settings',
                    onTap: () => showDialog<void>(context: context, builder: (_) => const ServerSettingsDialog()),
                  ),
              ]),
            ),
          AcctSection(
            title: 'About',
            foot: legalNotice,
            child: AcctInset(children: [
              for (final (doc, icon) in const [
                (LegalDoc.terms, Icons.description_outlined),
                (LegalDoc.privacy, Icons.privacy_tip_outlined),
              ])
                _Row(
                  key: ValueKey('settings-${doc.name}'),
                  icon: icon,
                  label: doc.title,
                  onTap: () => LegalScreen.open(context, doc),
                ),
            ]),
          ),
          AcctSection(
            title: 'Account',
            child: AcctInset(children: [
              if (context.select<AuthProvider, bool>((a) => a.user?['emailVerified'] == false))
                _Row(
                  key: const ValueKey('settings-confirmEmail'),
                  icon: Icons.mark_email_unread_outlined,
                  label: 'Confirm email',
                  onTap: () => _push(const AccountSecurityScreen(AccountChange.confirmEmail)),
                ),
              if (hasPassword)
                _Row(
                  key: const ValueKey('settings-changeEmail'),
                  icon: Icons.mail_outline,
                  label: 'Change email',
                  onTap: () => _push(const AccountSecurityScreen(AccountChange.email)),
                ),
              _Row(
                key: const ValueKey('settings-changePassword'),
                icon: Icons.password_outlined,
                label: hasPassword ? 'Change password' : 'Set password',
                onTap: () => _push(const AccountSecurityScreen(AccountChange.password)),
              ),
              if (canConnectGoogle || googleEmail != null)
                _Row(
                  key: const ValueKey('settings-google'),
                  icon: Icons.account_circle_outlined,
                  label: 'Google sign-in',
                  value: googleEmail != null ? 'On' : 'Off',
                  onTap: _googleBusy ? null : _onGoogle,
                ),
              _Row(
                key: const ValueKey('settings-signOutEverywhere'),
                icon: Icons.phonelink_erase_outlined,
                label: 'Sign out everywhere',
                chevron: false,
                onTap: _signOutEverywhere,
              ),
              _Row(
                key: const ValueKey('settings-signOut'),
                icon: Icons.logout,
                label: 'Sign out',
                color: p.badInk,
                chevron: false,
                onTap: _signOut,
              ),
            ]),
          ),
        ],
      ),
    );
  }
}

/// Who is signed in; opens the profile, with new follow requests counted.
class _Profile extends StatelessWidget {
  const _Profile({required this.name, required this.email, required this.requests, required this.onTap});
  final String name;
  final String email;
  final int requests;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    final title = name.isEmpty ? email : name;
    return AcctInset(children: [
      InkWell(
        key: const ValueKey('settings-user'),
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.all(14),
          child: Row(children: [
            ExcludeSemantics(
              child: CircleAvatar(
                radius: 24,
                backgroundColor: p.accent.withValues(alpha: 0.14),
                child: Text(title.characters.first.toUpperCase(),
                    textScaler: TextScaler.noScaling,
                    style: AppTypography.inter(fontSize: 20, fontWeight: FontWeight.w700, color: p.accent)),
              ),
            ),
            const SizedBox(width: 14),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(title,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: AppTypography.inter(fontSize: 17, fontWeight: FontWeight.w600, color: p.text)),
                if (name.isNotEmpty && email.isNotEmpty) ...[
                  const SizedBox(height: 2),
                  Text(email,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: AppTypography.inter(fontSize: 13, color: p.textMuted)),
                ],
              ]),
            ),
            if (requests > 0) ...[const SizedBox(width: 12), AcctTag('$requests new')],
            const SizedBox(width: 12),
            Text('›', semanticsLabel: '', style: TextStyle(fontSize: 18, height: 1, color: p.textMuted)),
          ]),
        ),
      ),
    ]);
  }
}

/// One settings row: icon tile, label, then a [value] with "›", or a control.
class _Row extends StatelessWidget {
  const _Row({
    super.key,
    required this.icon,
    required this.label,
    this.caption,
    this.value,
    this.valueColor,
    this.color,
    this.trailing,
    this.chevron = true,
    this.onTap,
  });

  final IconData icon;
  final String label;
  final String? caption;
  final String? value;
  final Color? valueColor;

  /// Tints the icon and label (a warning, or signing out).
  final Color? color;
  final Widget? trailing;
  final bool chevron;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    return InkWell(
      onTap: onTap,
      child: ConstrainedBox(
        constraints: const BoxConstraints(minHeight: 56),
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 6),
          child: Row(children: [
            Container(
              width: 32,
              height: 32,
              alignment: Alignment.center,
              decoration: BoxDecoration(
                color: color?.withValues(alpha: 0.12) ?? p.surfaceSubtle,
                borderRadius: BorderRadius.circular(9),
              ),
              child: Icon(icon, size: 18, color: color ?? p.textSecondary),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
                Text(label, style: AppTypography.inter(fontSize: 15, fontWeight: FontWeight.w500, color: color ?? p.text)),
                if (caption != null) Text(caption!, style: AppTypography.inter(fontSize: 12, height: 1.5, color: p.textMuted)),
              ]),
            ),
            const SizedBox(width: 12),
            if (trailing != null)
              trailing!
            else ...[
              if (value != null)
                Text(value!, style: AppTypography.inter(fontSize: 14, fontWeight: FontWeight.w500, color: valueColor ?? p.textMuted)),
              if (chevron && onTap != null) ...[
                const SizedBox(width: 12),
                Text('›', semanticsLabel: '', style: TextStyle(fontSize: 18, height: 1, color: p.textMuted)),
              ],
            ],
          ]),
        ),
      ),
    );
  }
}

/// A [_Row] with a switch; the whole row toggles it.
class _SwitchRow extends StatelessWidget {
  const _SwitchRow({
    required this.switchKey,
    required this.icon,
    required this.label,
    this.caption,
    required this.value,
    required this.onChanged,
  });

  final Key switchKey;
  final IconData icon;
  final String label;
  final String? caption;
  final bool value;
  final ValueChanged<bool>? onChanged;

  @override
  Widget build(BuildContext context) => MergeSemantics(
        child: _Row(
          icon: icon,
          label: label,
          caption: caption,
          onTap: onChanged == null ? null : () => onChanged!(!value),
          trailing: Switch(key: switchKey, value: value, onChanged: onChanged),
        ),
      );
}

/// The accent's name, and under it a dot for each one to pick.
class _AccentRow extends StatelessWidget {
  const _AccentRow({required this.value, required this.onChanged});

  final AppAccent value;
  final ValueChanged<AppAccent> onChanged;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    return Column(children: [
      _Row(icon: Icons.palette_outlined, label: 'Accent', value: value.label),
      Padding(
        padding: const EdgeInsets.only(bottom: 8),
        child: Row(children: [
          for (final a in AppAccent.values)
            Expanded(
              child: Semantics(
                button: true,
                inMutuallyExclusiveGroup: true,
                checked: a == value,
                label: a.label,
                child: InkResponse(
                  key: ValueKey('accent-${a.name}'),
                  onTap: () => onChanged(a),
                  child: SizedBox(
                    height: 48,
                    child: Center(
                      child: Container(
                        width: 34,
                        height: 34,
                        padding: const EdgeInsets.all(4),
                        decoration: BoxDecoration(
                          shape: BoxShape.circle,
                          border: Border.all(color: a == value ? p.text : Colors.transparent, width: 2),
                        ),
                        child: _dot(context, a),
                      ),
                    ),
                  ),
                ),
              ),
            ),
        ]),
      ),
    ]);
  }

  Widget _dot(BuildContext context, AppAccent a) {
    final p = context.palette;
    return DecoratedBox(
      decoration: BoxDecoration(
        shape: BoxShape.circle,
        color: a == AppAccent.device ? p.surfaceSubtle : a.color(Theme.of(context).brightness),
        gradient: a == AppAccent.mono
            ? const LinearGradient(
                begin: Alignment.topLeft,
                end: Alignment.bottomRight,
                colors: [AppTokens.lightBrand, AppTokens.lightBrand, Colors.white, Colors.white],
                stops: [0, 0.5, 0.5, 1],
              )
            : null,
        border: a == AppAccent.mono || a == AppAccent.device ? Border.all(color: p.borderStrong) : null,
      ),
      child: a == AppAccent.device ? Icon(Icons.smartphone, size: 13, color: p.textSecondary) : null,
    );
  }
}
