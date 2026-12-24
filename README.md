# DataOcean

DataOcean is a configurable data terminal for custom data sources, semantic
metrics, and real-time dashboards. It is designed for teams that need one place
to monitor revenue, server health, service status, operational signals, and
other API-driven data.

## Workspace

The React workspace uses a top navigation bar and linkable views. Press
`Cmd+K` or `Ctrl+K` to search pages, sources, dashboards and metric keys.
Switch languages, themes and display currencies without losing the open view.

| View | What you can do |
| --- | --- |
| `#/overview` | Switch dashboards from the title, select a channel in the mix chart, compare periods, inspect panel definitions and export filtered entries. |
| `#/ledger` | Record offline payments, edit your own entries and filter the latest 500 payments. Admins can manage all entries. |
| `#/sources` | Inspect connector health, last updates, fields, metrics and linked dashboards. Admins can run a supported sync. |
| `#/metrics` | Search definitions and preview server results. Admins can add metrics to dashboards. |
| `#/templates` | View existing dashboards. Admins can create independent copies that share their data sources. |
| `#/alerts` | Run a saved threshold check on demand. Admins can manage rules. No notification worker runs in the background. |
| `#/account` | Manage display preferences and personal API keys. |
| `#/users`, `#/acquisition` | Admins can manage users and review traffic, attribution and signups. |

Authentication uses email and password. The first registered user becomes
the administrator. PostgreSQL stores accounts, sessions, API keys, audit logs,
workspace state and provider data. Business values come from server queries.

## Dashboard reliability

The default PostgreSQL connection budget of 10 reserves 3 connections for
aggregate revenue reads with a 10-second statement timeout. The other 7
serve authentication, ingestion and regular application queries. Setting
`PG_POOL_SIZE=1` disables isolation.

Startup builds `yizhifu_daily_snapshots` once from the append-only snapshot
history. Each insert updates the Shanghai calendar day and the preceding
day. Queries reconcile those maxima against current paid orders so late
payments do not count twice. The original snapshots remain intact.

Sub2API reads time out after 3 seconds by default. If a request fails,
the dashboard flags partial results and retries the endpoint in the
background on a refresh after 30 seconds. Manual sync bypasses the cache.
Transaction and customer counts do not depend on Sub2API.

Use Node.js 24 and run `npm test` for unit tests. Set `TEST_DATABASE_URL` to a disposable
PostgreSQL database to include migration, revenue and login isolation tests.
The integration test creates and removes its own schema.

## Run Locally

The easiest full-stack local run is Docker Compose:

```bash
docker compose up --build
```

Open:

```text
http://localhost:8080/
```

The first account created through the login page becomes the admin.

For frontend-only development:

```bash
npm install
npm run dev
```

Open:

```text
http://localhost:5173/
```

Vite proxies `/api` to the local backend on port 8080. Start the backend separately, or use the Compose stack above. Set `DATAOCEAN_PORT` to match a different local backend port.

Build:

```bash
npm run build
```

## Run with Docker

Production stack with Node API and PostgreSQL:

```bash
docker compose up --build
```

Open:

```text
http://localhost:8080/
```

Use a different port:

```bash
DATAOCEAN_PORT=3000 docker compose up --build
```

## Architecture

The browser reads `/api/state` and sends each saved ChartSpec to
`/api/query/panel`. The query hook shares identical in-flight requests,
refreshes on each panel's interval and keeps the previous result visible
when a refresh fails. A failed panel can be retried in isolation.

The server resolves the selected metric and source, collects provider data
and returns rows, units, timestamps and coverage warnings. The browser
renders summaries, interactive SVG charts and tables from those results.
The channel chart reuses the daily trend response. Its shares exclude the
precomputed Total series. Missing conversions remain visible as unavailable
amounts. The original payment currency is preserved in ledger and CSV views.
Dashboard requests use `query.moneyPrecision = "full"` for aggregate revenue
so daily sums and display currency conversion happen before rounding. Other
requests, including alert checks, still receive two-decimal reporting amounts.

### Explore daily revenue

