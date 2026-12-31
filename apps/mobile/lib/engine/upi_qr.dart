/// Who a scanned payment QR pays, and the link a UPI app opens for it (ADR 0104).
enum PayeeKind {
  /// A shop: UPI apps accept a payment page opened for it by another app.
  merchant,

  /// A person's UPI ID: UPI apps refuse that for person-to-person payments (NPCI/UPI/CC/01, 7.9).
  person,

  /// Only a phone number, which only a UPI app can turn into a UPI ID.
  mobile,
}

/// The QR can't be paid; [message] is shown as it is.
class UpiQrException implements Exception {
  const UpiQrException(this.message);
  final String message;
  @override
  String toString() => message;
}

class UpiPayee {
  const UpiPayee._({required this.kind, required this.id, this.name = '', this.amount, this.minAmount, String? query}) : _query = query;

  final PayeeKind kind;

  /// The UPI ID, or the ten digits of a phone number.
  final String id;

  /// As the QR says it, which nobody has checked. Can be empty.
  final String name;

  /// Minor units, when the QR carries an amount.
  final int? amount;

  /// The QR lets the payer change [amount], down to this.
  final int? minAmount;

  /// The link's query exactly as it was in the QR.
  final String? _query;

  /// An amount without a minimum is not the payer's to change (UPI linking spec).
  bool get amountFixed => amount != null && minAmount == null;

  String get title => name.isNotEmpty ? name : id;

  bool get canOpenPayment => kind == PayeeKind.merchant && _query != null;

  /// The link for paying [minor]. Everything but the amount stays as scanned. A signed
  /// link stays whole, because a change would break its signature: the UPI app then
  /// asks for a missing amount itself.
  String paymentLink(int minor) {
    final parts = _query!.split('&').where((p) => p.isNotEmpty).toList();
    if (amountFixed || parts.any((p) => _key(p) == 'sign' && p.length > 5)) return 'upi://pay?$_query';
    return 'upi://pay?${[
      for (final p in parts)
        if (_key(p) != 'am') p,
      'am=${(minor / 100).toStringAsFixed(2)}',
    ].join('&')}';
  }

  static String _key(String part) => part.split('=').first.toLowerCase();

  /// Reads a UPI link, a Bharat QR, a bare UPI ID or an Indian mobile number.
  static UpiPayee parse(String raw) {
    final text = raw.trim();
    final link = RegExp(r'^upi://([a-z]+)/?\?(.*)$', caseSensitive: false, dotAll: true).firstMatch(text);
    if (link != null) {
      if (link[1]!.toLowerCase() != 'pay') throw const UpiQrException('This QR is not for a one-time payment');
      return _fromQuery(link[2]!);
    }
    if (text.startsWith('000201')) return _fromBharatQr(text);
    if (_vpa.hasMatch(text)) return UpiPayee._(kind: _kindOf(text, ''), id: text, query: 'pa=$text&cu=INR');
    final phone = text.replaceFirst(RegExp('^tel:', caseSensitive: false), '').replaceAll(RegExp(r'[\s()-]'), '');
    final digits = RegExp(r'^(?:\+?91|0)?([6-9]\d{9})$').firstMatch(phone);
    if (digits != null) return UpiPayee._(kind: PayeeKind.mobile, id: digits[1]!);
    throw const UpiQrException('This is not a UPI payment QR');
  }

  static final _vpa = RegExp(r'^[a-z0-9._-]{2,256}@[a-z][a-z0-9]{1,63}$', caseSensitive: false);

  static UpiPayee _fromQuery(String query) {
    final values = <String, String>{};
    for (final part in query.split('&')) {
      final at = part.indexOf('=');
      if (at > 0) values[_key(part)] = _decode(part.substring(at + 1));
    }
    final id = values['pa'] ?? '';
    if (!_vpa.hasMatch(id)) throw const UpiQrException('This QR has no valid UPI ID');
    if ((values['cu'] ?? '').isNotEmpty && values['cu']!.toUpperCase() != 'INR') {
      throw const UpiQrException('This QR is not in rupees');
    }
    final amount = _minor(values['am']);
    return UpiPayee._(
      kind: _kindOf(id, values['mc'] ?? ''),
      id: id,
      name: values['pn'] ?? '',
      amount: amount,
      minAmount: amount == null ? null : _minor(values['mam']),
      query: query,
    );
  }

  /// Bharat QR (EMV): two digits of tag, two of length, then the value. UPI sits in 26 and 27.
  static UpiPayee _fromBharatQr(String text) {
    final tags = _tlv(text);
    final upi = _tlv(tags['26'] ?? '');
    final id = upi['01'] ?? '';
    if (upi['00']?.toUpperCase() != 'A000000524' || !_vpa.hasMatch(id)) {
      throw const UpiQrException('This QR has no valid UPI ID');
    }
    if ((tags['53'] ?? '356') != '356') throw const UpiQrException('This QR is not in rupees');
    final reference = _tlv(tags['27'] ?? '')['01'] ?? '';
    return _fromQuery([
      'pa=$id',
      'pn=${Uri.encodeComponent(tags['59'] ?? '')}',
      if ((tags['52'] ?? '').isNotEmpty) 'mc=${tags['52']}',
      if (reference.isNotEmpty) 'tr=${Uri.encodeComponent(reference)}',
      if (_minor(tags['54']) != null) 'am=${tags['54']}',
      'cu=INR',
    ].join('&'));
  }

  static Map<String, String> _tlv(String text) {
    final out = <String, String>{};
    var at = 0;
    while (at + 4 <= text.length) {
      final length = int.tryParse(text.substring(at + 2, at + 4));
      if (length == null || at + 4 + length > text.length) break;
      out[text.substring(at, at + 2)] = text.substring(at + 4, at + 4 + length);
      at += 4 + length;
    }
    return out;
  }

  /// Shops' QRs often leave the merchant code out, but their providers name the UPI IDs in
  /// known ways. A shop not recognised here is still payable, the way a person is.
  static final _shopId = RegExp(r'^(paytmqr|paytm\.|bharatpe|gpay-\d|q\d{6,}@|vyapar\.)|@okbiz|[.@]rzp', caseSensitive: false);

  static PayeeKind _kindOf(String id, String code) =>
      (int.tryParse(code) ?? 0) > 0 || _shopId.hasMatch(id) ? PayeeKind.merchant : PayeeKind.person;

  static int? _minor(String? text) {
    final value = double.tryParse(text ?? '');
    if (value == null || !value.isFinite || value <= 0) return null;
    return (value * 100).round();
  }

  static String _decode(String value) {
    try {
      return Uri.decodeQueryComponent(value).trim();
    } on ArgumentError {
      return value; // a stray % in a name
    } on FormatException {
      return value;
    }
  }
}
