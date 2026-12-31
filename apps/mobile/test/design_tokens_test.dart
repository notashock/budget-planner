import 'dart:convert';
import 'dart:io';

import 'package:budget_mobile/theme/app_accent.dart';
import 'package:budget_mobile/theme/app_colors.dart';
import 'package:budget_mobile/theme/app_palette.dart';
import 'package:budget_mobile/theme/app_theme.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

/// Mobile and web share one set of design tokens: packages/tokens/tokens.json.
/// The palette must match it, and the generated web CSS must carry the same
/// values (run `npm run tokens` after editing the JSON).
void main() {
  final json = jsonDecode(File('../../packages/tokens/tokens.json').readAsStringSync()) as Map<String, dynamic>;
  final css = File('../web/src/styles/tokens.css').readAsStringSync();

  Color parse(String v) {
    final hex = RegExp(r'^#([0-9a-fA-F]{6})$').firstMatch(v);
    if (hex != null) return Color(0xFF000000 | int.parse(hex.group(1)!, radix: 16));
    final rgba = RegExp(r'^rgba\((\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)$').firstMatch(v)!;
    final a = (double.parse(rgba.group(4)!) * 255).round();
    return Color.fromARGB(a, int.parse(rgba.group(1)!), int.parse(rgba.group(2)!), int.parse(rgba.group(3)!));
  }

  Map<String, Color> fields(AppPalette p) => {
        'bg': p.bg,
        'surface': p.surface,
        'surface-subtle': p.surfaceSubtle,
        'surface-hover': p.surfaceHover,
        'border': p.border,
        'border-subtle': p.borderSubtle,
        'border-strong': p.borderStrong,
        'text': p.text,
        'text-secondary': p.textSecondary,
        'text-muted': p.textMuted,
        'brand': p.accent,
        'good': p.good,
        'good-subtle': p.goodSubtle,
        'good-ink': p.goodInk,
        'bad': p.bad,
        'bad-subtle': p.badSubtle,
        'bad-ink': p.badInk,
        'warn': p.warn,
        'warn-subtle': p.warnSubtle,
        'warn-ink': p.warnInk,
        'indigo': p.indigo,
        'goal': p.goal,
        'cat-cyan': p.cyan,
      };

  for (final (name, palette) in [('light', AppPalette.light), ('dark', AppPalette.dark)]) {
    test('$name palette matches tokens.json', () {
      final source = (json['color'] as Map<String, dynamic>)[name] as Map<String, dynamic>;
      fields(palette).forEach((token, mobile) {
        expect(source.containsKey(token), isTrue, reason: '$token missing from tokens.json $name');
        expect(mobile.toARGB32(), parse(source[token] as String).toARGB32(), reason: '$token ($name)');
      });
    });

    test('web tokens.css carries the same $name values', () {
      final source = (json['color'] as Map<String, dynamic>)[name] as Map<String, dynamic>;
      final selector = name == 'light' ? ':root {' : '[data-theme="dark"] {';
      final start = css.indexOf(selector);
      expect(start, isNonNegative);
      final body = css.substring(start, css.indexOf('}', start));
      for (final token in fields(palette).keys) {
        expect(body, contains('--$token: ${source[token]};'), reason: 'run `npm run tokens`');
      }
    });
  }

  test('the isDark constants equal the palette', () {
    expect(
      [AppColors.lightBg, AppColors.lightSurface, AppColors.lightSurfaceSubtle, AppColors.lightBorder, AppColors.lightText, AppColors.lightTextMuted],
      [AppPalette.light.bg, AppPalette.light.surface, AppPalette.light.surfaceSubtle, AppPalette.light.border, AppPalette.light.text, AppPalette.light.textMuted],
    );
    expect(
      [AppColors.darkBg, AppColors.darkSurface, AppColors.darkSurfaceSubtle, AppColors.darkBorder, AppColors.darkText, AppColors.darkTextMuted],
      [AppPalette.dark.bg, AppPalette.dark.surface, AppPalette.dark.surfaceSubtle, AppPalette.dark.border, AppPalette.dark.text, AppPalette.dark.textMuted],
    );
  });

  test('themes carry the palette for their brightness; a device accent changes only the accent', () {
    expect(AppTheme.lightTheme.extension<AppPalette>()!.bad, AppPalette.light.bad);
    expect(AppTheme.darkTheme.extension<AppPalette>()!.bad, AppPalette.dark.bad);
    expect(AppTheme.darkTheme.colorScheme.error, AppPalette.dark.bad);

    final tinted = AppTheme.build(Brightness.light, accent: const Color(0xFF1E88E5));
    expect(tinted.colorScheme.primary, const Color(0xFF1E88E5));
    // The light theme's message bar is dark: its action (Undo) must stand out from it
    final bar = tinted.snackBarTheme;
    expect(bar.actionTextColor!.computeLuminance() - bar.backgroundColor!.computeLuminance(), greaterThan(0.4));
    final p = tinted.extension<AppPalette>()!;
    expect((p.good, p.bad, p.warn, p.bg), (AppPalette.light.good, AppPalette.light.bad, AppPalette.light.warn, AppPalette.light.bg));
  });

  test('the default accent is black and white, and its switch thumb is not white on white', () {
    expect(AppTheme.lightTheme.colorScheme.primary, AppPalette.light.text);
    expect(AppTheme.darkTheme.colorScheme.primary, AppPalette.dark.text);
    final on = AppTheme.darkTheme.switchTheme;
    final thumb = on.thumbColor!.resolve({WidgetState.selected})!, track = on.trackColor!.resolve({WidgetState.selected})!;
    expect((thumb.computeLuminance() - track.computeLuminance()).abs(), greaterThan(0.5));
  });

  test('every accent in tokens.json can be picked, with its own colours', () {
    final source = Map.of(json['accent'] as Map<String, dynamic>)..remove(r'$comment');
    expect(AppAccent.values.map((a) => a.name), ['mono', ...source.keys, 'device']);
    source.forEach((name, colours) {
      final accent = AppAccent.named(name);
      expect(accent.label, colours['label']);
      for (final b in Brightness.values) {
        expect(accent.color(b), parse(colours[b.name]['brand'] as String));
        expect(accent.onColor(b), parse(colours[b.name]['brand-contrast'] as String));
      }
    });
    expect(AppAccent.mono.color(Brightness.light), isNull);
    expect(AppAccent.named('nonsense'), AppAccent.mono);
  });

  testWidgets('context.palette follows the theme', (tester) async {
    late AppPalette seen;
    await tester.pumpWidget(MaterialApp(
      theme: AppTheme.lightTheme,
      darkTheme: AppTheme.darkTheme,
      themeMode: ThemeMode.dark,
      home: Builder(builder: (context) {
        seen = context.palette;
        return const SizedBox();
      }),
    ));
    expect(seen.good, AppPalette.dark.good);
  });
}
