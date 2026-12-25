import 'package:flutter/material.dart';

import '../widgets/glass.dart' show GlassPalette;
import '../widgets/motion.dart';
import '../widgets/web_icons.dart';
import 'app_palette.dart';
import 'app_tokens.dart';
import 'app_typography.dart';

/// The one menu behind every dropdown on Android: pop-up menus ([AppMenuButton])
/// and form fields that pick from a list ([AppSelectField]). Same look, place
/// and motion as web's MenuPanel (apps/web/src/components/ui/Menu.jsx): under
/// the trigger, or above it when there is no room below; it grows out of the
/// trigger and shrinks back into it.
abstract final class AppMenu {
  static const gap = 6.0;
  static const margin = 8.0;
  static const minWidth = 200.0;
  static const maxWidth = 360.0;
  static const maxHeight = 360.0;
  static const rowHeight = 48.0;
}

sealed class AppMenuEntry {
  const AppMenuEntry();
}

/// One row: icon, label, a small tag, then an amount or note and the check at
/// the right edge.
class AppMenuItem extends AppMenuEntry {
  const AppMenuItem(
    this.label, {
    required this.onTap,
    this.key,
    this.icon,
    this.tag,
    this.detail,
    this.checked = false,
    this.danger = false,
  });

  final String label;
  final VoidCallback onTap;
  final Key? key;
  final WebIconData? icon;
  final String? tag;
  final String? detail;
  final bool checked;
  final bool danger;
}

/// A row that folds its options open under it, with the chosen one named at its
/// right edge. A pick folds it again and leaves the menu open.
class AppMenuGroup extends AppMenuEntry {
  const AppMenuGroup(this.label, this.items);
  final String label;
  final List<AppMenuItem> items;
}

class AppMenuHeading extends AppMenuEntry {
  const AppMenuHeading(this.text);
  final String text;
}

class AppMenuDivider extends AppMenuEntry {
  const AppMenuDivider();
}

/// Opens the menu for the widget [context] belongs to and runs the picked row.
/// [entries] is asked again when a pick inside an [AppMenuGroup] changed something.
Future<void> showAppMenu(
  BuildContext context, {
  required List<AppMenuEntry> Function() entries,
  bool alignEnd = true,
  bool matchWidth = false,
  String? label,
}) async {
  final navigator = Navigator.of(context);
  final picked = await navigator.push(_MenuRoute(
    trigger: context,
    navigator: navigator,
    entries: entries,
    alignEnd: alignEnd,
    matchWidth: matchWidth,
    label: label,
    barrierLabel: MaterialLocalizations.of(context).modalBarrierDismissLabel,
    themes: InheritedTheme.capture(from: context, to: navigator.context),
    still: AppMotion.of(context, AppTokens.durFast) == Duration.zero,
  ));
  if (context.mounted) picked?.onTap();
}

/// A control that opens a menu when tapped. [child] is what it looks like; an
/// [AppMenuChevron] inside it turns while the menu is open.
class AppMenuButton extends StatefulWidget {
  const AppMenuButton({super.key, required this.tooltip, required this.entries, required this.child, this.alignEnd = true});

  final String tooltip;

  /// Asked each time the menu opens, and after a pick inside an [AppMenuGroup].
  final List<AppMenuEntry> Function() entries;
  final Widget child;
  final bool alignEnd;

  @override
  State<AppMenuButton> createState() => _AppMenuButtonState();
}

class _AppMenuButtonState extends State<AppMenuButton> {
  bool _open = false;

  Future<void> _show() async {
    setState(() => _open = true);
    await showAppMenu(context, entries: widget.entries, alignEnd: widget.alignEnd, label: widget.tooltip);
    if (mounted) setState(() => _open = false);
  }

  @override
  Widget build(BuildContext context) => Tooltip(
        message: widget.tooltip,
        child: Semantics(
          button: true,
          child: InkWell(
            borderRadius: const BorderRadius.all(Radius.circular(AppTokens.radiusControl)),
            onTap: _show,
            child: _MenuOpen(open: _open, child: widget.child),
          ),
        ),
      );
}

