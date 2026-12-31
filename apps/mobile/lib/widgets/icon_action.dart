import 'package:flutter/material.dart';

import 'min_tap.dart';
import 'web_icons.dart';

/// Something to do to an open card (web's IconActions). Only the icon is drawn, small to look
/// at and full size to tap; [label] is its name for screen readers and on a long press.
class IconAction extends StatelessWidget {
  const IconAction({super.key, required this.label, required this.icon, required this.ink, required this.fill, required this.onPressed});
  final String label;
  final WebIconData icon;
  final Color ink;
  final Color fill;
  final VoidCallback? onPressed;

  @override
  Widget build(BuildContext context) => Tooltip(
        message: label,
        child: Semantics(
          button: true,
          enabled: onPressed != null,
          child: InkWell(
            customBorder: const CircleBorder(),
            onTap: onPressed,
            child: MinTap(
              child: Container(
                width: 36,
                height: 36,
                alignment: Alignment.center,
                decoration: BoxDecoration(shape: BoxShape.circle, color: fill),
                child: WebIcon(icon, size: 17, color: ink),
              ),
            ),
          ),
        ),
      );
}
