import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../modals/card_modals.dart';
import '../providers/notification_provider.dart';
import '../theme/app_palette.dart';
import '../theme/app_typography.dart';
import 'form_rows.dart';

/// You > Notifications: the morning summary (and its time) and bill reminders.
class NotificationSettingsSheet extends StatefulWidget {
  const NotificationSettingsSheet({super.key});

  static Future<void> show(BuildContext context) => showModalBottomSheet(
        context: context,
        isScrollControlled: true,
        backgroundColor: Colors.transparent,
        builder: (_) => const NotificationSettingsSheet(),
      );

  @override
  State<NotificationSettingsSheet> createState() => _NotificationSettingsSheetState();
}

class _NotificationSettingsSheetState extends State<NotificationSettingsSheet> {
  @override
  void initState() {
    super.initState();
    context.read<NotificationProvider>().refreshSystemAllowed();
  }

  static String _time(BuildContext context, int minutes) =>
      TimeOfDay(hour: minutes ~/ 60, minute: minutes % 60).format(context);

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    final n = context.watch<NotificationProvider>();

    if (!n.isSupported) {
      return AppSheet(title: 'Notifications', closeLabel: 'Done', children: [
        Text('Notifications are available in the Android app.', style: AppTypography.inter(fontSize: 14, color: p.textMuted)),
      ]);
    }

    return AppSheet(title: 'Notifications', closeLabel: 'Done', children: [
      if (!n.systemAllowed) ...[
        FormGroup(
          footer: 'Android is blocking notifications from Budget Planner.',
          children: [
            ListTile(
              key: const ValueKey('notify-allow'),
              leading: Icon(Icons.notifications_off_outlined, color: p.warnInk),
              title: Text('Allow notifications', style: AppTypography.inter(fontSize: 16, color: p.text)),
              trailing: Icon(Icons.chevron_right, color: p.textMuted),
              onTap: n.requestPermission,
            ),
          ],
        ),
        const SizedBox(height: 16),
      ],
      FormGroup(
        footer: 'Safe to spend today and the bills due in the next 3 days.',
        children: [
          FormRow(
            label: 'Morning summary',
            labelWidth: 200,
            child: Switch(key: const ValueKey('notify-morning'), value: n.morningOn, onChanged: n.setMorning),
          ),
          if (n.morningOn)
            FormRow(
              label: 'Time',
              labelWidth: 200,
              child: TextButton(
                key: const ValueKey('notify-time'),
                onPressed: () async {
                  final picked = await showTimePicker(
                    context: context,
                    initialTime: TimeOfDay(hour: n.morningMinutes ~/ 60, minute: n.morningMinutes % 60),
                  );
                  if (picked != null) await n.setMorningMinutes(picked.hour * 60 + picked.minute);
                },
                child: Text(_time(context, n.morningMinutes)),
              ),
            ),
        ],
      ),
      const SizedBox(height: 16),
      FormGroup(
        footer: 'At 7 PM the evening before a planned bill is due.',
        children: [
          FormRow(
            label: 'Bill reminders',
            labelWidth: 200,
            child: Switch(key: const ValueKey('notify-bills'), value: n.billsOn, onChanged: n.setBills),
          ),
        ],
      ),
      const SizedBox(height: 12),
      Text(
        'Set on this phone from your plan each time the app syncs, so open the app now and then to keep the numbers fresh. '
        'Amounts stay hidden on the lock screen.',
        style: AppTypography.inter(fontSize: 12, height: 1.35, color: p.textMuted),
      ),
    ]);
  }
}