class AppSelectOption<T> {
  const AppSelectOption(this.value, this.label, {this.tag, this.detail});
  final T value;
  final String label;
  final String? tag;
  final String? detail;
}

/// A form field that picks one of a list, drawn like the text fields around it.
class AppSelectField<T> extends StatefulWidget {
  const AppSelectField({
    super.key,
    required this.value,
    required this.options,
    required this.onChanged,
    this.decoration = const InputDecoration(),
  });

  final T value;
  final List<AppSelectOption<T>> options;
  final ValueChanged<T> onChanged;
  final InputDecoration decoration;

  @override
  State<AppSelectField<T>> createState() => _AppSelectFieldState<T>();
}

class _AppSelectFieldState<T> extends State<AppSelectField<T>> {
  bool _open = false;

  Future<void> _show() async {
    setState(() => _open = true);
    await showAppMenu(
      context,
      alignEnd: false,
      matchWidth: true,
      label: widget.decoration.labelText,
      entries: () => [
        for (final o in widget.options)
          AppMenuItem(
            o.label,
            tag: o.tag,
            detail: o.detail,
            checked: o.value == widget.value,
            onTap: () => widget.onChanged(o.value),
          ),
      ],
    );
    if (mounted) setState(() => _open = false);
  }

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    final chosen = widget.options.where((o) => o.value == widget.value).firstOrNull;
    return Semantics(
      button: true,
      child: InkWell(
        borderRadius: const BorderRadius.all(Radius.circular(AppTokens.radiusControl)),
        onTap: _show,
        child: InputDecorator(
          isFocused: _open,
          isEmpty: chosen == null,
          decoration: widget.decoration,
          child: Row(children: [
            Expanded(
              child: Text(chosen?.label ?? '',
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: AppTypography.inter(fontSize: 14, fontWeight: FontWeight.w500, color: p.text)),
            ),
            if (chosen?.tag case final tag?) ...[const SizedBox(width: 8), _Tag(tag)],
            if (chosen?.detail case final detail?) ...[const SizedBox(width: 8), _Detail(detail)],
            const SizedBox(width: 8),
            _MenuOpen(open: _open, child: const AppMenuChevron()),
          ]),
        ),
      ),
    );
  }
}

/// The arrow on a trigger; it turns while the trigger's menu is open.
class AppMenuChevron extends StatelessWidget {
  const AppMenuChevron({super.key, this.size = 12});
  final double size;

  @override
  Widget build(BuildContext context) {
    final open = context.dependOnInheritedWidgetOfExactType<_MenuOpen>()?.open ?? false;
    return AnimatedRotation(
      turns: open ? 0.5 : 0,
      duration: AppMotion.of(context, AppTokens.durBase),
      curve: AppTokens.easeSpring,
      child: WebIcon(WebIcons.chevronDown, size: size, color: context.palette.textMuted),
    );
  }
}

class _MenuOpen extends InheritedWidget {
  const _MenuOpen({required this.open, required super.child});
  final bool open;

  @override
  bool updateShouldNotify(_MenuOpen old) => old.open != open;
}

class _MenuRoute extends PopupRoute<AppMenuItem> {
  _MenuRoute({
    required this.trigger,
    required NavigatorState navigator,
    required this.entries,
    required this.alignEnd,
    required this.matchWidth,
    required this.label,
    required this.barrierLabel,
    required this.themes,
    required this.still,
  }) : _within = navigator;

  final BuildContext trigger;
  final NavigatorState _within;
  final List<AppMenuEntry> Function() entries;
  final bool alignEnd;
  final bool matchWidth;
  final String? label;
  final CapturedThemes themes;

  /// The user turned animations off.
  final bool still;

  @override
  final String barrierLabel;

  @override
  Color? get barrierColor => null;

  @override
  bool get barrierDismissible => true;

  @override
  Duration get transitionDuration => still ? Duration.zero : AppTokens.durSlow;

  @override
  Duration get reverseTransitionDuration => still ? Duration.zero : AppTokens.durInstant;

