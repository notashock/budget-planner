import 'package:budget_mobile/engine/places.dart';
import 'package:budget_mobile/models/transaction.dart';
import 'package:budget_mobile/services/place_service.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:geolocator/geolocator.dart';

class _Gps extends GeolocatorPlatform {
  LocationPermission permission = LocationPermission.denied;
  int asked = 0, fixes = 0;

  @override
  Future<LocationPermission> checkPermission() async => permission;
  @override
  Future<LocationPermission> requestPermission() async {
    asked++;
    return permission;
  }

  @override
  Future<bool> isLocationServiceEnabled() async => true;
  @override
  Future<Position> getCurrentPosition({LocationSettings? locationSettings}) async {
    fixes++;
    return Position(
        latitude: 12.97, longitude: 77.64, timestamp: DateTime(2026), accuracy: 5, altitude: 0, altitudeAccuracy: 0,
        heading: 0, headingAccuracy: 0, speed: 0, speedAccuracy: 0);
  }
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  test('the place is looked up ahead only when location is allowed, and used once asked for', () async {
    final gps = _Gps();
    final before = GeolocatorPlatform.instance;
    GeolocatorPlatform.instance = gps;
    addTearDown(() => GeolocatorPlatform.instance = before);

    PlaceService.prefetch();
    await pumpEventQueue();
    expect((gps.asked, gps.fixes), (0, 0), reason: 'opening the form never asks for permission');

    gps.permission = LocationPermission.whileInUse;
    PlaceService.prefetch();
    PlaceService.prefetch();
    final place = await const PlaceService().current();
    expect((place.lat, place.lng), (12.97, 77.64));
    expect(gps.fixes, 1);
  });

  test('a place used before keeps its coordinates, tapped or typed', () {
    Transaction tx(String date, String place, [double? lat, double? lng]) => Transaction.fromJson({
          '_id': date, 'title': 'x', 'amount': 100, 'status': 'successful', 'origin': 'spot', 'category': 'Food',
          'accountId': 'b1', 'date': date, 'location': place, 'locationLat': lat, 'locationLng': lng,
        });
    final known = recentPlaces([tx('2026-11-03', 'Big Bazaar'), tx('2026-11-01', 'big bazaar', 1, 2)]);
    expect((known.single.name, known.single.lat), ('Big Bazaar', 1));
    expect(typedPlace('big bazaar', known).lng, 2);
    expect(typedPlace('big', known).hasCoordinates, isFalse);
  });

  test('names: no plus codes, and bare coordinates are not offered as a recent place', () {
    expect(placeNameFrom(name: 'XJ4V+2M', street: 'MG Road', locality: 'Bengaluru'), 'MG Road, Bengaluru');
    expect(placeNameFrom(name: 'XJ4V+2M', locality: 'Bengaluru'), 'Bengaluru');
    expect(isCoordsLabel(coordsLabel(12.97161, -77.59456)), isTrue);
    expect(isCoordsLabel('Shop 12, 80 Feet Road'), isFalse);
  });

  test('a map link goes to Google Maps', () {
    expect(mapLink(12.97, 77.64), 'https://www.google.com/maps/search/?api=1&query=12.97,77.64');
  });
}
