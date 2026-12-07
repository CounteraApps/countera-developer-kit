package com.oms.apps.sdk;

import java.net.URI;
import java.util.UUID;

public interface AppContext {
    UUID companyId();

    default boolean readOnly() { return false; }

    /** Your app's own custom fields on products, customers and orders (declare PRODUCT_FIELDS / CUSTOMER_FIELDS / ORDER_FIELDS). */
    default AppFields fields() { throw new UnsupportedOperationException("App fields are not available in this Countera version"); }

    default java.util.Map<String, String> configuration() { return java.util.Map.of(); }

    /**
     * Usage-priced apps: count billable units (messages sent, labels printed…) for this company. Countera totals them per
     * month and bills the merchant from the listing's unit price. Free / monthly apps can ignore it. Never throws.
     */
    default void recordUsage(long units) { }

    /**
     * The stores the merchant chose for this app ("Where & who"). Empty = every store. Work only on these stores; ERP
     * reads for another store's location are refused.
     */
    default java.util.Set<UUID> stores() { return java.util.Set.of(); }

    /** This app's own records for this company (see {@link AppData}). */
    default AppData data() {
        throw new UnsupportedOperationException("App data is unavailable in this context");
    }

    default ServiceApi services() {
        throw new UnsupportedOperationException("ERP service access is unavailable in this context");
    }

    @Deprecated
    default String fetch(URI uri) throws Exception {
        throw new UnsupportedOperationException("This app uses legacy host fetching; upgrade it to an app-owned HTTP client");
    }
}
