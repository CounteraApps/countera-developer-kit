package com.oms.apps.sdk;

import java.math.BigDecimal;
import java.util.List;

/**
 * A shipping provider app (D6): implement this on your {@link EnterpriseApp} to quote delivery rates for
 * online orders. The platform calls it server-side with a time budget (about 2 s), checks what comes back,
 * caches quotes briefly and falls back when the app is slow or fails — so return values only: no side effects,
 * no label purchase here. The {@link AppContext} carries the company and this app's own settings only.
 */
public interface ShippingRateProvider {

    List<Rate> rates(RateRequest request, AppContext context) throws Exception;

    /** What is being shipped: from the shopper's store to an address; money in the currency given. */
    record RateRequest(String storeId, String country, String state, String postalCode,
                       BigDecimal subtotal, BigDecimal weightLb, int itemCount, String currency) {}

    /**
     * One option the shopper can pick. code: a-z, 0-9, _ or - (up to 40); label up to 60 characters;
     * amount 0–1000 (2 decimals); delivery days 0–60 (null when unknown).
     */
    record Rate(String code, String label, BigDecimal amount, boolean taxable, Integer minDays, Integer maxDays) {}
}
