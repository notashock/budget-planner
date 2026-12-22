import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../modals/card_modals.dart';
import '../providers/update_provider.dart';
import '../theme/app_palette.dart';
import '../theme/app_typography.dart';
import 'form_rows.dart';

/// App updates: this version, "Update automatically", test builds, and a
/// manual check / install with download progress.
class AppUpdateSheet extends StatefulWidget {
  const AppUpdateSheet({super.key});

  static Future<void> show(BuildContext context) => showModalBottomSheet(
        context: context,
        isScrollControlled: true,
        backgroundColor: Colors.transparent,
        builder: (_) => const AppUpdateSheet(),
      );

  @override
  State<AppUpdateSheet> createState() => _AppUpdateSheetState();
}

class _AppUpdateSheetState extends State<AppUpdateSheet> with WidgetsBindingObserver {
  bool _canInstall = true;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _refreshPermission();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  // Back from Android's "Install unknown apps" screen.
  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) _refreshPermission();
  }

  Future<void> _refreshPermission() async {
    final updates = context.read<UpdateProvider>();
    if (!updates.isSupported) return;
    final ok = await updates.canInstall();
    if (mounted && ok != _canInstall) setState(() => _canInstall = ok);
  }

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    final u = context.watch<UpdateProvider>();
    final app = u.installed;

    if (!u.isSupported || app == null) {
      return AppSheet(title: 'App updates', closeLabel: 'Done', children: [
        Text('In-app updates are available in the Android app.',
            style: AppTypography.inter(fontSize: 14, color: p.textMuted)),
      ]);
    }

    final release = u.available;
    final (String statusText, Color statusColor) = switch (u.status) {
      UpdateStatus.idle => ('Not checked yet', p.textMuted),
      UpdateStatus.checking => ('Checking...', p.textMuted),
      UpdateStatus.upToDate => ("You're on the latest version", p.textMuted),
      UpdateStatus.available => ('Version ${release?.version} is available', p.accent),
      UpdateStatus.downloading => ('Downloading ${(u.progress * 100).floor()}%', p.text),
      UpdateStatus.installing => ('Opening the installer...', p.text),
      UpdateStatus.failed => (u.error ?? 'Something went wrong', p.badInk),
    };

    final (String buttonLabel, VoidCallback? onPressed) = switch (u.status) {
      UpdateStatus.available => (
          'Update to ${release?.version}${_size(release?.apkBytes)}',
          () async {
            if (!_canInstall) return u.openInstallSettings();
            await u.downloadAndInstall();
          },
        ),
      UpdateStatus.checking || UpdateStatus.downloading || UpdateStatus.installing => ('Please wait', null),
      _ => ('Check for updates', () => u.check()),
    };

    return AppSheet(title: 'App updates', closeLabel: 'Done', children: [
      FormGroup(children: [
        FormRow(
          label: 'Version',
          child: Text('${app.versionName} (build ${app.build})',
              style: AppTypography.inter(fontSize: 16, color: p.textSecondary)),
        ),
      ]),
      const SizedBox(height: 16),
      FormGroup(
        footer: u.autoUpdate
            ? 'Checks a few times a day when you open the app, downloads a newer build and installs it.'
            : 'Off: check and install from here when you like.',
        children: [
          FormRow(
            label: 'Update automatically',
            labelWidth: 200,
            child: Switch(
              key: const ValueKey('update-auto'),
              value: u.autoUpdate,
              onChanged: (on) async {
                await u.setAutoUpdate(on);
                if (on && !_canInstall) await u.openInstallSettings();
              },
            ),
          ),
          FormRow(
            label: 'Include test builds',
            labelWidth: 200,
            child: Switch(
              key: const ValueKey('update-tests'),
              value: u.includeTests,
              onChanged: u.busy ? null : u.setIncludeTests,
            ),
          ),
        ],
      ),
      if (!_canInstall) ...[
        const SizedBox(height: 16),
        FormGroup(
          footer: 'Android asks once to let Budget Planner install its own updates.',
          children: [
            ListTile(
              key: const ValueKey('update-allow'),
              leading: Icon(Icons.shield_outlined, color: p.warnInk),
              title: Text('Allow installs from this app', style: AppTypography.inter(fontSize: 16, color: p.text)),
              trailing: Icon(Icons.chevron_right, color: p.textMuted),
              onTap: u.openInstallSettings,
            ),
          ],
        ),
      ],
      const SizedBox(height: 16),
      Text(statusText,
          key: const ValueKey('update-status'),
          style: AppTypography.inter(fontSize: 14, fontWeight: FontWeight.w600, color: statusColor)),
      if (u.status == UpdateStatus.downloading) ...[
        const SizedBox(height: 8),
        ClipRRect(
          borderRadius: BorderRadius.circular(3),
          child: LinearProgressIndicator(value: u.progress, minHeight: 6, color: p.accent, backgroundColor: p.surfaceSubtle),
        ),
      ],
      const SizedBox(height: 12),
      ElevatedButton(key: const ValueKey('update-action'), onPressed: onPressed, child: Text(buttonLabel)),
      const SizedBox(height: 10),
      Text(
        "Android confirms the first update with one tap. On Android 12 and newer, later updates "
        "usually install without asking, and the app closes while it updates.",
        style: AppTypography.inter(fontSize: 12, height: 1.35, color: p.textMuted),
      ),
    ]);
  }

  static String _size(int? bytes) => bytes == null || bytes <= 0 ? '' : ' (${(bytes / 1048576).toStringAsFixed(0)} MB)';
}
