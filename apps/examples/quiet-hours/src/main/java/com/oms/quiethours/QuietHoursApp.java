package com.oms.quiethours;

import com.oms.apps.sdk.AppContext;
import com.oms.apps.sdk.EnterpriseApp;
import com.oms.apps.sdk.PickupSlotFunctionProvider;
import com.oms.apps.sdk.Ui;

import java.io.InputStream;
import java.util.List;
import java.util.Map;

/**
 * Quiet Hours — the sample pickup-slot function (tier 4): no online pickups starting at or after a set hour.
 * The rule is the WebAssembly module src/main/resources/quiet_hours.wasm (source: src/main/wasm/quiet_hours.wat);
 * only that module runs, in the platform's sandbox, when the online store lists pickup times.
 */
public class QuietHoursApp implements EnterpriseApp, PickupSlotFunctionProvider {

    @Override
    public Descriptor descriptor() {
        return new Descriptor("quiet-hours", "Quiet Hours (online pickup times)", "0.1.0", 1,
                List.of(new Action("status", "See the rule", List.of())), List.of("rule"));
    }

    @Override
    public List<ConfigurationControl> configurationControls() {
        return List.of(new ConfigurationControl("after", "No pickups starting at or after (hour, 0–23)", false, "number", "19", List.of(), "0", "23", "1"));
    }

    @Override
    public Map<String, Object> execute(String action, Map<String, String> input, AppContext context) {
        String after = context.configuration().getOrDefault("after", "19");
        if (after == null || after.isBlank()) after = "19";
        int h = Integer.parseInt(after.strip().replaceAll("\\..*$", ""));
        String rule = "No online pickups starting at or after " + (h % 12 == 0 ? 12 : h % 12) + (h < 12 ? " AM" : " PM");
        return Map.of("rule", rule, Ui.KEY, Ui.blocks(Ui.banner("good", rule + ". The store's other times stay as they are.")));
    }

    @Override
    public byte[] pickupSlotFunction() throws Exception {
        try (InputStream in = QuietHoursApp.class.getResourceAsStream("/quiet_hours.wasm")) {
            if (in == null) throw new IllegalStateException("quiet_hours.wasm missing from the app");
            return in.readAllBytes();
        }
    }
}