  /// The trigger's box now; null once it is gone.
  Rect? triggerBox() {
    if (!trigger.mounted) return null;
    final box = trigger.findRenderObject();
    final screen = _within.context.findRenderObject();
    if (box is! RenderBox || !box.attached || !box.hasSize) return null;
    return MatrixUtils.transformRect(box.getTransformTo(screen), Offset.zero & box.size);
  }

  @override
  Widget buildPage(BuildContext context, Animation<double> animation, Animation<double> secondaryAnimation) =>
      themes.wrap(_MenuPage(route: this, animation: animation));
}

class _MenuPage extends StatefulWidget {
  const _MenuPage({required this.route, required this.animation});
  final _MenuRoute route;
  final Animation<double> animation;

  @override
  State<_MenuPage> createState() => _MenuPageState();
}

class _MenuPageState extends State<_MenuPage> {
  late Rect _anchor = widget.route.triggerBox() ?? Rect.zero;
  late List<AppMenuEntry> _entries = widget.route.entries();
  String? _openGroup;
  bool? _opensUp;

  /// The trigger moves when the keyboard goes away; the menu goes with it.
  void _follow() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      final now = widget.route.triggerBox();
      if (now != null && now != _anchor) setState(() => _anchor = now);
    });
  }

  void _toggle(AppMenuGroup group) => setState(() => _openGroup = _openGroup == group.label ? null : group.label);

  void _pick(AppMenuItem item) {
    item.onTap();
    if (!widget.route.trigger.mounted) return;
    setState(() {
      _openGroup = null;
      _entries = widget.route.entries();
    });
  }

  @override
  Widget build(BuildContext context) {
    _follow();
    final media = MediaQuery.of(context);
    final route = widget.route;
    final room = EdgeInsets.fromLTRB(
      media.padding.left + AppMenu.margin,
      media.padding.top + AppMenu.margin,
      media.padding.right + AppMenu.margin,
      (media.viewInsets.bottom > 0 ? media.viewInsets.bottom : media.padding.bottom) + AppMenu.margin,
    ).deflateRect(Offset.zero & media.size);

    // Rows have a known height, but text can be scaled up: a close guess is enough to pick the side
    final height = _entries.fold(
        10.0,
        (h, e) =>
            h +
            switch (e) {
              AppMenuItem() || AppMenuGroup() => AppMenu.rowHeight,
              AppMenuHeading() => 28,
              AppMenuDivider() => 11,
            });
    final below = room.bottom - _anchor.bottom - AppMenu.gap;
    final above = _anchor.top - room.top - AppMenu.gap;
    final up = _opensUp ??= height.clamp(0, AppMenu.maxHeight) > below && above > below;
    final minWidth = (route.matchWidth ? _anchor.width : AppMenu.minWidth).clamp(0.0, room.width);

    return Flow(
      clipBehavior: Clip.none,
      delegate: _MenuFlow(
        animation: widget.animation,
        anchor: _anchor,
        room: room,
        up: up,
        alignEnd: route.alignEnd,
        constraints: BoxConstraints(
          minWidth: minWidth,
          maxWidth: AppMenu.maxWidth.clamp(minWidth, room.width < minWidth ? minWidth : room.width),
          maxHeight: (up ? above : below).clamp(120.0, AppMenu.maxHeight),
        ),
      ),
      children: [
        _MenuPanel(entries: _entries, label: route.label, openGroup: _openGroup, onToggle: _toggle, onPick: _pick),
      ],
    );
  }
}

/// Places the panel by its trigger and draws the motion: it fades and scales
/// from the middle of the trigger's edge.
class _MenuFlow extends FlowDelegate {
  _MenuFlow({
    required this.animation,
    required this.anchor,
    required this.room,
    required this.up,
    required this.alignEnd,
    required this.constraints,
  }) : super(repaint: animation);

  final Animation<double> animation;
  final Rect anchor;
  final Rect room;
  final bool up;
  final bool alignEnd;
  final BoxConstraints constraints;

  @override
  BoxConstraints getConstraintsForChild(int i, BoxConstraints _) => constraints;

