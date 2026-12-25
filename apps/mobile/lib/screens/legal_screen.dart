import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart' show rootBundle;

import '../theme/app_palette.dart';
import '../theme/app_typography.dart';
import '../widgets/glass.dart';
import '../widgets/screen_header.dart';

/// The one-line notice on the start screens and in Settings (`notice` in assets/legal.json).
const legalNotice = 'Shows your spending. Not financial advice.';

enum LegalDoc {
  terms('Terms of use'),
  privacy('Privacy policy');

  const LegalDoc(this.title);
  final String title;
}

/// Terms of use or the privacy policy: the same text as web's /terms and /privacy.
class LegalScreen extends StatefulWidget {
  const LegalScreen(this.doc, {super.key});
  final LegalDoc doc;

  static Future<void> open(BuildContext context, LegalDoc doc) =>
      Navigator.of(context).push<void>(MaterialPageRoute(builder: (_) => LegalScreen(doc)));

  @override
  State<LegalScreen> createState() => _LegalScreenState();
}

class _LegalScreenState extends State<LegalScreen> {
  late final Future<Map<String, dynamic>> _legal =
      rootBundle.loadString('assets/legal.json').then((s) => jsonDecode(s) as Map<String, dynamic>);

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    return SubPage(
      title: widget.doc.title,
      child: FutureBuilder(
        future: _legal,
        builder: (context, snap) {
          final legal = snap.data;
          if (legal == null) return const SizedBox.shrink();
          final sections = (legal[widget.doc.name] as Map)['sections'] as List;
          return ListView(
            padding: EdgeInsets.fromLTRB(16, 8, 16, 24 + MediaQuery.paddingOf(context).bottom),
            children: [
              Text('Updated ${legal['updated']}', style: AppTypography.inter(fontSize: 12, color: p.textMuted)),
              const SizedBox(height: 12),
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
                decoration: BoxDecoration(color: p.glassFill, borderRadius: BorderRadius.circular(12)),
                child: Text(legalNotice,
                    textAlign: TextAlign.center,
                    style: AppTypography.inter(fontSize: 13, fontWeight: FontWeight.w600, color: p.text)),
              ),
              for (final s in sections.cast<Map>()) ...[
                Padding(
                  padding: const EdgeInsets.only(top: 24, bottom: 6),
                  child: Semantics(
                    header: true,
                    child: Text('${s['heading']}',
                        style: AppTypography.inter(fontSize: 16, fontWeight: FontWeight.w600, color: p.text)),
                  ),
                ),
                for (final text in s['body'] as List)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 8),
                    child: Text('$text', style: AppTypography.inter(fontSize: 15, height: 1.5, color: p.textSecondary)),
                  ),
              ],
            ],
          );
        },
      ),
    );
  }
}

/// "Terms · Privacy Policy" under the sign-in button.
class LegalLinks extends StatelessWidget {
  const LegalLinks({super.key, this.prefix = '', this.joiner = '·'});
  final String prefix;
  final String joiner;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    final plain = AppTypography.inter(fontSize: 12, color: p.textMuted);
    Widget link(String label, LegalDoc doc) => Semantics(
          link: true,
          child: InkWell(
            key: ValueKey('legal-${doc.name}'),
            onTap: () => LegalScreen.open(context, doc),
            child: SizedBox(
              height: 48,
              child: Center(
                widthFactor: 1,
                child: Text(label,
                    style: AppTypography.inter(fontSize: 12, color: p.textSecondary)
                        .copyWith(decoration: TextDecoration.underline)),
              ),
            ),
          ),
        );
    return FittedBox(
      fit: BoxFit.scaleDown,
      child: Row(mainAxisSize: MainAxisSize.min, children: [
        if (prefix.isNotEmpty) Text('$prefix ', style: plain),
        link('Terms', LegalDoc.terms),
        Text(' $joiner ', style: plain),
        link('Privacy Policy', LegalDoc.privacy),
      ]),
    );
  }
}

/// [legalNotice] as a quiet line under a start screen's button.
class LegalNotice extends StatelessWidget {
  const LegalNotice({super.key});

  @override
  Widget build(BuildContext context) => FittedBox(
        fit: BoxFit.scaleDown,
        child: Text(legalNotice, style: AppTypography.inter(fontSize: 12, color: context.palette.textMuted)),
      );
}
