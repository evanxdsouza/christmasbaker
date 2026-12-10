# The Christmas Baker

Order, product, invoice and tracking manager for a home bakery.

    npm install
    npm start        # http://localhost:3000

Set the admin password once (stores a salted hash in the data folder; run it again to change it, which signs everyone out):

    node set-password.js '<password>'

Everything needs that password except the customer pages: `/catalog`, `/track`, their APIs, uploaded files and the token-protected `/mcp` endpoint. `ADMIN_PASSWORD` in the environment works too, if no password file exists.

Data lives in `data/db.json`, uploads in `uploads/` (Settings → Download backup exports the data).

- **Dashboard** – open orders, sales, pending payments, profit, best sellers, low ingredients
- **Orders** – list or board view, status flow (New → Delivered), payments/advances, WhatsApp updates, invoice PDF
- **Several delivery days in one order** – give any item its own "Deliver on" date (blank = the order's date). The dashboard lists each delivery day separately, and the order, WhatsApp update, tracking page and invoice show which items go on which day. Tick each day off in the order as it's handed over: that day's items count as sold (in Accounts and Sold per product) from then, and ticking the last day marks the order Delivered
- **Products** – photos, sizes/prices, cost & margin, stock, lead time, hide/show
- **Recipes & costing** – a recipe per size (batch yield, ingredients in g/kg/ml/l/pcs, your minutes, gas minutes, packaging); works out the cost per piece including your time (₹/hour) and gas (cylinder price ÷ hours it lasts) and keeps product costs up to date when ingredient prices or rates change
- **Assets** – library for logos, photos, packaging, PDFs
- **Customers** – built automatically from orders, with history
- **Ingredients**, **Expenses** – stock alerts and real profit
- **Automatic prices** – tick "Look up price automatically" on an ingredient and its cost is refreshed daily (or on demand) using a free AI API: **Groq** (web search, so today's shop prices; `groq/compound`, falling back to `openai/gpt-oss-120b` with browser search) or **Hack Club AI** (`ai.hackclub.com`: its Exa web search finds shop listings, `qwen/qwen3-32b` reads them; ~1¢ per ingredient, switchable off for AI estimates only). Prices more than 4× away from the current one are reported, not applied
- **Accounts** – simple summary (income, expenses, profit, cash, what customers owe) with a Double-entry view: journal generated from orders and expenses, trial balance, ledgers, P&L, balance sheet, manual journal entries (owner's money, loans) and CSV export
- **/track** – public page customers use with their tracking code
- **/catalog** – public catalog with a cart. "Order on WhatsApp" saves a request with a temporary id (TMP-0001…) and opens WhatsApp with the order written out; it shows at the top of Orders where you can Confirm (becomes a regular ORD- order), Edit or Delete it. Costs, recipes and stock counts are never exposed; hide a product to remove it
- **Invoices** – `/api/orders/:id/invoice.pdf`, numbered TCB-0001…, FSSAI number and thank-you text from Settings

## AI assistants (MCP)

Claude, ChatGPT and Gemini can work with the platform through a built-in MCP server (no extra packages).

1. **Settings → AI assistants → Make AI link.** Tick **Can create orders** only if that AI should be allowed to place orders; it can be switched on/off later. The link (`https://your-site/mcp/<token>`) is shown once — revoke it any time.
2. Add the link as a connector:
   - **Claude** – Settings → Connectors → Add custom connector → paste the link.
   - **ChatGPT** – Settings → Apps & Connectors → Advanced → Developer mode → Create → paste the link, authentication *None*.
   - **Gemini CLI** – in `~/.gemini/settings.json`: `{"mcpServers": {"christmas-baker": {"httpUrl": "https://your-site/mcp/<token>"}}}`
   - Clients that prefer a header can use `https://your-site/mcp` with `Authorization: Bearer <token>`.

Tools: dashboard, list/get/create/update/delete for orders, products, customers, ingredients, expenses, assets and journal entries, invoice links, accounts, settings and price refresh. Without the order permission, `create_order` isn't offered at all. API keys are never exposed. The link must be reachable from the internet (HTTPS) for Claude/ChatGPT to connect.