  @override
  void paintChildren(FlowPaintingContext context) {
    final size = context.getChildSize(0)!;
    final left = (alignEnd ? anchor.right - size.width : anchor.left)
        .clamp(room.left, (room.right - size.width).clamp(room.left, double.infinity));
    final top = up ? anchor.top - AppMenu.gap - size.height : anchor.bottom + AppMenu.gap;

    final closing = animation.status == AnimationStatus.reverse;
    // Opening, it springs out of the trigger and is solid well before it rests
    final t = closing
        ? AppTokens.easeInOut.transform(animation.value)
        : AppTokens.easeOut.transform((animation.value * 2).clamp(0.0, 1.0));
    final scale = closing ? 0.96 + 0.04 * t : 0.88 + 0.12 * AppMotion.bounce.transform(animation.value);
    final from = Offset((anchor.center.dx - left).clamp(0.0, size.width), up ? size.height : 0);
    context.paintChild(
      0,
      opacity: t.clamp(0.0, 1.0),
      transform: Matrix4.translationValues(left + from.dx * (1 - scale), top + from.dy * (1 - scale), 0)
        ..scaleByDouble(scale, scale, 1, 1),
    );
  }

  @override
  bool shouldRelayout(_MenuFlow old) => old.constraints != constraints;

  @override
  bool shouldRepaint(_MenuFlow old) => old.anchor != anchor || old.room != room || old.up != up || old.animation != animation;
}

class _MenuPanel extends StatelessWidget {
  const _MenuPanel({
    required this.entries,
    required this.label,
    required this.openGroup,
    required this.onToggle,
    required this.onPick,
  });

  final List<AppMenuEntry> entries;
  final String? label;
  final String? openGroup;
  final ValueChanged<AppMenuGroup> onToggle;
  final ValueChanged<AppMenuItem> onPick;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    final dark = Theme.of(context).brightness == Brightness.dark;
    const radius = BorderRadius.all(Radius.circular(AppTokens.radiusCard));
    return Semantics(
      scopesRoute: true,
      namesRoute: true,
      explicitChildNodes: true,
      label: label,
      child: DecoratedBox(
        decoration: BoxDecoration(
          borderRadius: radius,
          // Web's --shadow-floating
          boxShadow: [
            BoxShadow(color: Color(dark ? 0xB3000000 : 0x24000000), blurRadius: 30, spreadRadius: -4, offset: const Offset(0, 10)),
            BoxShadow(color: Color(dark ? 0x80000000 : 0x0D000000), blurRadius: 6, offset: const Offset(0, 2)),
          ],
        ),
        child: Material(
          key: const ValueKey('app-menu'),
          // The sheets' glass colour, but solid: a blur inside a fading layer
          // draws a pattern on Android (see TabFade)
          color: p.menuFill,
          clipBehavior: Clip.antiAlias,
          shape: RoundedRectangleBorder(borderRadius: radius, side: BorderSide(color: p.glassRim, width: 0.5)),
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(5),
            child: IntrinsicWidth(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  for (final e in entries)
                    switch (e) {
                      AppMenuItem() => _Row(e, onTap: () => Navigator.pop(context, e)),
                      AppMenuGroup() =>
                        _Group(e, open: openGroup == e.label, onToggle: () => onToggle(e), onPick: onPick),
                      AppMenuHeading(:final text) => Padding(
                          padding: const EdgeInsets.fromLTRB(10, 8, 10, 4),
                          child: Text(text,
                              style: AppTypography.inter(fontSize: 12, fontWeight: FontWeight.w600, color: p.textMuted)),
                        ),
                      AppMenuDivider() => Container(
                          height: 1, margin: const EdgeInsets.symmetric(horizontal: 10, vertical: 5), color: p.border),
                    },
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _Group extends StatelessWidget {
  const _Group(this.group, {required this.open, required this.onToggle, required this.onPick});
  final AppMenuGroup group;
  final bool open;
  final VoidCallback onToggle;
  final ValueChanged<AppMenuItem> onPick;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    final chosen = group.items.where((i) => i.checked).firstOrNull?.label ?? '';
    final duration = AppMotion.of(context, AppTokens.durFast);
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Semantics(
        button: true,
        expanded: open,
        label: '${group.label}: $chosen',
        excludeSemantics: true,
        onTap: onToggle,
        child: InkWell(
          borderRadius: const BorderRadius.all(Radius.circular(AppTokens.radiusControl)),
          highlightColor: p.surfaceHover,
          hoverColor: p.surfaceHover,
          focusColor: p.surfaceHover,
          onTap: onToggle,
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: AppMenu.rowHeight),
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
              child: Row(children: [
                Text(group.label, style: AppTypography.inter(fontSize: 14, color: p.text)),
                const SizedBox(width: 24),
                Expanded(child: Align(alignment: Alignment.centerRight, child: _Detail(chosen))),
                const SizedBox(width: 8),
                _MenuOpen(open: open, child: const AppMenuChevron(size: 10)),
              ]),
            ),
          ),
        ),
      ),
      // Folded options are still laid out, so the menu keeps its width
      ExcludeSemantics(
        excluding: !open,
        child: ExcludeFocus(
          excluding: !open,
          child: ClipRect(
            child: AnimatedOpacity(
              opacity: open ? 1 : 0,
              duration: duration,
              curve: AppTokens.easeOut,
              child: AnimatedAlign(
                alignment: Alignment.topCenter,
                heightFactor: open ? 1 : 0,
                duration: AppMotion.of(context, open ? AppTokens.durSlow : AppTokens.durFast),
                curve: open ? AppMotion.spring : AppTokens.easeOut,
                child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                  for (final i in group.items) _Row(i, inset: 12, onTap: () => onPick(i)),
                ]),
              ),
            ),
          ),
        ),
      ),
    ]);
  }
}

