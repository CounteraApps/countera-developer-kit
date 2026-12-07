package com.oms.apps.sdk;

/**
 * A discount function (tier 4, like other platforms' checkout functions): the app ships a compiled WebAssembly
 * module and the platform runs it in a sandbox on every online-store cart. Only the module runs per cart — no
 * Java code of the app is called — so it has no network, no files, no clock and no ERP access: JSON in, JSON out.
 *
 * <p>Module contract (any language that compiles to WebAssembly):
 * <ul>
 *   <li>exports {@code memory}, {@code alloc(len: i32) -> i32} and {@code run(ptr: i32, len: i32) -> i64};</li>
 *   <li>no imports at all;</li>
 *   <li>the platform calls {@code alloc} for the input, writes the UTF-8 input JSON there and calls {@code run};
 *       {@code run} returns {@code (outPtr << 32) | outLen} of the UTF-8 output JSON in its memory;</li>
 *   <li>limits: 10 MB memory, 64 KB in and out, a fixed instruction budget; a module that breaks a limit, traps
 *       or answers badly is skipped and the cart is priced as if it were not installed.</li>
 * </ul>
 *
 * <p>Input: {@code {"cart":{"currency":"USD","storeId":"…","signedIn":true,"subtotal":12.50,"total":11.25,
 * "lines":[{"sku":"…","productId":"…","categoryId":"…","quantity":2,"unitPrice":2.50,"lineTotal":4.50}]},
 * "settings":{…this app's settings for the company…}}} — lineTotal and total are after the store's own promotions.
 *
 * <p>Output: {@code {"discounts":[{"title":"Spend $50, save $5","amount":5.00}]}} — at most 5, title up to 60
 * characters, amounts 2 decimals; together never more than the cart total. An empty list means no discount.
 */
public interface DiscountFunctionProvider {

    /** The bytes of the compiled {@code .wasm} module, read once per installed version. */
    byte[] discountFunction() throws Exception;
}
