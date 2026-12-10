import { describe, expect, it, vi } from 'vitest';

import {
    buildRequestBody,
    chunk,
    FatalTinyFishError,
    FETCH_ENDPOINT,
    fetchBatch,
    normalizeUrls,
    toErrorItem,
    toResultItem,
} from '../src/tinyfish.js';

const jsonResponse = (status, body) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('normalizeUrls and chunk', () => {
    it('trims, drops blanks and duplicates, keeps order', () => {
        expect(
            normalizeUrls([' https://a.com ', '', 'https://b.com', 'https://a.com', { url: 'https://c.com' }]),
        ).toEqual(['https://a.com', 'https://b.com', 'https://c.com']);
        expect(normalizeUrls(undefined)).toEqual([]);
    });

    it('splits into requests of at most 10 URLs', () => {
        const urls = Array.from({ length: 23 }, (_, i) => `https://e.com/${i}`);
        expect(chunk(urls).map((c) => c.length)).toEqual([10, 10, 3]);
    });
});

describe('buildRequestBody', () => {
    it('sends only urls and format by default', () => {
        expect(buildRequestBody(['https://a.com'])).toEqual({ urls: ['https://a.com'], format: 'markdown' });
    });

    it('maps the optional inputs to the API field names', () => {
        expect(
            buildRequestBody(['https://a.com'], {
                format: 'html',
                links: true,
                imageLinks: true,
                pageMetadata: true,
                ttl: 0,
                perUrlTimeoutMs: 200000,
            }),
        ).toEqual({
            urls: ['https://a.com'],
            format: 'html',
            links: true,
            image_links: true,
            page_metadata: true,
            ttl: 0,
            per_url_timeout_ms: 110000,
        });
    });

    it('rejects an unknown format', () => {
        expect(() => buildRequestBody(['https://a.com'], { format: 'pdf' })).toThrow(FatalTinyFishError);
    });
});

describe('items', () => {
    it('keeps the fields the dataset schema names', () => {
        const item = toResultItem({
            url: 'https://a.com',
            final_url: 'https://a.com/',
            title: 'A',
            text: '# A',
            format: 'markdown',
            links: ['https://b.com'],
        });
        expect(item).toMatchObject({
            url: 'https://a.com',
            final_url: 'https://a.com/',
            title: 'A',
            text: '# A',
            error: null,
            links: ['https://b.com'],
        });
        expect(item).not.toHaveProperty('image_links');
    });

    it('turns a per-URL failure into an item with its error code', () => {
        expect(toErrorItem({ url: 'https://x.com', error: 'page_not_found', status: 404 })).toMatchObject({
            url: 'https://x.com',
            error: 'page_not_found',
            error_status: 404,
            text: null,
        });
    });
});

describe('fetchBatch', () => {
    it('POSTs to the TinyFish Fetch endpoint with the key header', async () => {
        const fetchImpl = vi.fn(async () =>
            jsonResponse(200, { results: [{ url: 'https://a.com', text: 'hi' }], errors: [] }),
        );
        const out = await fetchBatch(['https://a.com'], {}, { apiKey: 'k', fetchImpl });
        expect(out.results).toHaveLength(1);
        const [url, init] = fetchImpl.mock.calls[0];
        expect(url).toBe(FETCH_ENDPOINT);
        expect(init.method).toBe('POST');
        expect(init.headers['X-API-Key']).toBe('k');
        expect(JSON.parse(init.body)).toEqual({ urls: ['https://a.com'], format: 'markdown' });
    });

    it('returns per-URL errors from a 200 response', async () => {
        const fetchImpl = async () =>
            jsonResponse(200, {
                results: [],
                errors: [{ url: 'https://x.com', error: 'bot_blocked' }],
                request_id: 'r1',
            });
        const out = await fetchBatch(['https://x.com'], {}, { apiKey: 'k', fetchImpl });
        expect(out.errors[0].error).toBe('bot_blocked');
        expect(out.requestId).toBe('r1');
    });

    it('fails the run on 401', async () => {
        const fetchImpl = async () =>
            jsonResponse(401, { error: { code: 'INVALID_API_KEY', message: 'Invalid or expired API key' } });
        await expect(fetchBatch(['https://a.com'], {}, { apiKey: 'bad', fetchImpl })).rejects.toMatchObject({
            status: 401,
        });
    });

    it('does not retry an exhausted daily allowance', async () => {
        const fetchImpl = vi.fn(async () =>
            jsonResponse(429, {
                error: { code: 'RATE_LIMIT_EXCEEDED', message: 'm', details: { reason: 'free_allowance_exhausted' } },
            }),
        );
        await expect(fetchBatch(['https://a.com'], {}, { apiKey: 'k', fetchImpl, waitMs: 1 })).rejects.toBeInstanceOf(
            FatalTinyFishError,
        );
        expect(fetchImpl).toHaveBeenCalledTimes(1);
    });

    it('fails the run on 402 INSUFFICIENT_CREDITS', async () => {
        const fetchImpl = async () => jsonResponse(402, { error: { code: 'INSUFFICIENT_CREDITS', message: 'm' } });
        await expect(fetchBatch(['https://a.com'], {}, { apiKey: 'k', fetchImpl })).rejects.toMatchObject({
            status: 402,
            code: 'INSUFFICIENT_CREDITS',
        });
    });

    it('retries a 503 and then succeeds', async () => {
        const fetchImpl = vi
            .fn()
            .mockResolvedValueOnce(jsonResponse(503, { error: { code: 'SERVICE_UNAVAILABLE', message: 'm' } }))
            .mockResolvedValueOnce(jsonResponse(200, { results: [{ url: 'https://a.com' }], errors: [] }));
        const out = await fetchBatch(['https://a.com'], {}, { apiKey: 'k', fetchImpl, waitMs: 1 });
        expect(out.results).toHaveLength(1);
        expect(fetchImpl).toHaveBeenCalledTimes(2);
    });

    it('refuses to run without a key', async () => {
        await expect(fetchBatch(['https://a.com'], {}, { apiKey: '' })).rejects.toBeInstanceOf(FatalTinyFishError);
    });
});
