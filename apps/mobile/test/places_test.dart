import 'package:budget_mobile/engine/places.dart';
import 'package:budget_mobile/models/transaction.dart';
import 'package:flutter_test/flutter_test.dart';

Transaction tx(String date, {Object? location, Object? lat, Object? lng}) => Transaction.fromJson({
      'id': 'id-$date-$location',
      'status': 'successful',
      'origin': 'spot',
      'amount': 1000,
      'date': date,
      'location': location,
      'locationLat': lat,
      'locationLng': lng,
    });

void main() {
  test('reads the place and its coordinates; blank or missing is no place', () {
    final t = tx('2026-11-03', location: ' Big Bazaar ', lat: 12.96981, lng: 77);
    expect(t.location, 'Big Bazaar');
    expect(t.locationLat, 12.96981);
    expect(t.locationLng, 77.0);
    expect(tx('2026-11-03', location: '').location, isNull);
    expect(tx('2026-11-03').location, isNull);
  });

  test('recent places are newest first, each once', () {
    final list = recentPlaces([
      tx('2026-11-01', location: 'Office canteen'),
      tx('2026-11-03', location: 'big bazaar', lat: 1, lng: 2),
      tx('2026-11-02', location: 'Big Bazaar'),
      tx('2026-11-04'),
    ]);
    expect(list.map((p) => p.name), ['big bazaar', 'Office canteen']);
    expect(list.first.hasCoordinates, isTrue);
  });

  test('payload clears with an empty name and keeps GPS coordinates otherwise', () {
    expect(const EntryPlace('  ').toPayload(), {'location': ''});
    expect(const EntryPlace(' Home ').toPayload(), {'location': 'Home', 'locationLat': null, 'locationLng': null});
    expect(const EntryPlace('Cafe', lat: 1.5, lng: 2.5).toPayload(), {'location': 'Cafe', 'locationLat': 1.5, 'locationLng': 2.5});
  });

  test('geocoder names: spot then area, skipping bare house numbers', () {
    expect(placeNameFrom(name: 'Phoenix Marketcity', subLocality: 'Whitefield', locality: 'Bengaluru'), 'Phoenix Marketcity, Whitefield');
    expect(placeNameFrom(name: '42', street: '100 Feet Rd', subLocality: 'Indiranagar'), '100 Feet Rd, Indiranagar');
    expect(placeNameFrom(locality: 'Bengaluru'), 'Bengaluru');
    expect(placeNameFrom(), isNull);
    expect(coordsLabel(1.5, 2.25), '1.50000, 2.25000');
  });
}
