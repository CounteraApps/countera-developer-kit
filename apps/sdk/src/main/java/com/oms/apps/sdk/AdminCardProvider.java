package com.oms.apps.sdk;

import java.util.List;
import java.util.Set;

/**
 * Cards in the admin (Apps v2 A3): implement this on your {@link EnterpriseApp} to show a small read-only card on the
 * dashboard or on a product / order / customer / purchase-order page. The platform asks for a card when the page
 * opens, with a time budget (about 1.5 s) and the signed-in user's access (via {@link AppContext#services()}); slow or
 * failing cards are simply left out. Return values only — no side effects. Limits: 4 metrics, 8 rows, 80 characters
 * per text; anything beyond is cut.
 */
public interface AdminCardProvider {

    enum Surface { DASHBOARD, PRODUCT, ORDER, CUSTOMER, PURCHASE_ORDER }

    /** The cards this app offers and where each one shows. */
    List<CardDefinition> cards();

    /**
     * One card's content. entityId is the product / order / customer / PO id on those pages, null on the dashboard.
     * Return null to show nothing for this record.
     */
    Card card(String cardId, Surface surface, String entityId, AppContext context) throws Exception;

    record CardDefinition(String id, String title, Set<Surface> surfaces) {}

    /**
     * tone: "good", "warn", "bad" or null. link: a page of this app (its workspace path) or null. actions: up to 3
     * buttons, each running one of this app's declared actions; when that action declares a field named "entityId" it
     * receives the record's id. Use the shorter constructor when the card has no buttons.
     */
    record Card(String title, List<Metric> metrics, List<Row> rows, String note, String linkLabel, String linkPage, List<CardAction> actions) {
        public Card(String title, List<Metric> metrics, List<Row> rows, String note, String linkLabel, String linkPage) {
            this(title, metrics, rows, note, linkLabel, linkPage, List.of());
        }
    }

    record CardAction(String label, String actionId) {}

    record Metric(String label, String value, String tone) {}

    record Row(String label, String value) {}
}
