package com.oms.apps.sdk;

import java.util.Set;

/**
 * Platform events delivered to the app itself (Apps v2 A3) — no web server needed. Declare the events you want; the
 * platform calls {@link #onEvent} once per event for each company that has the app on, with a time budget (about 5 s)
 * and your app's limits. Events: order.created / updated / completed / cancelled / refunded, product.created / updated /
 * deleted, price.updated, promotion.created / updated, inventory.updated, customer.created / updated.
 * Delivery is at-least-once: make handling idempotent (the event JSON carries ids). Throwing marks the delivery failed
 * in the app's activity log (it counts toward health); it is not retried.
 */
public interface EventSubscriber {

    Set<String> events();

    void onEvent(String event, String eventJson, AppContext context) throws Exception;
}
