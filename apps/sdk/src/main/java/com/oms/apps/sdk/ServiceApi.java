package com.oms.apps.sdk;

import java.util.Map;

public interface ServiceApi {
    String AUTOMATION_USERNAME = "ERP_AUTOMATION_USERNAME";
    String AUTOMATION_PASSWORD = "ERP_AUTOMATION_PASSWORD";

    enum Operation {
        PRODUCT_READ, INVENTORY_READ, PURCHASE_ORDER_READ, PRICING_READ,
        MARKETPLACE_READ, SHIPPING_READ, ORDER_READ, CUSTOMER_READ,
        PRODUCT_PRICING_READ, VARIANT_PRICES_READ, VARIANT_SELLING_PRICE_UPDATE, STORE_SELLING_PRICE_UPDATE,
        PRODUCT_BARCODE_LOOKUP,
        PRODUCT_SEARCH, SEARCH_INTENT, SEARCH_INDEX_CONFIGURE, SEARCH_INDEX_STATUS,
        /** Keep the app's own custom fields on products / customers / orders — used through {@link AppContext#fields()}. */
        PRODUCT_FIELDS, CUSTOMER_FIELDS, ORDER_FIELDS
    }

    Map<String, Object> query(Operation operation, Map<String, String> arguments) throws Exception;
}
