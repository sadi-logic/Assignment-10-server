# Bechedaw.com - Server API

Express + TypeScript + MongoDB backend for **Bechedaw.com**, a community buy-and-sell
marketplace in Bangladesh. It powers the public catalogue, verified seller shops,
Stripe checkout and order fulfilment, verified purchase reviews, the admin
dashboard and the Gemini-powered shopping assistant.

- **Runtime:** Node.js 20+, ESM (`"type": "module"`)
- **Framework:** Express 5, Mongoose 9, Zod 4
- **Auth:** BetterAuth lives in the Next.js client; this API verifies the short-lived
  JWT it issues against the client's remote JWKS (`BETTER_AUTH_URL/api/auth/jwks`)
- **Payments:** Stripe Checkout (test mode) with a signed webhook + confirm fallback
- **AI:** Google Gemini via `@google/genai`

## Getting started

```bash
npm install
cp .env.example .env   # then fill in your own values
npm run seed           # categories, admin account and sample catalogue (idempotent)
npm run dev            # http://localhost:5000/api
```

The API expects the Next.js client (and its BetterAuth endpoints) to be running at
`BETTER_AUTH_URL` (default `http://localhost:3000`).

### Environment variables

| Variable | Required | Notes |
| --- | --- | --- |
| `NODE_ENV` | no | `development` (default), `production` or `test` |
| `PORT` | no | API port, default `5000` |
| `CLIENT_URL` | no | Comma-separated allowed CORS origins, default `http://localhost:3000` |
| `MONGODB_URI` | yes | MongoDB connection string (same database as the client) |
| `BETTER_AUTH_URL` | yes | Client base URL; JWT issuer + JWKS source |
| `STRIPE_SECRET_KEY` | for checkout | Stripe test-mode secret key |
| `STRIPE_WEBHOOK_SECRET` | for webhook | Signing secret for `/api/payments/webhook` |
| `GEMINI_API_KEY` | for assistant | Enables the shopping assistant; without it `/api/assistant` returns 503 |
| `GEMINI_MODEL` | no | Overrides the model, default `gemini-3.5-flash-lite` |
| `ADMIN_NAME`, `ADMIN_EMAIL`, `ADMIN_PASSWORD` | for seed | Used only by `npm run seed` to create the admin account |

Never commit `.env`. `.env.example` only contains placeholders.

### Scripts

| Script | What it does |
| --- | --- |
| `npm run dev` | Start the API with `tsx watch` |
| `npm run build` | Compile TypeScript to `dist/` |
| `npm start` | Run the compiled server (`dist/index.js`) |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run seed` | Seed categories, the admin account and sample data |

## Features

- **Catalogue:** public listing browser with search, category, price range,
  condition, location, featured filter, seller filter and sorting; detail view with
  view counter. Only `approved` / `active` listings are ever public.
- **Seller onboarding:** buyers apply to become a seller (`pending` ->
  `approved` / `rejected` by an admin). Approved sellers get listing CRUD with a
  re-moderation flow on edits.
- **Roles:** `user`, `seller` and `admin`. Self-registration only allows `user` or
  `seller`; the admin exists solely via the seed script.
- **Checkout & orders:** Stripe Checkout sessions in BDT for a listing; the webhook
  (and a confirm fallback) records the payment, marks the order paid, reserves the
  listing and cancels competing unpaid orders with automatic refunds.
- **Fulfilment:** buyers track orders and cancel unpaid checkouts; sellers mark
  paid orders shipped (with an optional handover note) and delivered; admins can
  inspect every order and issue full refunds.
- **Verified reviews:** buyers can review a delivered, paid order once. Reviews are
  verified purchases (`verified: true`) and power listing ratings, seller shop
  ratings and average / distribution summaries.
- **AI shopping assistant:** Gemini answers shopper questions grounded only in live,
  admin-approved listings, returns up to four matching listing ids as full listing
  cards plus follow-up suggestions, retries transient failures and is rate limited
  per IP (20 requests per minute, with `Retry-After`).
- **Admin dashboard data:** listing moderation, seller approvals, order oversight,
  refunds and platform stats.

## API overview

Base URL: `http://localhost:5000/api`. Every response uses the envelope
`{ "success": true, "data": ... }` on success; errors return
`{ "success": false, "message": "..." }` (Zod validation failures add
`errors: [{ "path": "...", "message": "..." }]` with HTTP 400).

