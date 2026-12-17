import '../models/transaction.dart';

/// A place an entry can be tagged with. [lat]/[lng] only when it came from GPS.
class EntryPlace {
  const EntryPlace(this.name, {this.lat, this.lng});
  final String name;
  final double? lat;
  final double? lng;

  static const none = EntryPlace('');

  bool get isEmpty => name.trim().isEmpty;
  bool get hasCoordinates => lat != null && lng != null;

  /// The fields an entry sends. An empty name clears the place (and its coordinates).
  Map<String, dynamic> toPayload() {
    final n = name.trim();
    if (n.isEmpty) return {'location': ''};
    return {'location': n, 'locationLat': lat, 'locationLng': lng};
  }

  static EntryPlace of(Transaction t) =>
      t.location == null ? none : EntryPlace(t.location!, lat: t.locationLat, lng: t.locationLng);
}

/// Places on recent entries, newest first, each once (ignoring case): the
/// one-tap chips under the Place field.
List<EntryPlace> recentPlaces(Iterable<Transaction> txs, {int limit = 6}) {
  final sorted = txs.where((t) => (t.location ?? '').trim().isNotEmpty).toList()
    ..sort((a, b) => b.date.compareTo(a.date));
  final seen = <String>{};
  final out = <EntryPlace>[];
  for (final t in sorted) {
    final name = t.location!.trim();
    if (!seen.add(name.toLowerCase())) continue;
    out.add(EntryPlace(name, lat: t.locationLat, lng: t.locationLng));
    if (out.length >= limit) break;
  }
  return out;
}

/// "12.97161, 77.59456": the name when no geocoder knows the spot.
String coordsLabel(double lat, double lng) => '${lat.toStringAsFixed(5)}, ${lng.toStringAsFixed(5)}';

/// The shortest useful name from a geocoder's fields: the spot, then the area.
String? placeNameFrom({String? name, String? street, String? subLocality, String? locality}) {
  bool useful(String? s) => s != null && s.trim().isNotEmpty;
  // Android often returns the house number as `name`; a street reads better then
  final spot = useful(name) && !RegExp(r'^[\d\s/-]+$').hasMatch(name!) ? name.trim() : (useful(street) ? street!.trim() : null);
  final area = useful(subLocality) ? subLocality!.trim() : (useful(locality) ? locality!.trim() : null);
  final parts = <String>[if (spot != null) spot, if (area != null && area != spot) area];
  if (parts.isEmpty) return null;
  final joined = parts.join(', ');
  return joined.length > 80 ? joined.substring(0, 80) : joined;
}