On Revenue Overview, move over the line or bars to see the day's channel mix.
Leave the chart to restore the full period. Click a day to pin it or click it
again to release it. The pin in the mix header and Escape also restore the
period. On touchscreens, tap or drag across the plot. With keyboard focus on
the plot, use the arrow keys, Home or End to move and Enter or Space to pin.
Selecting a channel filters the line or bars while the mix retains every
channel. Changing the period clears the date and channel selection.

The daily trend covers 7, 30 or 365 Shanghai calendar days including today.
`meta.revenueDays` describes the inclusive range and per-channel coverage.
UTC midnight in the response labels a calendar date. The chart fills gaps
only for sources with known coverage, marks unavailable or partial amounts,
and calculates shares from reported revenue. Hovering never refetches data.

## API Surface

Authentication:

- `POST /api/auth/register`
- `POST /api/auth/login`
- `POST /api/auth/logout`
- `GET /api/auth/me`
- `POST /api/auth/api-key/rotate`

State and resources:

- `GET /api/state`
- `PUT /api/state`
- `GET|POST /api/data-sources`
- `PATCH|DELETE /api/data-sources/:id`
- `GET|POST /api/metrics`
- `PATCH|DELETE /api/metrics/:id`
- `GET|POST /api/dashboards`
- `PATCH|DELETE /api/dashboards/:id`
- `POST /api/dashboards/:dashboardId/panels`
- `PATCH|DELETE /api/dashboards/:dashboardId/panels/:panelId`
- `GET|POST /api/alerts`
- `PATCH|DELETE /api/alerts/:id`
- `GET|POST /api/templates`
- `PATCH|DELETE /api/templates/:id`

Admin:

- `GET /api/admin/users`
- `GET /api/admin/audit-logs`

Zhupay:

- `GET /api/connectors/zhupay/status`
- `POST /api/connectors/zhupay/sync`
- `GET /api/connectors/zhupay/scheduler`
- `GET /api/connectors/zhupay/summary`
- `GET /api/connectors/zhupay/orders`
- `GET /api/connectors/zhupay/notify`

Yizhifu:

- `GET /api/connectors/yizhifu/status`
- `POST /api/connectors/yizhifu/sync`
- `GET /api/connectors/yizhifu/scheduler`
- `GET /api/connectors/yizhifu/summary`
- `GET /api/connectors/yizhifu/orders`
- `GET /api/connectors/yizhifu/notify`

Morlane

- `GET /api/connectors/morlane/status` returns sync health, payment counts and totals. Administrators also see the merchant ID, revision, expiry and vault availability.
- `POST /api/connectors/morlane/test` checks the live key and previews the first page. It returns the associated merchant ID without saving the secret.
- `PUT /api/connectors/morlane/settings` verifies the tested merchant ID, encrypts the key and imports the first page in one transaction.
- `POST /api/connectors/morlane/sync` continues an unfinished import or checks for changes.

Testing, saving and syncing require an administrator.

HanfuPay

- `GET /api/connectors/hanfupay/status` exposes sync health and totals to signed-in users. Only administrators see the merchant ID and revision.
- `POST /api/connectors/hanfupay/test` verifies a candidate configuration without saving it.
- `PUT /api/connectors/hanfupay/settings` verifies and saves a connection together with the first batch of orders.
- `POST /api/connectors/hanfupay/sync` refreshes recent orders and continues the history scan.

Testing, saving and syncing require an administrator.

Creem:

- `GET /api/connectors/creem/status`
- `POST /api/connectors/creem/sync`
- `GET /api/connectors/creem/scheduler`
- `GET /api/connectors/creem/summary`
- `GET /api/connectors/creem/transactions`
- `POST /api/connectors/creem/webhook`

Sub2API:

- `GET /api/connectors/sub2api/status`
- `POST /api/connectors/sub2api/sync`

NL2PCB:

- `GET /api/connectors/nl2pcb/status`
- `GET /api/connectors/nl2pcb/scheduler`
- `POST /api/connectors/nl2pcb/sync`
- `GET /api/connectors/nl2pcb/users`
- `GET /api/connectors/nl2pcb/jobs`
- `GET /api/connectors/nl2pcb/feedback`

Send session tokens or API keys with:

