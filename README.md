# Countera developer kit

Build for grocery and retail stores that run on Countera: online store themes, store plugins, and apps.

| What | Where | Get it |
|---|---|---|
| Themes (Liquid) — Fresh Market, Everyday Value, Spice Bazaar, Clean Minimal, Bold Deals | `themes/` | `npx @countera/cli theme init my-theme --from fresh-market` |
| Plugins — chat, analytics, buttons (blocks, sandboxed pixels, embeds) | `plugins/` | `npx @countera/cli plugin check plugins/<id>` |
| CLI — preview against a sample store, check (incl. WCAG 2.1 AA), package | `packages/cli` | `npm i -D @countera/cli` |
| Apps SDK (Java 21) — admin actions, cards, jobs, events, payments, delivery rates | `apps/sdk` | `ai.countera:apps-sdk:1.0.0` |
| Functions (WebAssembly) — discounts, pickup times, product suggestions | `apps/examples` | one `.wasm` file, any language |

```bash
npm install
npx countera theme dev themes/fresh-market      # http://localhost:9292/?store=dev
cd apps && mvn -q test                           # SDK + the three function examples
```

**Docs:** https://developers.countera.ai — Themes, Plugins, Apps, Functions, Reference, Standards.
**API version:** `2027-01` (stable). Each apiVersion is supported for at least 12 months after the next one ships.
**Publishing to every Countera store:** request a developer account at https://developers.countera.ai; Countera reviews
every app and theme before it reaches the App Store. Free themes and plugins arrive as pull requests here (see
[CONTRIBUTING.md](CONTRIBUTING.md)).

MIT © Artha Retail Solutions Corporation
