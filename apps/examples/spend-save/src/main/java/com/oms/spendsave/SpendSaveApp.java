package com.oms.spendsave;

import com.oms.apps.sdk.AppContext;
import com.oms.apps.sdk.DiscountFunctionProvider;
import com.oms.apps.sdk.EnterpriseApp;
import com.oms.apps.sdk.Ui;

import java.io.InputStream;
import java.util.List;
import java.util.Map;

/**
 * Spend &amp; Save — the sample discount function (tier 4): spend at least "minimum" online, get "off" taken off.
 * The rule itself is the WebAssembly module in src/main/resources/spend_save.wasm (source: src/main/wasm/spend_save.wat);
 * the platform runs only that module on carts, in its sandbox. This class just ships it and shows the settings.
 */
public class SpendSaveApp implements EnterpriseApp, DiscountFunctionProvider {

    @Override
    public Descriptor descriptor() {
        return new Descriptor("spend-save", "Spend & Save (online discount)", "0.1.0", 1,
                List.of(new Action("status", "See the offer", List.of())), List.of("offer"));
    }

    @Override
    public List<ConfigurationControl> configurationControls() {
        return List.of(
                new ConfigurationControl("minimum", "Spend at least ($)", false, "number", "50", List.of(), "1", "10000", "0.01"),
                new ConfigurationControl("off", "Take off ($)", false, "number", "5", List.of(), "0.01", "1000", "0.01"));
    }

    @Override
    public Map<String, Object> execute(String action, Map<String, String> input, AppContext context) {
        Map<String, String> c = context.configuration();
        String min = blank(c.get("minimum")) ? "50" : c.get("minimum").strip();
        String off = blank(c.get("off")) ? "5" : c.get("off").strip();
        String offer = "Spend $" + min + " online, save $" + off;
        return Map.of("offer", offer, Ui.KEY, Ui.blocks(
                Ui.banner("good", offer + ". Applied to online-store carts automatically; never at the register."),
                Ui.stats(Ui.stat("Spend at least", "$" + min, null), Ui.stat("Take off", "$" + off, null))));
    }

    @Override
    public byte[] discountFunction() throws Exception {
        try (InputStream in = SpendSaveApp.class.getResourceAsStream("/spend_save.wasm")) {
            if (in == null) throw new IllegalStateException("spend_save.wasm missing from the app");
            return in.readAllBytes();
        }
    }

    private static boolean blank(String s) { return s == null || s.isBlank(); }
}