```http
Authorization: Bearer <token-or-api-key>
```

Admin:

- `GET /api/admin/users`
- `DELETE /api/admin/users/:userId`
- `GET /api/admin/audit-logs`

Admin routes require an admin session or admin-scoped API key. The UI shows the
admin navigation group only to admin users. User deletion revokes that user's
sessions through database cascades and prevents deleting the current admin
account.

## Zhupay Setup

The Zhupay connector is server-side only. Browser code never receives the
merchant private key.

Set these environment variables in Fugue:

```text
ZHUPAY_BASE_URL=https://pay.lxsd.cn
ZHUPAY_PID=<merchant id>
ZHUPAY_MERCHANT_PRIVATE_KEY=<merchant RSA private key>
ZHUPAY_PLATFORM_PUBLIC_KEY=<platform RSA public key>
ZHUPAY_SYNC_ENABLED=true
ZHUPAY_SYNC_INTERVAL_MS=60000
ZHUPAY_SYNC_MAX_PAGES=4
ZHUPAY_SYNC_LIMIT=50
```

After setting them, restart/redeploy the app, then call:

```bash
curl -X POST https://dataocean.fugue.pro/api/connectors/zhupay/sync \
  -H "Authorization: Bearer $DATAOCEAN_ADMIN_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"maxPages":4,"limit":50}'
```

Configure Zhupay `notify_url` to:

```text
https://dataocean.fugue.pro/api/connectors/zhupay/notify
```

The callback verifies the Zhupay RSA signature and stores only successful paid
orders.

If changing the existing payment application is difficult, keep `notify_url`
unchanged and enable scheduled sync instead. With `ZHUPAY_SYNC_ENABLED=true`,
DataOcean polls Zhupay merchant info and paid orders on
`ZHUPAY_SYNC_INTERVAL_MS`, stores merchant snapshots, and upserts orders by
`trade_no`. The scheduler skips overlapping runs and exposes its current status
through:

```http
GET /api/connectors/zhupay/scheduler
```

## Yizhifu Setup

The Yizhifu connector is server-side only. Browser code never receives the
merchant private key.

Set these environment variables in Fugue:

```text
YIZHIFU_BASE_URL=https://vip1.zhunfu.cn
YIZHIFU_PID=<merchant id>
YIZHIFU_MERCHANT_PRIVATE_KEY=<merchant RSA private key>
YIZHIFU_PLATFORM_PUBLIC_KEY=<platform RSA public key>
YIZHIFU_SYNC_ENABLED=true
YIZHIFU_SYNC_INTERVAL_MS=60000
YIZHIFU_SYNC_MAX_PAGES=4
YIZHIFU_SYNC_LIMIT=50
```

After setting them, restart/redeploy the app, then call:

```bash
curl -X POST https://dataocean.fugue.pro/api/connectors/yizhifu/sync \
  -H "Authorization: Bearer $DATAOCEAN_ADMIN_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"maxPages":4,"limit":50}'
```

Configure Yizhifu `notify_url` to:

```text
https://dataocean.fugue.pro/api/connectors/yizhifu/notify
```

The callback verifies the Yizhifu RSA signature and stores only successful paid
orders. If changing the existing payment application is difficult, leave the
current callback untouched and rely on `YIZHIFU_SYNC_ENABLED=true` scheduled sync.

## Morlane Setup