| Area | Method & path | Auth | Purpose |
| --- | --- | --- | --- |
| Health | `GET /health` | public | Liveness + database status |
| Assistant | `POST /assistant` | public, rate limited | Gemini shopping assistant; body `{ message, history? }` |
| Categories | `GET /categories`, `GET /categories/:slug` | public | Active categories with live listing counts |
| Listings | `GET /listings` | public | Search / filter (`search`, `category`, `seller`, `categoryId`, `minPrice`, `maxPrice`, `condition`, `location`, `featured`, `sort`, `page`, `limit`) |
| Listings | `GET /listings/:id` | public | Approved/active listing detail |
| Listings | `GET /listings/:id/reviews` | public | Reviews + summary + `sellerRating` + pagination |
| Listings | `GET /listings/mine`, `GET /listings/mine/:id` | seller | Seller's own listings with status counts |
| Listings | `POST /listings`, `PATCH /listings/:id`, `DELETE /listings/:id` | seller | Create / edit (re-enters moderation) / delete unused listing |
| Sellers | `GET /sellers/:id`, `GET /sellers/:id/reviews` | public | Approved seller shop profile and reviews |
| Orders | `POST /orders`, `GET /orders`, `GET /orders/:id`, `POST /orders/:id/cancel` | buyer | Checkout session, order history with counts, detail, cancel unpaid order |
| Payments | `POST /payments/webhook`, `POST /payments/confirm` | Stripe signature / bearer | Mark paid orders and reserve listings |
| Reviews | `POST /reviews` | bearer | Create the one review for a delivered, paid order (`orderId`, `rating` 1-5, `comment` 3-1000 chars) |
| Seller orders | `GET /seller/orders`, `GET /seller/orders/:id`, `PATCH /seller/orders/:id` | seller | Sales queue; actions `ship` (optional `trackingNote`) and `deliver` |
| Seller reviews | `GET /seller/reviews` | seller | Reviews left for the signed-in seller |
| Seller applications | `GET /seller-applications/me`, `PUT /seller-applications/me` | bearer | Read / submit the seller application |
| Profile | `GET /profile`, `PATCH /profile` | bearer | Read / update name, phone and address |
| Admin | `GET /admin/stats`, `GET /admin/listings`, `PATCH /admin/listings/:id` | admin | Platform totals, listing moderation |
| Admin | `GET /admin/sellers`, `PATCH /admin/sellers/:userId` | admin | Seller application approval / rejection |
| Admin | `GET /admin/orders`, `GET /admin/orders/:id`, `POST /admin/orders/:id/refund` | admin | Order oversight and full refunds |

`GET /` returns a small index of the main endpoint groups.

### Reviews rules

- A review requires an order owned by the caller (`buyerId`) with
  `paymentStatus: "paid"` and `status: "delivered"`.
- One review per order (unique index): duplicates return `409`.
- List endpoints accept `page` (default 1) and `limit` (1-48, default 10) and
  return `{ reviews, summary, pagination }`, where `summary` is
  `{ average, count, distribution: { "1".."5" } }`.
- Order rows include the buyer's `review` snapshot (`id, rating, comment, createdAt`
  or `null`) so the client can show and gate review actions.

### Assistant notes

- Request body: `{ message: string (2-500), history?: [{ role, content }] (max 8) }`.
- Only live (approved/active) listings are loaded as candidates (capped at 80; when
  the catalogue is larger, listings are ranked by keyword relevance first).
- The model must answer with JSON matching `{ reply, listingIds, followUps }`;
  returned ids are filtered to real candidates (deduped, max 4) and follow-ups are
  cleaned (3-90 chars, max 3).
- Up to two attempts are made for transient Gemini failures (429/5xx, timeout,
  malformed output). Failures return `502` with a friendly message; a missing API
  key returns `503`; the per-IP limit returns `429` with `Retry-After`.
- An empty catalogue returns a canned reply without calling Gemini.

## Project structure

```
src/
  app.ts, index.ts           Express app wiring + server bootstrap
  config/                    env (Zod-validated) and MongoDB connection
  models/                    Mongoose schemas (User, Category, Listing, Order, Payment, Review, SellerApplication)
  middlewares/               JWT auth (authenticate / role guards) and error handling
  validators/                Zod request schemas
  services/                  Listing helpers, order serialization, payments, reviews, assistant
  controllers/               Route handlers grouped by area
  routes/                    Express routers mounted under /api
  seed/                      Idempotent seed script
```

## Error handling

- `AppError(message, status)` for expected failures.
- Zod errors become `400` with `{ success: false, message: "Validation failed", errors }`.
- Mongo duplicate key (`11000`) becomes `409 Duplicate value for <field>`.
- Unknown routes return `404 Route not found: METHOD /path`.
- Stripe and Gemini secrets are never logged; assistant failure logs redact the API key.
