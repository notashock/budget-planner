import 'package:flutter/material.dart';

import '../screens/settings_screen.dart';
import 'min_tap.dart';

/// The profile button in the dock's bubble on Plan: opens [SettingsScreen].
class ProfileButton extends StatelessWidget {
  const ProfileButton({super.key});

  @override
  Widget build(BuildContext context) {
    final brand = Theme.of(context).colorScheme.primary;
    return Semantics(
      button: true,
      label: 'Settings',
      excludeSemantics: true,
      onTap: () => SettingsScreen.open(context),
      child: MinTap(
        key: const ValueKey('dock-you'),
        child: Tooltip(
          message: 'Settings',
          child: InkWell(
            customBorder: const CircleBorder(),
            onTap: () => SettingsScreen.open(context),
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
