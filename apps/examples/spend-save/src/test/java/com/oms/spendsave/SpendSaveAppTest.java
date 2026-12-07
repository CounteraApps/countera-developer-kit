package com.oms.spendsave;

import com.dylibso.chicory.runtime.Instance;
import com.dylibso.chicory.wasm.Parser;
import org.junit.jupiter.api.Test;

import java.nio.charset.StandardCharsets;

import static org.junit.jupiter.api.Assertions.*;

class SpendSaveAppTest {

    static String run(String input) throws Exception {
        var instance = Instance.builder(Parser.parse(new SpendSaveApp().discountFunction())).build();
        byte[] in = input.getBytes(StandardCharsets.UTF_8);
        int ptr = (int) instance.export("alloc").apply(in.length)[0];
        instance.memory().write(ptr, in);
        long r = instance.export("run").apply(ptr, in.length)[0];
        return instance.memory().readString((int) (r >>> 32), (int) r);
    }

    @Test void defaultOfferOverFifty() throws Exception {
        assertEquals("{\"discounts\":[{\"title\":\"Spend $50.00, save $5.00\",\"amount\":5.00}]}",
                run("{\"cart\":{\"subtotal\":60,\"total\":54.50,\"lines\":[{\"sku\":\"A\",\"lineTotal\":54.50}]},\"settings\":{}}"));
    }

    @Test void belowTheMinimumNothingOff() throws Exception {
        assertEquals("{\"discounts\":[]}", run("{\"cart\":{\"total\":49.99},\"settings\":{}}"));
    }

    @Test void settingsChangeTheOfferAndItNeverExceedsTheTotal() throws Exception {
        assertEquals("{\"discounts\":[{\"title\":\"Spend $10.00, save $2.50\",\"amount\":2.50}]}",
                run("{\"settings\":{\"minimum\":\"10\",\"off\":\"2.5\"},\"cart\":{\"total\":12}}"));
        assertEquals("{\"discounts\":[{\"title\":\"Spend $1.00, save $3.99\",\"amount\":3.99}]}",
                run("{\"settings\":{\"minimum\":\"1\",\"off\":\"20\"},\"cart\":{\"total\":3.99}}"));
    }

    @Test void lineTotalsAndSubtotalAreNotMistakenForTheTotal() throws Exception {
        assertEquals("{\"discounts\":[]}", run("{\"cart\":{\"subtotal\":80,\"lines\":[{\"lineTotal\":80}],\"total\":20},\"settings\":{}}"));
    }
}
