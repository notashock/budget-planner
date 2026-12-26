import 'package:flutter/material.dart';

import '../models/transaction.dart';
import '../theme/app_palette.dart';
import '../theme/app_typography.dart';

/// A small tag beside a row's title.
class RowTag extends StatelessWidget {
  const RowTag(this.text, {super.key, this.ink, this.fill});

  /// On a closed card: its amount is net of refunds, which it opens to.
  static RowTag? refunds(List<Transaction> refunds) => refunds.isEmpty
      ? null
      : RowTag(refunds.length == 1 ? '1 refund' : '${refunds.length} refunds');

  final String text;
  final Color? ink, fill;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 1),
      decoration: BoxDecoration(color: fill ?? p.surfaceSubtle, borderRadius: BorderRadius.circular(4)),
      child: Text(text,
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
          style: AppTypography.inter(fontSize: 11, fontWeight: FontWeight.w600, height: 1.3, color: ink ?? p.textMuted)),
    );
  }
}
