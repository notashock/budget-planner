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
/// one-tap chips under the Place field, so not the ones that never got a name.
List<EntryPlace> recentPlaces(Iterable<Transaction> txs, {int limit = 6}) {
  final sorted = txs.where((t) => (t.location ?? '').trim().isNotEmpty && !isCoordsLabel(t.location!)).toList()
    ..sort((a, b) => b.date.compareTo(a.date));
  // Keeps the order of first use; coordinates may come from an older entry of the same place
  final out = <String, EntryPlace>{};
  for (final t in sorted) {
    final name = t.location!.trim();
    final key = name.toLowerCase();
    final had = out[key];
    if (had == null) {
      if (out.length < limit) out[key] = EntryPlace(name, lat: t.locationLat, lng: t.locationLng);
    } else if (!had.hasCoordinates) {
      out[key] = EntryPlace(had.name, lat: t.locationLat, lng: t.locationLng);
    }
  }
  return out.values.toList();
}

/// A typed name: with the coordinates it had on an earlier entry, if any.
EntryPlace typedPlace(String name, List<EntryPlace> known) {
  final key = name.trim().toLowerCase();
  for (final k in known) {
    if (k.hasCoordinates && k.name.toLowerCase() == key) return EntryPlace(name, lat: k.lat, lng: k.lng);
  }
  return EntryPlace(name);
}

/// The spot in Google Maps.
String mapLink(double lat, double lng) => 'https://www.google.com/maps/search/?api=1&query=$lat,$lng';

/// "12.97161, 77.59456": the name when no geocoder knows the spot.
String coordsLabel(double lat, double lng) => '${lat.toStringAsFixed(5)}, ${lng.toStringAsFixed(5)}';

/// True for a place that is only its coordinates, saved when a lookup found no name.
bool isCoordsLabel(String name) => RegExp(r'^-?\d{1,2}\.\d+\s*,\s*-?\d{1,3}\.\d+$').hasMatch(name.trim());

/// A plus code ("XJ4V+2M"), which Android gives as the name of a spot without one.
final _plusCode = RegExp(r'^[23456789CFGHJMPQRVWX]{4,8}\+[23456789CFGHJMPQRVWX]{2,3}$', caseSensitive: false);

/// The shortest useful name from a geocoder's fields: the spot, then the area.
String? placeNameFrom({String? name, String? street, String? subLocality, String? locality}) {
  bool useful(String? s) => s != null && s.trim().isNotEmpty && !_plusCode.hasMatch(s.trim());
  // Android often returns the house number or a plus code as `name`; a street reads better then
  final spot = useful(name) && !RegExp(r'^[\d\s/-]+$').hasMatch(name!) ? name.trim() : (useful(street) ? street!.trim() : null);
  final area = useful(subLocality) ? subLocality!.trim() : (useful(locality) ? locality!.trim() : null);
  final parts = <String>[if (spot != null) spot, if (area != null && area != spot) area];
  if (parts.isEmpty) return null;
  final joined = parts.join(', ');
  return joined.length > 80 ? joined.substring(0, 80) : joined;
}