class _Row extends StatelessWidget {
  const _Row(this.item, {required this.onTap, this.inset = 0});
  final AppMenuItem item;
  final VoidCallback onTap;
  final double inset;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    final color = item.danger ? p.badInk : p.text;
    return Semantics(
      button: true,
      selected: item.checked,
      child: InkWell(
        key: item.key,
        borderRadius: const BorderRadius.all(Radius.circular(AppTokens.radiusControl)),
        highlightColor: p.surfaceHover,
        hoverColor: p.surfaceHover,
        focusColor: p.surfaceHover,
        onTap: onTap,
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: AppMenu.rowHeight),
          child: Padding(
            padding: EdgeInsets.fromLTRB(10 + inset, 6, 10, 6),
            child: Row(children: [
              if (item.icon case final icon?) ...[
                WebIcon(icon, size: 14, color: item.danger ? color : p.textSecondary),
                const SizedBox(width: 8),
              ],
              Expanded(
                child: Text(item.label,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: AppTypography.inter(
                        fontSize: 14, fontWeight: item.checked ? FontWeight.w500 : FontWeight.w400, color: color)),
              ),
              if (item.tag case final tag?) ...[const SizedBox(width: 8), _Tag(tag)],
              if (item.detail case final detail?) ...[const SizedBox(width: 8), _Detail(detail)],
              if (item.checked) ...[
                const SizedBox(width: 8),
                WebIcon(WebIcons.check, size: 14, strokeWidth: 2.6, color: p.accent),
              ],
            ]),
          ),
        ),
      ),
    );
  }
}

class _Tag extends StatelessWidget {
  const _Tag(this.text);
  final String text;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 1),
      decoration: BoxDecoration(color: p.surfaceHover, borderRadius: const BorderRadius.all(Radius.circular(4))),
      child: Text(text, style: AppTypography.inter(fontSize: 11, fontWeight: FontWeight.w500, color: p.textSecondary)),
    );
  }
}

class _Detail extends StatelessWidget {
  const _Detail(this.text);
  final String text;

  @override
  Widget build(BuildContext context) => Text(text,
      maxLines: 1,
      overflow: TextOverflow.ellipsis,
      style: AppTypography.inter(fontSize: 12, fontWeight: FontWeight.w500, color: context.palette.textSecondary)
          .copyWith(fontFeatures: const [FontFeature.tabularFigures()]));
}
