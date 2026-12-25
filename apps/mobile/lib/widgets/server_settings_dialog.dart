import 'package:flutter/foundation.dart' show kReleaseMode;
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../providers/auth_provider.dart';
import '../services/storage_service.dart';

/// Whether the app may send the password and login to [url]. A released app uses https
/// only, because Android's block on plain http doesn't cover Dart's own network code.
/// http stays allowed for this device itself (USB testing).
bool isAllowedServer(String url, {bool release = kReleaseMode}) {
  final uri = Uri.tryParse(url.trim());
  if (uri == null || uri.host.isEmpty) return false;
  if (uri.scheme == 'https') return true;
  if (uri.scheme != 'http') return false;
  return !release || uri.host == '127.0.0.1' || uri.host == 'localhost';
}

class ServerSettingsDialog extends StatefulWidget {
  const ServerSettingsDialog({super.key});

  @override
  State<ServerSettingsDialog> createState() => _ServerSettingsDialogState();
}

class _ServerSettingsDialogState extends State<ServerSettingsDialog> {
  late TextEditingController _controller;
  bool _saving = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _controller = TextEditingController();
    _loadUrl();
  }

  Future<void> _loadUrl() async {
    final url = await StorageService.getBaseUrl();
    _controller.text = url;
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final isDark = theme.brightness == Brightness.dark;

    return AlertDialog(
      title: Text(
        'Server',
        style: TextStyle(
          fontSize: 16,
          fontWeight: FontWeight.w600,
          color: Theme.of(context).colorScheme.primary,
        ),
      ),
      content: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            'For USB testing, keep http://127.0.0.1:4000 (with adb reverse tcp:4000 tcp:4000).\nFor Wi-Fi testing, enter http://<PC_IP>:4000.',
            style: TextStyle(
              fontSize: 12,
              color: isDark ? Colors.grey[400] : Colors.grey[600],
            ),
          ),
          const SizedBox(height: 12),
          TextField(
            controller: _controller,
            decoration: InputDecoration(
              labelText: 'Server URL',
              errorText: _error,
              border: OutlineInputBorder(borderRadius: BorderRadius.circular(8)),
              isDense: true,
            ),
          ),
        ],
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: const Text('Cancel'),
        ),
        ElevatedButton(
          onPressed: _saving ? null : () async {
            if (!isAllowedServer(_controller.text)) {
              setState(() => _error = kReleaseMode ? 'Enter an https:// address' : 'Enter a full address');
              return;
            }
            setState(() => _saving = true);
            final navigator = Navigator.of(context);
            await context.read<AuthProvider>().updateServerHost(_controller.text.trim());
            if (mounted) navigator.pop();
          },
          child: _saving ? const SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2)) : const Text('Save & Reconnect'),
        ),
      ],
    );
  }
}
