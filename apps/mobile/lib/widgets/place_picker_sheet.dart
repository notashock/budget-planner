import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../engine/places.dart';
import '../providers/budget_provider.dart';
import '../services/place_service.dart';
import '../theme/app_palette.dart';
import '../theme/app_typography.dart';

/// Asks where a spend or income happened: type it, use the current location,
/// or tap a recent place. Returns null when the user backs out. Every logged
/// spend and income carries a place, so callers don't log without one.
class PlacePickerSheet extends StatefulWidget {
  const PlacePickerSheet({super.key, this.initial = EntryPlace.none, this.hint});

  final EntryPlace initial;
  final String? hint;

  static Future<EntryPlace?> show(BuildContext context, {EntryPlace initial = EntryPlace.none, String? hint}) =>
      showModalBottomSheet<EntryPlace>(
        context: context,
        isScrollControlled: true,
        showDragHandle: true,
        builder: (_) => PlacePickerSheet(initial: initial, hint: hint),
      );

  @override
  State<PlacePickerSheet> createState() => _PlacePickerSheetState();
}

class _PlacePickerSheetState extends State<PlacePickerSheet> {
  late final TextEditingController _ctrl = TextEditingController(text: widget.initial.name);
  late EntryPlace _place = widget.initial;
  bool _locating = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    if (_place.isEmpty) PlaceService.prefetch();
  }

  @override
  void dispose() {
    _ctrl.dispose();
    super.dispose();
  }

  Future<void> _useCurrent() async {
    setState(() {
      _locating = true;
      _error = null;
    });
    try {
      final place = await const PlaceService().current();
      if (!mounted) return;
      setState(() {
        _place = place;
        _ctrl.text = place.name;
      });
    } on PlaceException catch (e) {
      if (mounted) setState(() => _error = e.message);
    } finally {
      if (mounted) setState(() => _locating = false);
    }
  }

  void _done() {
    if (_place.isEmpty) {
      setState(() => _error = 'Add a place to log this');
      return;
    }
    Navigator.of(context).pop(_place);
  }

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    final known = recentPlaces(context.read<BudgetProvider>().transactionModels, limit: 50);
    final recent = known.where((r) => r.name.toLowerCase() != _place.name.trim().toLowerCase()).take(6).toList();
    return Padding(
      padding: EdgeInsets.fromLTRB(20, 0, 20, 20 + MediaQuery.viewInsetsOf(context).bottom),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            'Where was this?',
            style: AppTypography.inter(fontSize: 18, fontWeight: FontWeight.w700, color: p.text),
          ),
          if (widget.hint != null) ...[
            const SizedBox(height: 4),
            Text(widget.hint!, style: AppTypography.inter(fontSize: 13, color: p.textMuted)),
          ],
          const SizedBox(height: 14),
          TextField(
            key: const ValueKey('place-picker-input'),
            controller: _ctrl,
            autofocus: widget.initial.isEmpty,
            maxLength: 80,
            textCapitalization: TextCapitalization.words,
            // Typing over a GPS name drops its coordinates: they would no longer match
            onChanged: (v) => setState(() {
              _place = typedPlace(v, known);
              _error = null;
            }),
            onSubmitted: (_) => _done(),
            decoration: InputDecoration(
              hintText: 'Shop, area or "Online"',
              counterText: '',
              errorText: _error,
              prefixIcon: Icon(_place.hasCoordinates ? Icons.my_location : Icons.place_outlined),
              suffixIcon: _locating
                  ? const Padding(
                      padding: EdgeInsets.all(14),
                      child: SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2)),
                    )
                  : IconButton(
                      key: const ValueKey('place-picker-gps'),
                      tooltip: 'Use current location',
                      icon: const Icon(Icons.gps_fixed),
                      onPressed: _useCurrent,
                    ),
            ),
          ),
          if (recent.isNotEmpty) ...[
            const SizedBox(height: 10),
            Wrap(
              spacing: 8,
              runSpacing: 4,
              children: [
                for (final r in recent)
                  ActionChip(
                    key: ValueKey('place-picker-${r.name}'),
                    avatar: const Icon(Icons.history, size: 16),
                    label: Text(r.name),
                    onPressed: () => Navigator.of(context).pop(r),
                  ),
              ],
            ),
          ],
          const SizedBox(height: 16),
          SizedBox(
            width: double.infinity,
            child: FilledButton(
              key: const ValueKey('place-picker-done'),
              onPressed: _done,
              child: const Text('Use this place'),
            ),
          ),
        ],
      ),
    );
  }
}
