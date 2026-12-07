package com.oms.apps.sdk;

import java.util.List;
import java.util.Map;

public interface EnterpriseApp {
    Descriptor descriptor();

    default Page page() { return new Page("workspace", descriptor().name(), "Open this app's workspace to get started."); }

    record Page(String path, String title, String description) {}

    default List<Field> configurationFields() { return List.of(); }

    default List<ConfigurationControl> configurationControls() {
        return configurationFields().stream().map(field -> new ConfigurationControl(field.name(), field.label(), field.required(),
                "secret", null, List.of(), null, null, null)).toList();
    }

    default void validateConfiguration(Map<String, String> values) {}

    default Map<String, Object> processResult(String action, Map<String, String> input,
                                              Map<String, Object> result, AppContext context) throws Exception { return result; }

    record Choice(String value, String label) {}

    record ConfigurationControl(String name, String label, boolean required, String type, String defaultValue,
                                List<Choice> choices, String minimum, String maximum, String step) {}

    default java.util.Set<ServiceApi.Operation> capabilities() { return java.util.Set.of(); }

    default Map<ServiceApi.Operation, Map<String, String>> configuredServices(Map<String, String> configuration) { return Map.of(); }

    default java.util.Set<String> readOnlyActions() { return java.util.Set.of(); }

    default FeedDefinition feedDefinition() { return null; }

    default int activeFeedLimit() { return 0; }

    default List<String> feedExportColumns() {
        return feedDefinition() == null ? List.of() : feedDefinition().columns();
    }

    default Map<String, Object> feedExportRow(Map<String, Object> values) {
        return new java.util.LinkedHashMap<>(values);
    }

    default List<Map<String, String>> feedTemplateRows() { return List.of(); }

    default Map<String, String> normalizeFeed(Map<String, String> input) { return Map.copyOf(input); }

    default String feedKey(Map<String, String> input) { return input.get(feedDefinition().keyField()); }

    record FeedDefinition(String action, String keyField, List<Field> fields, List<String> columns) {}

    Map<String, Object> execute(String action, Map<String, String> input, AppContext context) throws Exception;

    record Descriptor(String id, String name, String version, int apiVersion,
                      List<Action> actions, List<String> columns) {}

    record Action(String id, String label, List<Field> fields) {}

    record Field(String name, String label, boolean required, String type, List<Choice> choices, String defaultValue) {
        public Field(String name, String label, boolean required) {
            this(name, label, required, "text", List.of(), null);
        }
    }
}
