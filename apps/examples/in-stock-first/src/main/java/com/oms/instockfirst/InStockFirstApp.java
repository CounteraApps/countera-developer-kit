package com.oms.instockfirst;

import com.oms.apps.sdk.AppContext;
import com.oms.apps.sdk.EnterpriseApp;
import com.oms.apps.sdk.RecommendationFunctionProvider;
import com.oms.apps.sdk.Ui;

import java.io.InputStream;
import java.util.List;
import java.util.Map;

/**
 * In Stock First — the sample recommendations function (tier 4): beside a product, the products this store has in
 * stock come first. The rule is src/main/resources/in_stock_first.wasm (source: src/main/wasm/in_stock_first.wat).
 */
public class InStockFirstApp implements EnterpriseApp, RecommendationFunctionProvider {

    @Override
    public Descriptor descriptor() {
        return new Descriptor("in-stock-first", "In Stock First (product suggestions)", "0.1.0", 1,
                List.of(new Action("status", "See the rule", List.of())), List.of("rule"));
    }

    @Override
    public Map<String, Object> execute(String action, Map<String, String> input, AppContext context) {
        String rule = "Beside each product online, items in stock at the store are shown first";
        return Map.of("rule", rule, Ui.KEY, Ui.blocks(Ui.banner("good", rule + ".")));
    }

    @Override
    public byte[] recommendationFunction() throws Exception {
        try (InputStream in = InStockFirstApp.class.getResourceAsStream("/in_stock_first.wasm")) {
            if (in == null) throw new IllegalStateException("in_stock_first.wasm missing from the app");
            return in.readAllBytes();
        }
    }
}
