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

  Future<EntryPlace> current() async {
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
    return EntryPlace(await _name(lat, lng) ?? coordsLabel(lat, lng), lat: lat, lng: lng);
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
