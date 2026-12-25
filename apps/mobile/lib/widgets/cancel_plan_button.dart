import 'package:flutter/material.dart';

import '../theme/app_palette.dart';
import 'min_tap.dart';

/// The ✕ at the end of a planned row (Transactions and Plan's timeline).
class CancelPlanButton extends StatelessWidget {
  const CancelPlanButton({super.key, required this.name, required this.onPressed});

  final String name;
  final VoidCallback onPressed;

  @override
  Widget build(BuildContext context) => Tooltip(
        message: 'Cancel $name',
        child: InkWell(
          customBorder: const CircleBorder(),
          onTap: onPressed,
          child: MinTap(child: Icon(Icons.close, size: 17, color: context.palette.textMuted)),
        ),
      );
}
