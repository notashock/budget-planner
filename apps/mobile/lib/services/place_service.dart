import 'package:geocoding/geocoding.dart' as geo;
import 'package:geolocator/geolocator.dart';

import '../engine/places.dart';
import 'api_service.dart';

/// Why "use current location" could not get a fix; [message] is shown as is.
class PlaceException implements Exception {
  const PlaceException(this.message);
  final String message;
  @override
  String toString() => message;
}

/// "Use current location": a GPS fix, then a short name from the phone's own
/// geocoder, then the server's lookup, then the bare coordinates.
class PlaceService {
  const PlaceService();

  static Future<EntryPlace?>? _ahead;
  static DateTime _aheadAt = DateTime(0);

  /// Finds the place before it is asked for, for the next [current]. Only where
  /// location is already allowed: it never asks, and a failure stays silent.
  static void prefetch() {
    if (_ahead != null && _isFresh) return;
    _aheadAt = DateTime.now();
    final run = _ahead = _lookAhead();
    run.then((place) {
      if (place == null && identical(_ahead, run)) _ahead = null;
    });
  }

  /// Older than this, the phone may be somewhere else by now.
  static bool get _isFresh => DateTime.now().difference(_aheadAt) < const Duration(minutes: 2);

  static Future<EntryPlace?> _lookAhead() async {
    try {
      final permission = await Geolocator.checkPermission();
      if (permission != LocationPermission.always && permission != LocationPermission.whileInUse) return null;
      if (!await Geolocator.isLocationServiceEnabled()) return null;
      return await const PlaceService()._find();
    } catch (_) {
      return null;
    }
  }

  Future<EntryPlace> current() async {
    final ahead = _isFresh ? await _ahead : null;
    if (ahead != null) return ahead;
    if (!await Geolocator.isLocationServiceEnabled()) {
      throw const PlaceException('Location is off. Turn it on, or type the place.');
    }
    var permission = await Geolocator.checkPermission();
    if (permission == LocationPermission.denied) {
      permission = await Geolocator.requestPermission();
    }
    if (permission == LocationPermission.denied) {
      throw const PlaceException('Location permission was not given. Type the place instead.');
    }
    if (permission == LocationPermission.deniedForever) {
      throw const PlaceException('Location is blocked for Budget Planner. Allow it in Settings, or type the place.');
    }

    return _find();
  }

  Future<EntryPlace> _find() async {
    Position pos;
    try {
      pos = await Geolocator.getCurrentPosition(
        locationSettings: const LocationSettings(accuracy: LocationAccuracy.high, timeLimit: Duration(seconds: 12)),
      );
    } catch (_) {
      final last = await Geolocator.getLastKnownPosition();
      if (last == null) throw const PlaceException('Could not get your location. Type the place instead.');
      pos = last;
    }
    final lat = double.parse(pos.latitude.toStringAsFixed(5));
    final lng = double.parse(pos.longitude.toStringAsFixed(5));
    return EntryPlace(await nameOf(lat, lng) ?? coordsLabel(lat, lng), lat: lat, lng: lng);
  }

  static final _names = <(double, double), Future<String?>>{};

  /// A short name for the spot, or null when none is found. Found names are kept
  /// while the app runs; a miss is asked again next time.
  Future<String?> nameOf(double lat, double lng) {
    final key = (lat, lng);
    return _names[key] ??= _name(lat, lng).then((name) {
      if (name == null) _names.remove(key);
      return name;
    });
  }

  Future<String?> _name(double lat, double lng) async {
    try {
      final marks = await geo.Geocoding().placemarkFromCoordinates(lat, lng);
      for (final m in marks) {
        final n = placeNameFrom(name: m.name, street: m.street, subLocality: m.subLocality, locality: m.locality);
        if (n != null) return n;
      }
    } catch (_) {
      // No geocoder on this phone, or offline: try the server
    }
    try {
      return await ApiService().reversePlace(lat, lng);
    } catch (_) {
      return null;
    }
  }
}
