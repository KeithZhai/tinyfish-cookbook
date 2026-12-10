import { Actor, log } from 'apify';

import { chunk, FatalTinyFishError, fetchBatch, normalizeUrls, toErrorItem, toResultItem } from './tinyfish.js';

await Actor.init();

let stopping = false;
Actor.on('aborting', async () => {
    stopping = true;
    await Actor.exit();
});

const input = (await Actor.getInput()) ?? {};
const apiKey = (input.tinyfishApiKey ?? process.env.TINYFISH_API_KEY ?? '').trim();
const urls = normalizeUrls(input.urls);

if (!apiKey) {
    await Actor.fail('Add your TinyFish API key in the "TinyFish API key" input field.');
}
if (urls.length === 0) {
    await Actor.fail('Add at least one URL in the "URLs" input field.');
}

const options = {
    format: input.format ?? 'markdown',
    links: Boolean(input.links),
    imageLinks: Boolean(input.imageLinks),
    pageMetadata: Boolean(input.pageMetadata),
    ttl: input.ttl,
    perUrlTimeoutMs: input.perUrlTimeoutMs,
};

const batches = chunk(urls);
log.info(`Fetching ${urls.length} URL(s) in ${batches.length} request(s) of up to 10`);

let fetched = 0;
let failed = 0;
try {
    for (const [index, batch] of batches.entries()) {
        if (stopping) break;
        const { results, errors, requestId } = await fetchBatch(batch, options, { apiKey, log });
        const items = [...results.map(toResultItem), ...errors.map(toErrorItem)];
        if (items.length) await Actor.pushData(items);
        fetched += results.length;
        failed += errors.length;
        log.info(
            `Request ${index + 1}/${batches.length}: ${results.length} fetched, ${errors.length} failed${
                requestId ? ` (request_id ${requestId})` : ''
            }`,
        );
    }
} catch (err) {
    if (err instanceof FatalTinyFishError) {
        await Actor.fail(err.message);
    }
    throw err;
}

const summary = `Done: ${fetched} page(s) fetched, ${failed} URL(s) failed (see the "error" field).`;
log.info(summary);
await Actor.setStatusMessage(summary);
await Actor.exit();
