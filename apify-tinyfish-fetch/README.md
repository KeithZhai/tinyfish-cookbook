# TinyFish Fetch: URL to Markdown for LLMs and AI agents

URL to Markdown API for LLMs: give this Actor a list of URLs and get back each page as clean Markdown, HTML or a JSON document tree, with its title, final URL after redirects and a clear error code for every page that could not be read. Pages that need JavaScript are rendered in a browser before extraction.

The Actor calls the TinyFish Fetch API with your own TinyFish API key. TinyFish is the company that builds and maintains this Actor.

## What you can use it for

- Feed web pages to an LLM, a RAG pipeline or a vector database as Markdown, without navigation, ads or scripts.
- Give an AI agent a "read this URL" step from Apify, n8n, Make, Zapier or the Apify API.
- Turn a list of article, docs or product URLs into a dataset you can export as JSON, CSV or Excel.

## How to use it

1. Get a TinyFish API key: sign in to TinyFish at agent.tinyfish.ai, open the API Keys page and create a key. The key is shown only once, so copy it then.
2. Paste your URLs into **URLs**, one per line.
3. Paste the key into **TinyFish API key**. Apify stores secret inputs encrypted, and the Actor sends the key only to the TinyFish Fetch API.
4. Pick an **Output format** and run.

The Actor sends your URLs in requests of up to 10 (the most one TinyFish request takes), one request after another, and saves one dataset item per URL.

## Input

| Field             | Type                         | Default    | What it does                                                                                                           |
| ----------------- | ---------------------------- | ---------- | ---------------------------------------------------------------------------------------------------------------------- |
| `urls`            | array of strings             | (required) | Pages to read, `http` or `https`. Blank lines and repeated URLs are skipped.                                           |
| `tinyfishApiKey`  | secret string                | (required) | Your TinyFish API key.                                                                                                 |
| `format`          | `markdown`, `html` or `json` | `markdown` | Format of the `text` field.                                                                                            |
| `links`           | boolean                      | `false`    | Add every link on the page in `links`.                                                                                 |
| `imageLinks`      | boolean                      | `false`    | Add every image URL on the page in `image_links`.                                                                      |
| `pageMetadata`    | boolean                      | `false`    | Add the page's head metadata (canonical URL, Open Graph, Twitter card, article tags) in `page_metadata`.               |
| `ttl`             | integer, seconds             | not set    | Not set: a cached copy of any age is fine. `0`: fetch live. A positive number: accept cached copies younger than that. |
| `perUrlTimeoutMs` | integer, 1 to 110000         | not set    | Time budget per URL. A URL that runs over comes back with the error `timeout`; the others still finish.                |

Example input:

```json
{
    "urls": ["https://en.wikipedia.org/wiki/Markdown", "https://en.wikipedia.org/wiki/Large_language_model"],
    "tinyfishApiKey": "YOUR_TINYFISH_API_KEY",
    "format": "markdown",
    "links": false
}
```

## Output

One item per URL in the default dataset. A page that was read:

```json
{
    "url": "https://en.wikipedia.org/wiki/Markdown",
    "final_url": "https://en.wikipedia.org/wiki/Markdown",
    "title": "Markdown - Wikipedia",
    "description": null,
    "language": "en",
    "author": "Contributors to Wikimedia projects",
    "published_date": "2005-08-09T19:56:00Z",
    "format": "markdown",
    "text": "... **Markdown**[9] is a lightweight markup language for creating formatted text using a plain-text editor. ...",
    "error": null
}
```

A page that could not be read keeps its URL and gets an error code instead of text:

```json
{
    "url": "https://example.com/missing-page",
    "final_url": null,
    "title": null,
    "text": null,
    "error": "page_not_found",
    "error_status": 404
}
```

`links`, `image_links` and `page_metadata` appear only when you turn them on.

## Error codes

A failed URL does not stop the run: it gets one of these codes in `error` and the other URLs carry on.

| `error`                               | Meaning                                                                                             |
| ------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `page_not_found`                      | The page returned 404 or 410 (`error_status` has the code).                                         |
| `target_http_error`                   | The page returned another non-2xx status (`error_status` has the code).                             |
| `target_unreachable`                  | Connection refused, TLS failure or another network error.                                           |
| `timeout`                             | The page did not finish loading in time.                                                            |
| `bot_blocked`                         | The site answered with a bot-protection challenge.                                                  |
| `login_required`                      | The page redirects to a login or account wall.                                                      |
| `empty_content`                       | The page loaded but had no text to extract.                                                         |
| `content_too_large`                   | The document is over the size limit.                                                                |
| `invalid_url`                         | The URL was rejected before fetching (private address, bad scheme, a domain that does not resolve). |
| `invalid_redirect_url`, `proxy_error` | The redirect target was rejected, or the proxy tunnel failed.                                       |

Errors that stop the whole run, shown as the run's status message:

- **401**: the API key is missing or wrong.
- **402 or 429 with a daily limit**: your TinyFish key has reached its usage limit for now. The run stops instead of retrying.
- **429 per-minute limit**: TinyFish limits how many URLs one key can fetch per minute. The Actor waits a minute and retries, up to three times.

## Good to know

- Supported content: HTML pages, PDFs (text is extracted), JSON and plain text. CSV files come back as raw CSV text. Images have no text to extract.
- The Actor does not crawl: it reads exactly the URLs you give it. To read a whole site, collect its URLs first (for example from a sitemap) and pass them in.
- Your key can also be set as the `TINYFISH_API_KEY` environment variable when you run the Actor's source code yourself.

## Run it from code

With the Apify API client for JavaScript:

```js
import { ApifyClient } from 'apify-client';

const client = new ApifyClient({ token: process.env.APIFY_TOKEN });
const run = await client.actor('tinyfish/tinyfish-fetch').call({
    urls: ['https://en.wikipedia.org/wiki/Markdown'],
    tinyfishApiKey: process.env.TINYFISH_API_KEY,
});
const { items } = await client.dataset(run.defaultDatasetId).listItems();
console.log(items[0].text);
```
