# Quiet Hours — sample pickup-slot function (tier 4)

Hides online pickup times that start at or after `after` (hour 0–23, store time; default 19 = 7 PM).

- Rule: `src/main/wasm/quiet_hours.wat`, compiled to `src/main/resources/quiet_hours.wasm` with Chicory `Wat2Wasm`.
- Contract: `apps-sdk` → `PickupSlotFunctionProvider` (hide only; a function can never add a time or hide them all).
