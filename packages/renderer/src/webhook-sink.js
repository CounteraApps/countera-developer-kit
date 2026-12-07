// DEV-only webhook receiver (decision D23) for the end-to-end app-webhook test: an HTTPS endpoint Countera owns.
// Off unless STOREFRONT_WEBHOOK_SINK=true (only DEV's tenant override sets it) — production never registers the route.
//   POST <base>/_dev/webhook-sink/<box>   keeps the raw body + headers (newest 25 per box, 64 KB each, 20 boxes, in memory)
//   GET  <base>/_dev/webhook-sink/<box>   what arrived, newest first
// <box> is a long random id the tester makes up, so one test's deliveries are only readable by whoever knows it.
// Nothing is verified here on purpose: the test reads the raw body + signature headers and checks them itself.
const BOX = /^[A-Za-z0-9_-]{16,64}$/;
const KEEP = 25;
const BOXES = 20;
const MAX_BODY = 64 * 1024;

export function registerWebhookSink(app) {
    const boxes = new Map(); // box -> [{at, headers, body}]
    app.register(async (scope) => {
        // raw text for every content type, so the bytes the signature covers are exactly what was sent
        scope.removeAllContentTypeParsers();
        scope.addContentTypeParser('*', { parseAs: 'string', bodyLimit: MAX_BODY }, (req, body, done) => done(null, body));

        scope.post('/_dev/webhook-sink/:box', async (req, reply) => {
            const { box } = req.params;
            if (!BOX.test(box)) return reply.code(400).type('text/plain').send('box id: 16-64 of A-Z a-z 0-9 _ -');
            if (!boxes.has(box)) {
                if (boxes.size >= BOXES) boxes.delete(boxes.keys().next().value); // oldest box goes
                boxes.set(box, []);
            }
            const headers = {};
            for (const [k, v] of Object.entries(req.headers)) {
                if (/^(x-|content-type$|user-agent$)/.test(k) && !/^x-(forwarded|real-ip|cs-)/.test(k)) headers[k] = String(v).slice(0, 512);
            }
            const list = boxes.get(box);
            list.unshift({ at: new Date().toISOString(), headers, body: typeof req.body === 'string' ? req.body : '' });
            list.length = Math.min(list.length, KEEP);
            return reply.code(200).header('cache-control', 'no-store').send({ received: true });
        });

        scope.get('/_dev/webhook-sink/:box', async (req, reply) => {
            const { box } = req.params;
            if (!BOX.test(box)) return reply.code(400).type('text/plain').send('box id: 16-64 of A-Z a-z 0-9 _ -');
            return reply.header('cache-control', 'no-store').header('x-robots-tag', 'noindex').send({ deliveries: boxes.get(box) || [] });
        });
    });
}
