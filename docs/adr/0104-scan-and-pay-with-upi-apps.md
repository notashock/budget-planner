# 0104: Scan and pay with the phone's UPI apps

Status: proposed (asked for by Ashok, 31 Dec 2026).

## Context

Ashok wants to start a payment from the app instead of finding it afterwards in SMS or email: scan a QR, take the amount from it or ask, open the chosen UPI app on its payment page, then log the spend.

What is allowed:

- An installed UPI app tells others only that it opens `upi://pay` links. It publishes no list of features.
- NPCI's consolidated circular NPCI/UPI/CC/01 (18 Sep 2026), 7.9: "Payer PSP shall ensure that P2P intent-based transactions are not allowed" and "Payee PSP shall not allow intent-based transactions for offline non-verified merchants." So a link to a person's UPI ID is refused, often with a misleading bank limit message.
- A phone number becomes a UPI ID only through NPCI's mapper (5.2), which only UPI members can use.

## Decision

- **Scanner:** Google's code scanner, run by Play services: no camera permission and hardly any size. It is fetched once per phone, so the first scan may say it is downloading.
- **Payee:** `engine/upi_qr.dart` reads UPI links, Bharat QR, a bare UPI ID and an Indian mobile number. A merchant code, or a UPI ID shaped like a known shop provider's, makes it a shop. Everything else is a person.
- **Shop:** the scanned link opens in the chosen app. Only a missing or changeable amount is written into it. A signed link is never changed.
- **Person or phone number:** the UPI ID or number is copied and the app is opened. We don't send a link that has to be refused, and never dress a person up as a shop.
- **Apps:** read from Android on every scan (`UpiPay.kt`), so a new one just appears. They keep one order, so a habit doesn't tap the wrong one.
- **Afterwards:** a success opens the entry sheet filled in; a failure says so; anything else asks whether it went through. Saving stays the user's tap. The open payment is kept on the phone, so the question survives Android closing the app, and goes away on sign-out.

## Consequences

- Nothing changes on the server.
- A payment logged this way can still show up in Detected when SMS capture is on.
- The status a UPI app returns is not proof of payment. It only decides which screen comes next.
- A shop its provider hasn't verified is refused by the UPI app even though we open it.
