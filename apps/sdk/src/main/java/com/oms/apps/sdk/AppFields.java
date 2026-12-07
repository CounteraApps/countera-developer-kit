package com.oms.apps.sdk;

import java.util.Map;

/**
 * Your app's own custom fields on Countera records (product, customer, order). They are stored on the record itself
 * (its custom fields, under your app id), shown to the merchant on that record as "From apps", and removed 30 days
 * after the merchant uninstalls your app.
 *
 * Declare the access you need in {@link EnterpriseApp#capabilities()}: {@code PRODUCT_FIELDS}, {@code CUSTOMER_FIELDS},
 * {@code ORDER_FIELDS}. You only ever see and change your own fields, never another app's or the record's other data.
 * Field names: letters, digits, _ (start with a letter, up to 40). Values: text (≤ 2000), numbers, true/false, or a list
 * of those (≤ 50 items). At most 50 fields and 16 kB per record per app. Each call counts as one ERP call.
 */
public interface AppFields {
    enum Record { PRODUCT, CUSTOMER, ORDER }

    /** Your fields on the record ({} when none). */
    Map<String, Object> get(Record record, String id) throws Exception;

    /** Merge: the given fields are set; a field set to null is removed. Returns your fields after the change. */
    Map<String, Object> set(Record record, String id, Map<String, Object> values) throws Exception;
}
