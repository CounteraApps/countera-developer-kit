package com.oms.apps.sdk;

import java.util.*;

/**
 * UI kit for app results (Apps v2 A3): put {@code Ui.blocks(...)} under the key {@link #KEY} in what an action returns
 * and the admin draws it with Countera's own components — banners, stat tiles, tables, key/value lists and links to
 * this app's pages — so app screens look native without shipping any front-end code. Unknown or oversized blocks are
 * dropped by the admin. Limits: 20 blocks, tables 8 columns × 200 rows, text 200 characters.
 *
 * <pre>
 * return Map.of(Ui.KEY, Ui.blocks(
 *     Ui.banner("good", "Prices checked"),
 *     Ui.stats(Ui.stat("Checked", "120", null), Ui.stat("Changed", "4", "warn")),
 *     Ui.table(List.of("SKU", "Old", "New"), rows)));
 * </pre>
 */
public final class Ui {
    public static final String KEY = "_ui";

    private Ui() {}

    public static List<Map<String, Object>> blocks(Map<String, Object>... blocks) { return List.of(blocks); }

    /** tone: "info", "good", "warn" or "bad". */
    public static Map<String, Object> banner(String tone, String text) { return Map.of("type", "banner", "tone", tone, "text", text); }

    public static Map<String, Object> heading(String text) { return Map.of("type", "heading", "text", text); }

    public static Map<String, Object> text(String text) { return Map.of("type", "text", "text", text); }

    /** tone: "good", "warn", "bad" or null. */
    public static Map<String, Object> stat(String label, String value, String tone) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("label", label); m.put("value", value); m.put("tone", tone);
        return m;
    }

    @SafeVarargs
    public static Map<String, Object> stats(Map<String, Object>... items) { return Map.of("type", "stats", "items", List.of(items)); }

    public static Map<String, Object> table(List<String> columns, List<List<String>> rows) { return Map.of("type", "table", "columns", columns, "rows", rows); }

    /** Label → value pairs in order. */
    public static Map<String, Object> keyValues(Map<String, String> pairs) {
        List<Map<String, String>> items = new ArrayList<>();
        pairs.forEach((k, v) -> items.add(Map.of("label", k, "value", v == null ? "" : v)));
        return Map.of("type", "keyValues", "items", items);
    }

    /** A link to one of this app's own pages (its workspace path). */
    public static Map<String, Object> link(String label, String appPage) { return Map.of("type", "link", "label", label, "page", appPage); }
}
