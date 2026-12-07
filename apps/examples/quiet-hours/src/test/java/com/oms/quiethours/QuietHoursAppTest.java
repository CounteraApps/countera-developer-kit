package com.oms.quiethours;

import com.dylibso.chicory.runtime.Instance;
import com.dylibso.chicory.wasm.Parser;
import org.junit.jupiter.api.Test;

import java.nio.charset.StandardCharsets;

import static org.junit.jupiter.api.Assertions.assertEquals;

class QuietHoursAppTest {

    static String run(String input) throws Exception {
        var instance = Instance.builder(Parser.parse(new QuietHoursApp().pickupSlotFunction())).build();
        byte[] in = input.getBytes(StandardCharsets.UTF_8);
        int ptr = (int) instance.export("alloc").apply(in.length)[0];
        instance.memory().write(ptr, in);
        long r = instance.export("run").apply(ptr, in.length)[0];
        return instance.memory().readString((int) (r >>> 32), (int) r);
    }

    @Test void hidesSevenPmAndLaterByDefault() throws Exception {
        assertEquals("{\"hide\":[\"2026-12-05T19:00-08:00\",\"2026-12-05T20:00-08:00\"]}",
                run("{\"store\":{\"id\":\"s\"},\"slots\":[{\"start\":\"2026-12-05T15:00-08:00\"},{\"start\":\"2026-12-05T19:00-08:00\"},{\"start\":\"2026-12-05T20:00-08:00\"}],\"settings\":{}}"));
    }

    @Test void theHourComesFromSettings() throws Exception {
        assertEquals("{\"hide\":[\"2026-12-05T16:00-08:00\"]}",
                run("{\"settings\":{\"after\":\"16\"},\"slots\":[{\"start\":\"2026-12-05T15:00-08:00\"},{\"start\":\"2026-12-05T16:00-08:00\"}]}"));
    }

    @Test void morningTimesStay() throws Exception {
        assertEquals("{\"hide\":[]}", run("{\"slots\":[{\"start\":\"2026-12-05T09:00-08:00\"}],\"settings\":{}}"));
    }
}
