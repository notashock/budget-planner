# 0113: Screens pour in, presses tick, and Back goes to Plan

Status: proposed (asked for by Ashok, 2 Jan 2027). Changes the haptics rule of 0090 and the web's Back order.

## Decision

- Switching tabs on a phone: the new screen pours in over the old one behind a curved edge that starts at the dock, from the side of the tapped tab, in 380 ms without a bounce. Both screens move as finished pictures, so nothing in them is painted again. Android: `TabPour`. Web: a view transition (`utils/liquid.js`); wide windows and browsers without it keep the short slide.
- The dock's selection is a drop. Its back end rides a slower spring, so it stretches and thins on the way. The shapes are the same in `widgets/liquid.dart` and `utils/liquid.js`.
- A swipe along the dock takes the drop with it. The tab it is let go on opens; a short swipe opens the next one. It ticks as the drop reaches another tab.
- Every press on something that can be pressed gives the lightest tick, from one place per app (`widgets/press_tick.dart`, `utils/pressHaptics.js`). It comes when the finger lifts, so scrolling is silent, and not on top of a haptic the press already gave. Text fields are silent.
- Back closes what is open (a sheet, a page over a tab), then goes to Plan from any tab. Only on Plan does it leave the app. The web used to go back through the visited tabs.
- Reduced motion turns the pour and the drop's flow off.

## Consequences

- While a switch runs, the leaving screen has a blur of its own, so there is one more blur for 380 ms.
- iPhone browsers have no vibration.
