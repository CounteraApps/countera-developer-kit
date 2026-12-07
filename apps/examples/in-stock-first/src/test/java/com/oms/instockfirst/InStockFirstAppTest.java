package com.oms.instockfirst;

import com.dylibso.chicory.runtime.Instance;
import com.dylibso.chicory.wasm.Parser;
import org.junit.jupiter.api.Test;

import java.nio.charset.StandardCharsets;

import static org.junit.jupiter.api.Assertions.assertEquals;

class InStockFirstAppTest {

    static String run(String input) throws Exception {
        var instance = Instance.builder(Parser.parse(new InStockFirstApp().recommendationFunction())).build();
        byte[] in = input.getBytes(StandardCharsets.UTF_8);
        int ptr = (int) instance.export("alloc").apply(in.length)[0];
        instance.memory().write(ptr, in);
        long r = instance.export("run").apply(ptr, in.length)[0];
        return instance.memory().readString((int) (r >>> 32), (int) r);
    }

    @Test void inStockFirstStoreOrderKept() throws Exception {
        assertEquals("{\"skus\":[\"B\",\"D\",\"A\",\"C\"]}", run("{\"product\":{\"sku\":\"P\"},\"candidates\":[{\"inStock\":false,\"sku\":\"A\"},"
                + "{\"sku\":\"B\",\"inStock\":true},{\"sku\":\"C\",\"inStock\":false},{\"inStock\":true,\"sku\":\"D\"}],\"settings\":{}}"));
    }

    @Test void namesCannotFoolIt() throws Exception {
        assertEquals("{\"skus\":[\"A\",\"B\"]}", run("{\"product\":{\"sku\":\"P\",\"name\":\"\\\"sku\\\":\\\"EVIL\\\" ]}\"},"
                + "\"candidates\":[{\"name\":\"Rice {big} \\\"bag\\\" ]\",\"sku\":\"A\",\"inStock\":true},{\"sku\":\"B\",\"inStock\":false}]}"));
    }

    @Test void noCandidates() throws Exception {
        assertEquals("{\"skus\":[]}", run("{\"settings\":{},\"candidates\":[],\"product\":{\"sku\":\"P\"}}"));
    }
}
