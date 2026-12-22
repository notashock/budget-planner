import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../modals/salary_safeline_modal.dart';
import '../providers/app_lock_provider.dart';
import '../providers/auth_provider.dart';
import '../providers/notification_provider.dart';
import '../providers/theme_provider.dart';
import '../providers/update_provider.dart';
import '../screens/assistant_screen.dart';
import '../screens/goals_screen.dart';
import '../screens/sms_capture_screen.dart';
import '../services/capture_service.dart';
import 'app_lock_settings_sheet.dart';
import 'app_update_sheet.dart';
import 'notification_settings_sheet.dart';
import 'min_tap.dart';
import 'server_settings_dialog.dart';
import 'tab_states.dart';
import 'screen_header.dart';

/// The profile button at the top right of Accounts, beside +: opens [YouSheet].
class ProfileButton extends StatelessWidget {
  const ProfileButton({super.key});

  @override
  Widget build(BuildContext context) {
    final brand = Theme.of(context).colorScheme.primary;
    return Semantics(
      button: true,
      label: 'Account Settings',
      excludeSemantics: true,
      onTap: () => YouSheet.show(context),
      child: MinTap(
        key: const ValueKey('dock-you'),
        child: Tooltip(
          message: 'You',
          child: InkWell(
            customBorder: const CircleBorder(),
            onTap: () => YouSheet.show(context),
            child: Padding(
              padding: const EdgeInsets.all(3),
              child: CircleAvatar(
                radius: 15,
                backgroundColor: brand.withValues(alpha: 0.14),
                child: Icon(Icons.person_outline, size: 18, color: brand),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// The "You" sheet from the profile button (Apple-style plan §2.1, owner's
/// answer 1): goals, salary schedule, the assistant, appearance, app lock,
/// server and sign-out.
class YouSheet extends StatelessWidget {
  const YouSheet({super.key});

  static Future<void> show(BuildContext context) => showModalBottomSheet<void>(
        context: context,
        showDragHandle: true,
        isScrollControlled: true,
        builder: (_) => const YouSheet(),
      );

  static Future<void> _signOutEverywhere(BuildContext shell) async {
    final auth = shell.read<AuthProvider>();
    final messenger = ScaffoldMessenger.maybeOf(shell);
    final confirmed = await showDialog<bool>(
      context: shell,
      builder: (ctx) => AlertDialog(
        title: const Text('Sign out everywhere?'),
        content: const Text('Every phone and browser signed in to your account is signed out, including this one. '
            "You'll need your email and password to sign back in."),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Sign out everywhere')),
        ],
      ),
    );
    if (confirmed != true) return;
    final problem = await auth.logoutEverywhere();
    if (problem != null) messenger?.showSnackBar(SnackBar(content: Text(problem)));
  }

  @override
  Widget build(BuildContext context) {
    final theme = context.watch<ThemeProvider>();
    final lockOn = context.watch<AppLockProvider>().isEnabled;
    final updates = context.watch<UpdateProvider?>();
    final notifications = context.watch<NotificationProvider?>();
    final user = context.watch<AuthProvider>().user;
    final name = '${user?['name'] ?? ''}'.trim(), email = '${user?['email'] ?? ''}'.trim();
    final (themeIcon, themeLabel) = switch (theme.themeMode) {
      ThemeMode.light => (Icons.light_mode_outlined, 'Light'),
      ThemeMode.dark => (Icons.dark_mode_outlined, 'Dark'),
      ThemeMode.system => (Icons.brightness_auto_outlined, 'System'),
    };

    // Closes this sheet first, then opens what the row leads to from the shell.
    void then(void Function(BuildContext shell) open) {
      final nav = Navigator.of(context);
      final shell = nav.context;
      nav.pop();
      open(shell);
    }

    Widget row(String key, IconData icon, String label, VoidCallback onTap, {String? value, Color? color}) => ListTile(
          key: ValueKey('you-$key'),
          leading: Icon(icon, color: color),
          title: Text(label, style: TextStyle(color: color)),
          trailing: value == null ? null : Text(value),
          onTap: onTap,
        );

    return SafeArea(
      child: SingleChildScrollView(
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          // Web's YouMenu header: who is signed in.
          if (name.isNotEmpty || email.isNotEmpty)
            ListTile(
              key: const ValueKey('you-user'),
              title: Text(name.isEmpty ? email : name, style: const TextStyle(fontWeight: FontWeight.w600)),
              subtitle: name.isEmpty || email.isEmpty ? null : Text(email),
            ),
          row('goals', Icons.track_changes_outlined, 'Goals', () => then((c) => Navigator.of(c).push(MaterialPageRoute(
                builder: (_) => const SubPage(
                  title: 'Goals',
                  actions: [GoalsHeaderActions()],
                  child: TabStates(child: GoalsScreen()),
                ),
              )))),
          row('salary', Icons.payments_outlined, 'Salary schedule', () => then((c) => showModalBottomSheet(
                context: c,
                isScrollControlled: true,
                backgroundColor: Colors.transparent,
                builder: (_) => const SalarySafelineModal(),
              ))),
          row('assistant', Icons.auto_awesome_outlined, 'Assistant', () => then((c) => Navigator.of(c).push(MaterialPageRoute(
                builder: (_) => const SubPage(title: 'AI assistant', child: AssistantScreen()),
              )))),
          // Bank SMS capture setup (Android). Its inbox is the Detected tab.
          if (CaptureService.instance.isSupported)
            row('smsCapture', Icons.sms_outlined, 'Bank SMS', () => then((c) => Navigator.of(c).push(MaterialPageRoute(
                  builder: (_) => const SmsCaptureScreen(),
                )))),
          const Divider(height: 1),
          row('theme', themeIcon, 'Appearance', theme.cycleTheme, value: themeLabel),
          row('deviceColors', Icons.palette_outlined, 'Device colours', () => theme.setDeviceColors(!theme.deviceColors),
              value: theme.deviceColors ? 'On' : 'Off'),
          row('appLock', lockOn ? Icons.lock : Icons.lock_open_outlined, 'App lock',
              () => then((c) => AppLockSettingsSheet.show(c)), value: lockOn ? 'On' : 'Off'),
          if (notifications != null && notifications.isSupported)
            row('notifications', Icons.notifications_outlined, 'Notifications',
                () => then((c) => NotificationSettingsSheet.show(c)),
                value: notifications.morningOn || notifications.billsOn ? 'On' : 'Off'),
          if (updates != null && updates.isSupported && updates.installed != null)
            row('updates', Icons.system_update_outlined, 'App updates', () => then((c) => AppUpdateSheet.show(c)),
                value: updates.status == UpdateStatus.available
                    ? 'New version'
                    : (updates.autoUpdate ? 'Auto' : 'Manual')),
          // A developer tool; on a released app the sign-in screen's Advanced has it
          if (!kReleaseMode)
            row('server', Icons.settings_ethernet, 'Server settings',
              () => then((c) => showDialog(context: c, builder: (_) => const ServerSettingsDialog()))),
          const Divider(height: 1),
          row('signOutEverywhere', Icons.phonelink_erase_outlined, 'Sign out everywhere', () => then(_signOutEverywhere)),
          row('signOut', Icons.logout, 'Sign out', () {
            final auth = context.read<AuthProvider>();
            Navigator.of(context).pop();
            auth.logout();
          }, color: Theme.of(context).colorScheme.error),
        ]),
      ),
    );
  }
}
