package com.oms.apps.sdk;

/**
 * A recommendations function (tier 4): a WebAssembly module that picks and orders the products shown beside a
 * product in the online store ("More from …"). It chooses only among the candidates it is given — products this
 * store sells and has in its catalog — so it can never show something the store does not offer.
 * Same module contract and limits as {@link DiscountFunctionProvider} (exports memory / alloc / run, no imports).
 *
 * <p>Input: {@code {"product":{"sku":"…","name":"…","brand":"…","category":"…","price":3.99},
 * "candidates":[{"sku":"…","name":"…","brand":"…","category":"…","price":2.49,"inStock":true}],"settings":{…}}}
 *
 * <p>Output: {@code {"skus":["B2","A1"]}} — candidate SKUs in the order to show; unknown SKUs and repeats are
 * ignored. An empty list keeps the store's own order.
 */
public interface RecommendationFunctionProvider {

    /** The bytes of the compiled {@code .wasm} module, read once per installed version. */
    byte[] recommendationFunction() throws Exception;
}
