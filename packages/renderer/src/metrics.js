// Prometheus metrics for the store renderer, served on an internal port only (never through Traefik/CDN).
// Two kinds: how the renderer runs (request latency per route, gateway calls) and what shoppers do per store
// (the ecommerce funnel: views, searches, add to cart, checkout, orders and their value, declined cards).
// A tiny exporter (text format 0.0.4), no dependency.
import http from 'node:http';

const BUCKETS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10];
const esc = (v) => String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, ' ');
const key = (labels) => Object.keys(labels).sort().map((k) => `${k}="${esc(labels[k])}"`).join(',');

export function createMetrics() {
    const counters = new Map();   // name -> {help, series: Map(labelKey -> value)}
    const hists = new Map();      // name -> {help, series: Map(labelKey -> {buckets[], sum, count})}
    const MAX_SERIES = 5000;      // a cap so an odd label never eats memory

    const counter = (name, help) => { if (!counters.has(name)) counters.set(name, { help, series: new Map() }); return counters.get(name); };
    const hist = (name, help) => { if (!hists.has(name)) hists.set(name, { help, series: new Map() }); return hists.get(name); };

    const api = {
        inc(name, help, labels = {}, by = 1) {
            const c = counter(name, help); const k = key(labels);
            if (!c.series.has(k) && c.series.size >= MAX_SERIES) return;
            c.series.set(k, (c.series.get(k) || 0) + by);
        },
        observe(name, help, labels, seconds) {
            const h = hist(name, help); const k = key(labels);
            let s = h.series.get(k);
            if (!s) { if (h.series.size >= MAX_SERIES) return; s = { buckets: BUCKETS.map(() => 0), sum: 0, count: 0 }; h.series.set(k, s); }
            BUCKETS.forEach((b, i) => { if (seconds <= b) s.buckets[i]++; });
            s.sum += seconds; s.count++;
        },
        render() {
            const out = [];
            for (const [name, c] of counters) {
                out.push(`# HELP ${name} ${c.help}`, `# TYPE ${name} counter`);
                for (const [k, v] of c.series) out.push(`${name}${k ? `{${k}}` : ''} ${v}`);
            }
            for (const [name, h] of hists) {
                out.push(`# HELP ${name} ${h.help}`, `# TYPE ${name} histogram`);
                for (const [k, s] of h.series) {
                    const pre = k ? `${k},` : '';
                    BUCKETS.forEach((b, i) => out.push(`${name}_bucket{${pre}le="${b}"} ${s.buckets[i]}`));
                    out.push(`${name}_bucket{${pre}le="+Inf"} ${s.count}`, `${name}_sum${k ? `{${k}}` : ''} ${s.sum}`, `${name}_count${k ? `{${k}}` : ''} ${s.count}`);
                }
            }
            const mem = process.memoryUsage();
            out.push('# TYPE storefront_process_resident_memory_bytes gauge', `storefront_process_resident_memory_bytes ${mem.rss}`);
            out.push('# TYPE storefront_process_uptime_seconds gauge', `storefront_process_uptime_seconds ${process.uptime()}`);
            return out.join('\n') + '\n';
        },
        // shopper funnel, per store
        event(store, event, extra = {}) { api.inc('storefront_events_total', 'Shopper events per store (page views, searches, add to cart, checkout, orders, declines)', { store: store || 'unknown', event, ...extra }); },
        orderValue(store, kind, amount) {
            if (Number.isFinite(amount) && amount > 0) api.inc('storefront_order_value_dollars_total', 'Value of orders placed online (USD)', { store: store || 'unknown', kind }, amount);
        },
        listen(port) {
            const srv = http.createServer((req, res) => {
                if (req.url !== '/metrics') { res.writeHead(404); res.end(); return; }
                res.writeHead(200, { 'content-type': 'text/plain; version=0.0.4' }); res.end(api.render());
            });
            srv.listen(port, '0.0.0.0');
            srv.unref();
            return srv;
        },
    };
    return api;
}
