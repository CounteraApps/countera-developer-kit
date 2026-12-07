package com.oms.apps.sdk.tools;

import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;

/**
 * Packs a function app (tier 4) as one file: the compiled module plus its description in a {@code countera.app}
 * custom section. Upload the result on Apps → Install app, or publish it to the registry like a JAR.
 *
 * <pre>java -cp apps-sdk.jar com.oms.apps.sdk.tools.PackFunction my_rule.wasm app.json my-app-1.0.0.wasm</pre>
 *
 * app.json: {@code {"id":"my-app","name":"My app","version":"1.0.0","function":"discount.calculate",
 * "description":"…","settings":[{"name":"minimum","label":"Spend at least ($)","type":"number","default":"50"}]}}
 * — function is discount.calculate, pickup.slots or recommendations.products. Any earlier countera.app section is
 * replaced, so packing again with a new version is safe.
 */
public final class PackFunction {

    public static final String SECTION = "countera.app";

    private PackFunction() {}

    public static void main(String[] args) throws Exception {
        if (args.length != 3) {
            System.err.println("usage: PackFunction <module.wasm> <app.json> <out.wasm>");
            System.exit(2);
        }
        byte[] out = pack(Files.readAllBytes(Path.of(args[0])), Files.readString(Path.of(args[1])));
        Files.write(Path.of(args[2]), out);
        System.out.println("wrote " + args[2] + " (" + out.length + " bytes)");
    }

    /** The module with its countera.app section set to manifest (UTF-8 JSON). */
    public static byte[] pack(byte[] module, String manifest) {
        if (module.length < 8 || module[0] != 0x00 || module[1] != 0x61 || module[2] != 0x73 || module[3] != 0x6d) {
            throw new IllegalArgumentException("not a WebAssembly module");
        }
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        out.write(module, 0, 8);
        int p = 8;
        while (p < module.length) {                       // copy every section except an older countera.app
            int id = module[p] & 0xff;
            long[] size = uleb(module, p + 1);
            int start = (int) size[1];
            int end = start + (int) size[0];
            if (end > module.length) throw new IllegalArgumentException("truncated module");
            boolean ours = false;
            if (id == 0) {
                long[] nameLen = uleb(module, start);
                String name = new String(module, (int) nameLen[1], (int) nameLen[0], StandardCharsets.UTF_8);
                ours = SECTION.equals(name);
            }
            if (!ours) out.write(module, p, end - p);
            p = end;
        }
        byte[] name = SECTION.getBytes(StandardCharsets.UTF_8);
        byte[] body = manifest.getBytes(StandardCharsets.UTF_8);
        ByteArrayOutputStream sec = new ByteArrayOutputStream();
        writeUleb(sec, name.length);
        sec.writeBytes(name);
        sec.writeBytes(body);
        out.write(0);
        writeUleb(out, sec.size());
        out.writeBytes(sec.toByteArray());
        return out.toByteArray();
    }

    private static long[] uleb(byte[] b, int at) {
        long v = 0;
        int shift = 0, p = at;
        while (true) {
            if (p >= b.length || shift > 35) throw new IllegalArgumentException("bad length in module");
            int x = b[p++] & 0xff;
            v |= (long) (x & 0x7f) << shift;
            if ((x & 0x80) == 0) return new long[] {v, p};
            shift += 7;
        }
    }

    private static void writeUleb(ByteArrayOutputStream o, long v) {
        do { int x = (int) (v & 0x7f); v >>>= 7; if (v != 0) x |= 0x80; o.write(x); } while (v != 0);
    }
}
