import 'package:budget_mobile/engine/upi_qr.dart';
import 'package:budget_mobile/services/upi_service.dart';
import 'package:flutter_test/flutter_test.dart';

// Made-up payees only: the repository is public.
void main() {
  test('a shop QR with an amount opens as it was scanned', () {
    const link = 'upi://pay?pa=shop@okaxis&pn=Corner%20Shop&mc=5411&tr=A1&am=250.50&cu=INR';
    final p = UpiPayee.parse(link);
    expect((p.kind, p.id, p.name, p.amount, p.amountFixed), (PayeeKind.merchant, 'shop@okaxis', 'Corner Shop', 25050, true));
    expect(p.canOpenPayment, isTrue);
    expect(p.paymentLink(25050), link);
  });

  test('a missing amount is added, the rest stays as scanned', () {
    final p = UpiPayee.parse('UPI://pay?pa=paytmqr1abc@paytm&pn=Tea%2BCoffee&am=&cu=INR');
    expect((p.kind, p.amount, p.name), (PayeeKind.merchant, null, 'Tea+Coffee'));
    expect(p.paymentLink(1200), 'upi://pay?pa=paytmqr1abc@paytm&pn=Tea%2BCoffee&cu=INR&am=12.00');
  });

  test('a minimum lets the payer change the amount', () {
    final p = UpiPayee.parse('upi://pay?pa=fund@ybl&mc=8398&am=100&mam=50');
    expect((p.amountFixed, p.minAmount), (false, 5000));
    expect(p.paymentLink(7500), 'upi://pay?pa=fund@ybl&mc=8398&mam=50&am=75.00');
  });

  test('a signed link is never changed', () {
    const link = 'upi://pay?pa=shop@icici&mc=5411&mode=02&orgid=000000&sign=MEUCIQabc=';
    expect(UpiPayee.parse(link).paymentLink(9900), link);
  });

  test('a person is paid inside the UPI app, not by link', () {
    for (final raw in ['upi://pay?pa=asha@oksbi&pn=Asha&mc=0000&mode=02', 'asha@oksbi', 'upi://pay?pa=9876543210@ybl']) {
      final p = UpiPayee.parse(raw);
      expect((p.kind, p.canOpenPayment), (PayeeKind.person, false), reason: raw);
    }
  });

  test('mobile numbers', () {
    for (final raw in ['9876543210', '+91 98765 43210', 'tel:+919876543210', '09876543210']) {
      final p = UpiPayee.parse(raw);
      expect((p.kind, p.id, p.canOpenPayment), (PayeeKind.mobile, '9876543210', false), reason: raw);
    }
  });

  test('Bharat QR', () {
    String tlv(String tag, String v) => '$tag${'${v.length}'.padLeft(2, '0')}$v';
    final raw = tlv('00', '01') +
        tlv('01', '12') +
        tlv('26', tlv('00', 'A000000524') + tlv('01', 'shop@hdfcbank')) +
        tlv('27', tlv('00', 'A000000524') + tlv('01', 'REF 7')) +
        tlv('52', '5411') +
        tlv('53', '356') +
        tlv('54', '99.00') +
        tlv('59', 'Corner Shop');
    final p = UpiPayee.parse(raw);
    expect((p.kind, p.id, p.name, p.amount), (PayeeKind.merchant, 'shop@hdfcbank', 'Corner Shop', 9900));
    expect(p.paymentLink(9900), 'upi://pay?pa=shop@hdfcbank&pn=Corner%20Shop&mc=5411&tr=REF%207&am=99.00&cu=INR');
  });

  test('anything else is refused', () {
    for (final raw in [
      'https://example.com', 'asha@gmail.com', '1234567890', 'upi://pay?pn=Nobody', 'upi://pay?pa=a@b&pa=',
      'upi://mandate?pa=shop@ybl&am=1', 'upi://pay?pa=shop@ybl&cu=USD', '000201', '',
    ]) {
      expect(() => UpiPayee.parse(raw), throwsA(isA<UpiQrException>()), reason: raw);
    }
    expect(UpiPayee.parse('upi://pay?pa=asha@ybl&pn=100%&am=-5').name, '100%');
  });

  test('what UPI apps answer', () {
    expect(UpiService.readReply('txnId=1&responseCode=00&Status=SUCCESS&txnRef=2'), UpiResult.paid);
    expect(UpiService.readReply('txnId=1&Status=FAILURE'), UpiResult.failed);
    expect(UpiService.readReply('txnStatus=SUCCESS&Status=SUBMITTED'), UpiResult.unknown);
    expect(UpiService.readReply(null), UpiResult.unknown);
  });
}
