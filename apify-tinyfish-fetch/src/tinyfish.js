// Calls the TinyFish Fetch API (https://docs.tinyfish.ai/tinyfetch/api/fetch).
// Kept free of Apify imports so the tests can run it with a stub `fetch`.

export const FETCH_ENDPOINT = 'https://api.fetch.tinyfish.ai';
export const MAX_URLS_PER_REQUEST = 10;
// The API holds a batch for up to 120 s; the docs ask clients to wait at least 150 s.
export const CLIENT_TIMEOUT_MS = 150_000;

const FORMATS = new Set(['markdown', 'html', 'json']);

/** Thrown for errors that end the whole run (bad key, allowance used up, bad input). */
export class FatalTinyFishError extends Error {
    constructor(message, { status, code } = {}) {
        super(message);
        this.name = 'FatalTinyFishError';
        this.status = status;
        this.code = code;
    }
}

/** Trims, drops empty lines and duplicates, keeps the order. */
export function normalizeUrls(urls) {
    if (!Array.isArray(urls)) return [];
    const seen = new Set();
    const out = [];
    for (const raw of urls) {
        const value = (typeof raw === 'string' ? raw : (raw?.url ?? '')).trim();
        if (!value || seen.has(value)) continue;
        seen.add(value);
        out.push(value);
    }
    return out;
}

export function chunk(items, size = MAX_URLS_PER_REQUEST) {
    const out = [];
    for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
    return out;
}

/** Maps the Actor input to the request body, leaving out options the user did not set. */
export function buildRequestBody(urls, options = {}) {
    const format = options.format ?? 'markdown';
    if (!FORMATS.has(format)) {
        throw new FatalTinyFishError(`format must be one of markdown, html, json (got "${format}")`);
    }
    const body = { urls, format };
    if (options.links) body.links = true;
    if (options.imageLinks) body.image_links = true;
    if (options.pageMetadata) body.page_metadata = true;
    if (Number.isInteger(options.ttl) && options.ttl >= 0) body.ttl = options.ttl;
    if (Number.isInteger(options.perUrlTimeoutMs) && options.perUrlTimeoutMs > 0) {
        body.per_url_timeout_ms = Math.min(options.perUrlTimeoutMs, 110_000);
    }
    return body;
}

/** One dataset item per fetched page. */
export function toResultItem(result) {
    const item = {
        url: result.url,
        final_url: result.final_url ?? result.url,
        title: result.title ?? null,
        description: result.description ?? null,
        language: result.language ?? null,
        author: result.author ?? null,
        published_date: result.published_date ?? null,
        format: result.format ?? null,
        text: result.text ?? null,
        error: null,
    };
    if (result.links) item.links = result.links;
    if (result.image_links) item.image_links = result.image_links;
    if (result.page_metadata) item.page_metadata = result.page_metadata;
    return item;
}

/** One dataset item per URL TinyFish could not read, with its error code. */
export function toErrorItem(error) {
    const item = {
        url: error.url,
        final_url: null,
        title: null,
        description: null,
        language: null,
        author: null,
        published_date: null,
        format: null,
        text: null,
        error: error.error ?? 'unknown_error',
    };
    if (error.status !== undefined) item.error_status = error.status;
    return item;
}

const sleep = (ms) =>
    new Promise((resolve) => {
        setTimeout(resolve, ms);
    });

async function readJson(response) {
    try {
        return await response.json();
    } catch {
        return null;
    }
}

function errorCode(json) {
    return json?.error?.code ?? json?.code ?? null;
}

function errorMessage(json) {
    return json?.error?.message ?? json?.message ?? null;
}

function errorReason(json) {
    return json?.error?.details?.reason ?? json?.details?.reason ?? null;
}

/**
 * POSTs one batch (at most 10 URLs). Retries 429 per-minute limits and 5xx/network errors;
 * throws FatalTinyFishError for 400, 401, 402, 403, 422 and an exhausted daily allowance.
 */
export async function fetchBatch(urls, options, { apiKey, fetchImpl = fetch, retries = 3, waitMs = 1000, log } = {}) {
    if (!apiKey) throw new FatalTinyFishError('Missing TinyFish API key');
    const body = JSON.stringify(buildRequestBody(urls, options));

    for (let attempt = 0; ; attempt++) {
        let response;
        try {
            response = await fetchImpl(FETCH_ENDPOINT, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'X-API-Key': apiKey },
                body,
                signal: AbortSignal.timeout(CLIENT_TIMEOUT_MS),
            });
        } catch (err) {
            if (attempt >= retries) throw err;
            log?.warning(`TinyFish request failed (${err.message}), retrying`);
            await sleep(waitMs * 2 ** attempt);
            continue;
        }

        if (response.ok) {
            const json = await readJson(response);
            return { results: json?.results ?? [], errors: json?.errors ?? [], requestId: json?.request_id ?? null };
        }

        const json = await readJson(response);
        const code = errorCode(json);
        const message = errorMessage(json) ?? response.statusText;
        const { status } = response;

        if (status === 429 && errorReason(json) !== 'free_allowance_exhausted' && attempt < retries) {
            // Per-minute URL limit: wait for the window to roll over.
            log?.warning('TinyFish per-minute limit reached, waiting 60 s');
            await sleep(Math.max(waitMs, 60_000));
            continue;
        }
        if ((status >= 500 || status === 408) && attempt < retries) {
            log?.warning(`TinyFish returned ${status}, retrying`);
            await sleep(waitMs * 2 ** attempt);
            continue;
        }
        if (status === 401) {
            throw new FatalTinyFishError('TinyFish rejected the API key (401). Check the key in the input.', {
                status,
                code,
            });
        }
        if (status === 429 || status === 402) {
            throw new FatalTinyFishError(
                `TinyFish usage limit for this API key reached (${status} ${code ?? ''}): ${message}`.trim(),
                { status, code },
            );
        }
        throw new FatalTinyFishError(`TinyFish returned ${status}${code ? ` ${code}` : ''}: ${message}`, {
            status,
            code,
        });
    }
}
