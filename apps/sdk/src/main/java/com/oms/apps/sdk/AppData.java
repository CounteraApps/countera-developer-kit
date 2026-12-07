package com.oms.apps.sdk;

import java.util.List;
import java.util.Map;
import java.util.Optional;

/**
 * The app's own data (Apps v2 A3): small JSON records kept by Countera for this app and company only — no other app or
 * company can read them. collection and key: a-z, 0-9, _ - . : (collection up to 40, key up to 120). Limits: 16 KB per
 * record, 10,000 records per app and company, list pages of up to 100.
 */
public interface AppData {

    record Entry(String key, Map<String, Object> value, String updatedAt) {}

    Optional<Map<String, Object>> get(String collection, String key);

    void put(String collection, String key, Map<String, Object> value);

    boolean delete(String collection, String key);

    /** Records whose key starts with prefix ("" = all), ordered by key, starting after `after` (null = from the start). */
    List<Entry> list(String collection, String prefix, String after, int limit);
}
