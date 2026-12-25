import 'package:budget_mobile/widgets/server_settings_dialog.dart';
import 'package:flutter_test/flutter_test.dart';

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
}
