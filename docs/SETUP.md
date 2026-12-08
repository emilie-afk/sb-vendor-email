# Setup

Static page in `public/` (the only published folder) and Netlify Functions in `netlify/functions/`.
All configuration below is private and server-only. Nothing here goes into Git or `public/`.

## Environment variables (Functions scope)

| Name | Purpose |
|---|---|
| `TOOL_PASSWORD` | Shared sign-in password. Unset denies every request. |
| `ANTHROPIC_API_KEY` | Text-generation provider key. |
| `VENDOR_REPLY_GUIDE` | Private writing guide for the Reply tool. Shape: `docs/style-guide.example.json`. |
| `VENDOR_OUTREACH_CONFIG` | Optional. Outreach configuration as single-line JSON. Only for small configs (functions share a 4 KB limit for all variables); normally use Netlify Blobs instead. |
| `OUTREACH_CONFIG_STORE` | Optional. Netlify Blobs store name (default `vendor-outreach`). |
| `OUTREACH_CONFIG_KEY` | Optional. Key inside that store (default `config.json`). |
| `OUTREACH_TIMEOUT_MS` | Optional. Overall time budget for one generation request (configuration load + storefront lookup + writing), 3000–60000 (default 24000). Keep it below the site's function timeout so the retryable error is always returned. |

## Outreach configuration

Shape and field meanings: `docs/outreach-config.example.json` (fictional) and `netlify/lib/outreach-config.js`.
Keep the real file outside the repository.

```
node scripts/outreach-config-check.mjs /path/outside/repo/outreach-config.json
netlify blobs:set vendor-outreach config.json --input /path/outside/repo/outreach-config.json
```

Functions pick up a new configuration within a minute; no redeploy is needed. Reading it is time-limited
(a quarter of the generation budget, at most 5 s; 3 s for the gift library); a stalled read returns a retryable
error. An invalid configuration
is refused with a clear message in the app and is never partly used.

Product names, links, images, prices and storefront availability are read server-side from the public
storefront (`/products/<handle>.js`) for the configured handles, and cached with a refresh time. Prices
are omitted when that data is out of date, and every storefront fact is ignored when the product ID at a handle
does not match the configuration (the gift is flagged in the library). Generation fetches only the selected gifts,
within at most a fifth of the time budget. Storefront availability does not mean a large or customized
order can be fulfilled.

## Checks

```
npm test
node scripts/check-public-build.mjs --config /path/outside/repo/outreach-config.json --guide /path/outside/repo/style-guide.json
PREVIEW_PASSWORD=... node scripts/preview-check.mjs https://<deploy-preview-url> --outreach-config /path/outside/repo/outreach-config.json
node scripts/dev-server.mjs        # local preview with fictional data, password "dev"
```