1. In [Morlane Developers](https://morlane.fugue.pro/developers), create a dedicated **live** key. Select **Read payments only**. DataOcean checks the key's own metadata and requires exactly `payments:read`.
2. In DataOcean, open **Data sources → Morlane → Configure Morlane**. Enter the key and select **Test connection**. Check the merchant ID and expiry. Enable **Include only 0-0 top-ups** to limit the query to `metadata.source=0-0` and `metadata.purpose=top_up`. This changes reporting coverage. The key itself can read payments for the entire merchant.
3. Choose **Save and sync**. Open **Morlane Revenue** for payment details and processing fees. The overview includes eligible payments in total revenue, today's revenue, transaction count, daily revenue and recent entries. The source page shows the last complete import and the expiry date.
4. To renew, test and save a new read-only key before revoking the old one. Leave the field blank to reuse the stored key. The server uses the same persistent connector vault as HanfuPay. No merchant environment variables or changes to 0-0 are needed.

The connector calls only `GET /api/v1/api-keys/self` and `GET /api/v1/payments` on the Morlane HTTPS origin. It never stores complete API responses, customer emails, IPs or wallet addresses. Payments are keyed by merchant and payment ID. The initial page contains up to 100 payments. Each minute, up to three pages are read with a durable cursor. The final page advances the checkpoint. Incremental reads overlap by two minutes, with a daily full scan to reconcile late updates. Failed requests retain previously committed data.

USDC and USDT use the workspace's 1:1 USD convention. Polygon USDC.e counts only when Morlane explicitly confirms equivalent settlement in Polygon USDC. Details retain the received token symbol. Exact payments use received amounts after settlement. Variable payments use cumulative credited amounts, including partial and late credits. Revenue excludes internal funding, reversed credits and completed refunds. Refunds in progress count until confirmed. Fees are shown separately. Shanghai calendar days use confirmed receipt times when the receipts reconcile exactly, otherwise the first confirmation or recorded payment update. Analytics events do not generate additional revenue.

## HanfuPay Setup

1. Sign in as an administrator over HTTPS. Open **Data sources → HanfuPay → Configure HanfuPay** (`#/sources/hanfupay-payments`).
2. Enter the merchant ID (PID) and choose the API version. **V2 · RSA** takes the merchant private key and platform public key in PEM or Base64. **V1 · MD5** takes the merchant's 32-character MD5 key for accounts already in compatibility mode. Find it in HanfuPay under **Account → API information**. Click **Test connection** to read the first page without saving.
3. Select **Save and sync**. The first import runs immediately. Follow progress on the source page and open **HanfuPay Revenue** (`#/overview/dashboard-hanfupay-revenue`) for refunds and order details. Leave automatic sync enabled to keep importing history.

For V2, DataOcean signs [merchant information](https://hanfupay.com/doc/merchant_info.html)
and [order list](https://hanfupay.com/doc/merchant_orders.html) queries on the server
and verifies the responses. For [V1](https://hanfupay.com/doc/v1_legacy_api.html),
the connector only calls `act=orders` over HTTPS on the HanfuPay origin. V1
uses one-based pages and has no V2 response signature. The connector supplies
the matching row offset for V1 servers that ignore the page number and rejects
repeated pages before committing the batch. Keep the key private.
The merchant key may authorize other operations outside DataOcean.
The default sends credentials in a form body. If the provider rejects it,
**Use V1 query parameters** explicitly selects the documented GET request.
The resulting URL contains the key and may be recorded in provider access logs.
There is no automatic switch to GET. No HanfuPay environment variables or payment callback
changes are needed. Recharge analytics events are excluded from revenue.

Each sync covers up to four pages of 50 orders. Automatic sync runs every minute,
refreshing the newest page and cycling through older orders to catch refunds.
Revenue uses the active merchant's paid CNY amount less refunds reported by the
order list, attributed to
the payment day in Shanghai. Unpaid, fully refunded, frozen and preauthorized
orders contribute zero. Orders are keyed by PID and platform trade number.
The revenue overview uses the existing currency conversion settings.

Keys are never returned by the API. Leave a key blank to keep it for the
same PID, API version and transport. Changing any of these requires entering
the applicable credentials again. Prior merchants' orders
remain stored and are excluded from reports. A failed save preserves the
previous connection.

Keep the server encryption key stable across replicas and deployments.
Fugue mounts a read-only secret file at `/app/.dataocean/connectors.key`
containing 32 random bytes encoded as Base64. Docker Compose mounts the
`connector_keys` volume at `/app/.dataocean`, where the server can create this
file on first save. Keep a separate protected backup of this file. If the
file is lost, provision a new key and re-enter the merchant credentials in the
source settings. Never replace a working server key during an upgrade.

## Creem Setup

The Creem connector is server-side only. Browser code never receives the Creem
API key or webhook secret.

Set these environment variables in Fugue:

```text
CREEM_API_KEY=<creem_... or creem_test_...>
CREEM_WEBHOOK_SECRET=<webhook signing secret>
CREEM_CURRENCY=USD
CREEM_SYNC_ENABLED=true
CREEM_SYNC_INTERVAL_MS=3600000
CREEM_SYNC_MAX_PAGES=4
CREEM_SYNC_PAGE_SIZE=50
```

Use an API key with at least these read scopes: `transactions:read`,
`customers:read`, and `subscriptions:read`. Creem production keys use the
`creem_` prefix and sandbox keys use `creem_test_`; DataOcean infers the API
base URL from that prefix unless `CREEM_BASE_URL` is explicitly set.

After setting credentials, call:

```bash
curl -X POST https://dataocean.fugue.pro/api/connectors/creem/sync \
  -H "Authorization: Bearer $DATAOCEAN_ADMIN_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"maxPages":4,"pageSize":50}'
```

Optional webhook endpoint:

```text
https://dataocean.fugue.pro/api/connectors/creem/webhook
```

The webhook verifies the `creem-signature` HMAC-SHA256 header with
`CREEM_WEBHOOK_SECRET`, stores the event, and updates transactions, customers,
subscriptions, and summary snapshots. If webhook setup would disturb the
existing app, leave it disabled and rely on scheduled sync.

## Sub2API Setup

The Sub2API connector is server-side only. Browser code never receives the admin
API key. DataOcean reads Sub2API admin dashboard group usage, filters configured
groups, and converts `actual_cost` into earned revenue with
`SUB2API_PROFIT_RATE`.

```text
SUB2API_BASE_URL=https://s2a.ohmycdn.com
SUB2API_ADMIN_API_KEY=<admin API key>
SUB2API_CHANNELS=codex,codexplus
SUB2API_PROFIT_RATE=0.025
SUB2API_CURRENCY=USD
SUB2API_START_DATE=2020-01-01
SUB2API_TIMEZONE=Asia/Shanghai
SUB2API_CACHE_TTL_MS=60000
SUB2API_TIMEOUT_MS=3000
```

Refresh the live cache after setting credentials:

```bash
curl -X POST https://dataocean.fugue.pro/api/connectors/sub2api/sync \
  -H "Authorization: Bearer $DATAOCEAN_ADMIN_API_KEY"
```

## NL2PCB Setup

The NL2PCB connector is server-side only. Browser code never receives the
admin key. DataOcean reads the NL2PCB Admin API, caches users, jobs, and
feedback in PostgreSQL, then renders an independent NL2PCB provider dashboard.

```text
NL2PCB_BASE_URL=https://nl2pcb.fugue.pro
NL2PCB_ADMIN_KEY=<admin key>
NL2PCB_SYNC_ENABLED=true
NL2PCB_SYNC_INTERVAL_MS=300000
NL2PCB_SYNC_LIMIT=200
```

Refresh the local cache after setting credentials:

```bash
curl -X POST https://dataocean.fugue.pro/api/connectors/nl2pcb/sync \
  -H "Authorization: Bearer $DATAOCEAN_ADMIN_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"limit":200}'
```

## Frontend structure

- `src/App.tsx` handles session restoration, page routing and global search.
- `src/pages/` contains the screens, loaded on demand after sign-in.
- `src/ui/` contains shared controls, panel editors, charts and responsive records.
- `src/api/client.ts` and `src/hooks/usePanelQuery.ts` handle API access and panel refreshes.
- `src/domain/types.ts` defines the API models. `src/lib/` holds formatting, translations, connector summaries and chart data transforms.
- `src/styles/` contains the active light and dark styles. `public/` contains the coastal artwork and icon.
- `server/defaultState.js` defines the initial workspace. The older `design-system/` directory is reference material and is outside the browser bundle.

## Next Steps

Recommended next implementation steps:

1. Add a real Custom REST API connector.
2. Move data source credentials into a dedicated encrypted vault.
3. Add a backend API for credential storage and query execution.
4. Add SQL and PromQL query builders.
5. Add webhook ingestion and realtime push.
6. Add team access control.
7. Add AI-assisted metric and dashboard generation.
