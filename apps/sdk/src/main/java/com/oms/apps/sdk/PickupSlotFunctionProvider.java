package com.oms.apps.sdk;

/**
 * A pickup-slot function (tier 4): a WebAssembly module that may hide some of the pickup times the store offers
 * online — never add or move one, so a hidden time simply is not offered and the store's own checks still hold.
 * Same module contract and limits as {@link DiscountFunctionProvider} (exports memory / alloc / run, no imports).
 *
 * <p>Input: {@code {"store":{"id":"…","timezone":"America/Los_Angeles"},"slots":[{"start":"2026-12-05T15:00",
 * "end":"2026-12-05T16:00","label":"3:00 PM – 4:00 PM","day":"Today"}],"settings":{…this app's settings…}}}
 *
 * <p>Output: {@code {"hide":["2026-12-05T15:00"]}} — the starts to hide; unknown starts are ignored. An empty list
 * hides nothing. If every slot would be hidden the store's list is kept (a function cannot close online pickup).
 */
public interface PickupSlotFunctionProvider {

    /** The bytes of the compiled {@code .wasm} module, read once per installed version. */
    byte[] pickupSlotFunction() throws Exception;
}
