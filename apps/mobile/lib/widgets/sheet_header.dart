import 'package:flutter/material.dart';

import '../theme/app_palette.dart';
import '../theme/app_typography.dart';
import 'motion.dart';

/// The top row of every form sheet, as on web: Cancel on the left, the title
/// centred. Sheets that only show something pass [closeLabel] 'Done'.
class SheetHeader extends StatelessWidget {
  const SheetHeader({super.key, required this.title, this.closeLabel = 'Cancel', this.closeKey, this.onClose});
  final String title;
  final String closeLabel;
  final Key? closeKey;
  final VoidCallback? onClose;

  static const double _sideWidth = 72;

  @override
  Widget build(BuildContext context) {
    return Row(children: [
      SizedBox(
        width: _sideWidth,
        child: Align(
          alignment: Alignment.centerLeft,
          child: TextButton(
            key: closeKey,
            // maybePop goes through a sheet's discard guard
            onPressed: onClose ?? () => Navigator.maybePop(context),
            child: Text(closeLabel, maxLines: 1, softWrap: false),
          ),
        ),
      ),
      Expanded(
        child: Semantics(
          header: true,
          child: SwapLabel(
            child: Text(
            title,
            key: ValueKey(title),
            textAlign: TextAlign.center,
            maxLines: 2,
            overflow: TextOverflow.ellipsis,
            style: AppTypography.inter(fontSize: 16, fontWeight: FontWeight.w600, color: context.palette.text),
          )),
        ),
      ),
      const SizedBox(width: _sideWidth), // keeps the title centred
    ]);
  }
}

/// The small bar at the top of a sheet that says it can be pulled down.
class SheetGrabber extends StatelessWidget {
  const SheetGrabber({super.key});

  @override
  Widget build(BuildContext context) => Center(
        child: Container(
          width: 36,
          height: 5,
          decoration: BoxDecoration(color: context.palette.borderStrong, borderRadius: BorderRadius.circular(3)),
        ),
      );
}
