import 'package:budget_mobile/services/server_address.dart';
import 'package:budget_mobile/services/storage_service.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  test('a released app only signs in over https, or to this device', () {
    expect(isAllowedServer('https://example.com', release: true), isTrue);
    expect(isAllowedServer(' https://example.com/ ', release: true), isTrue);
    expect(isAllowedServer('http://127.0.0.1:4000', release: true), isTrue);
    expect(isAllowedServer('http://localhost:4000', release: true), isTrue);
    expect(isAllowedServer('http://192.168.1.5:4000', release: true), isFalse);
    expect(isAllowedServer('http://127.0.0.1.example.com', release: true), isFalse);
    expect(isAllowedServer('ftp://example.com', release: true), isFalse);
    expect(isAllowedServer('example.com', release: true), isFalse);
    expect(isAllowedServer('', release: true), isFalse);
  });

  test('a development build may use a server on the same network', () {
    expect(isAllowedServer('http://192.168.1.5:4000', release: false), isTrue);
  });

  test('only a test build uses a server picked in the app', () async {
    SharedPreferences.setMockInitialValues({StorageService.keyBaseUrl: 'https://example.com'});
    expect(await StorageService.getBaseUrl(testBuild: false, release: true), StorageService.defaultBaseUrl);
    expect(await StorageService.getBaseUrl(testBuild: true, release: true), 'https://example.com');
  });

  test('a released test build ignores an http address saved by an older version', () async {
    SharedPreferences.setMockInitialValues({StorageService.keyBaseUrl: 'http://192.168.1.5:4000'});
    expect(await StorageService.getBaseUrl(release: true), StorageService.defaultBaseUrl);
    expect(await StorageService.getBaseUrl(release: false), 'http://192.168.1.5:4000');

    SharedPreferences.setMockInitialValues({StorageService.keyBaseUrl: 'https://example.com'});
    expect(await StorageService.getBaseUrl(release: true), 'https://example.com');
  });
}
