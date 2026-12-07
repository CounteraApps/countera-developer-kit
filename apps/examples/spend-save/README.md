# Spend & Save — sample discount function (tier 4)

Spend at least `minimum` in the online store, get `off` taken off (defaults $50 / $5). Online carts only.

- The rule is `src/main/wasm/spend_save.wat` (WebAssembly text), compiled to `src/main/resources/spend_save.wasm`
  with Chicory's `Wat2Wasm` (`com.dylibso.chicory:wabt`) — any language that compiles to WebAssembly works.
- Contract (exports, input / output JSON, limits): `apps-sdk` → `DiscountFunctionProvider`.
- The platform runs the module in apps-service (`WasmFunction`: no imports, fresh instance per cart, 10 MB, fuel cap)
  when the gateway prices an online-store cart; the discount goes back through pricing as an order-level discount.
