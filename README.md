# Bechedaw.com - Server API

Express + TypeScript + MongoDB backend for **Bechedaw.com**, a community buy-and-sell
marketplace in Bangladesh. It powers the public catalogue, verified seller shops, Stripe
checkout and order fulfilment, verified purchase reviews, imgbb image uploads with
private MongoDB verification documents, in-app notifications, buyer / seller / admin
dashboards, MongoDB-aggregation analytics and the Gemini-powered shopping assistant.

- **Repository:** <https://github.com/sadi-logic/Assignment-10-server>
- **Live API URL:** _to be added after the Vercel deployment_ (see [Deploying to Vercel](#deploying-to-vercel); locally `http://localhost:5000/api`)
- **Client repository:** <https://github.com/sadi-logic/Assignment-10-client>

## Tech stack

- **Runtime:** Node.js 20+, ESM (`"type": "module"`)
- **Framework:** Express 5, Mongoose 9, Zod 4
- **Auth:** BetterAuth lives in the Next.js client; this API verifies the short-lived
  JWT it issues against the client's remote JWKS (`BETTER_AUTH_URL/api/auth/jwks`)
  and loads the caller's role, seller status and ban flags from MongoDB on every request
- **Payments:** Stripe Checkout (test mode) with a signed webhook + confirm fallback
- **Uploads:** imgbb for public images (profile, listing and category photos) via the
  server-side `IMGBB_API_KEY`; seller NID / business documents are stored privately in
  MongoDB (`sellerDocuments`) and only ever leave the server as an authenticated binary
  stream for admins
- **AI:** Google Gemini via `@google/genai`

## Getting started

```bash
npm install
cp .env.example .env   # then fill in your own values
npm run seed           # categories, admin account, demo buyer/seller and sample listings
npm run dev            # http://localhost:5000/api
```

`npm run seed` is idempotent. It needs the Next.js client running at `BETTER_AUTH_URL`
because the demo buyer/seller and admin accounts are created through BetterAuth's
sign-up endpoint (so password hashes and JWT accounts stay in sync). Keep the client
running at `CLIENT_URL` too, since it is the only origin allowed by CORS.

### Environment variables

| Variable | Required | Notes |
| --- | --- | --- |
| `NODE_ENV` | no | `development` (default), `production` or `test` |
| `PORT` | no | API port, default `5000` (Vercel ignores it) |
| `CLIENT_URL` | no | Comma-separated allowed CORS origins, default `http://localhost:3000` |
| `MONGODB_URI` | yes | MongoDB connection string (same database as the client) |
| `BETTER_AUTH_URL` | yes | Client base URL; JWT issuer + JWKS source |
| `STRIPE_SECRET_KEY` | for checkout | Stripe test-mode secret key |
| `STRIPE_WEBHOOK_SECRET` | for webhook | Signing secret for `POST /api/payments/webhook` |
| `IMGBB_API_KEY` | for public image uploads | Free API key from <https://api.imgbb.com/>. Used server-side only for profile, listing and category photos. Without it those endpoints answer `503` with a setup hint; private document uploads (MongoDB) and the rest of the API still work |
| `GEMINI_API_KEY` | for assistant | Enables the shopping assistant; without it `/api/assistant` returns `503` |
| `GEMINI_MODEL` | no | Overrides the model, default `gemini-3.5-flash-lite` |
| `ADMIN_NAME`, `ADMIN_EMAIL`, `ADMIN_PASSWORD` | for seed | Used only by `npm run seed` to create the admin account |
| `SEED_BUYER_EMAIL`, `SEED_BUYER_PASSWORD`, `SEED_SELLER_EMAIL`, `SEED_SELLER_PASSWORD` | no | Override the demo accounts created by `npm run seed` |

Never commit `.env`. `.env.example` only contains placeholders.

### Scripts

| Script | What it does |
| --- | --- |
| `npm run dev` | Start the API with `tsx watch` |
| `npm run build` | Compile TypeScript to `dist/` |
| `npm start` | Run the compiled server (`dist/index.js`) |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run seed` | Seed categories, the admin account, demo buyer/seller and sample listings |

## Test accounts

These accounts are created by `npm run seed` (run it from this folder while the client
dev server is running). Every dashboard and role flow can be tested with them.

| Role | Email | Password | What it can do |
| --- | --- | --- | --- |
| Buyer | `buyer@bechedaw.test` | `BechedawBuyer1` | Browse, wishlist, checkout, track orders, confirm delivery, review delivered purchases, apply to become a seller |
| Seller | `seller@bechedaw.test` | `BechedawSeller1` | Approved shop "Nusrat's Preloved Corner": create and edit listings, ship/deliver sales, buy from other sellers, view seller analytics and payments |
| Admin | `onik96ahmed@gmail.com` | `BechedawAdmin2026` | Seeded admin console: users, sellers, listings, categories, orders, transactions, reviews, platform analytics |

The admin test account is created from `ADMIN_NAME`, `ADMIN_EMAIL` and `ADMIN_PASSWORD`
when `npm run seed` runs. The buyer/seller demo credentials can be changed with the
`SEED_*` variables above; use your own admin credentials for a production deployment.

## Features

- **Auth & roles:** `user`, `seller` and `admin`. The API trusts only the BetterAuth
  JWT for identity, then re-reads `role`, `sellerStatus`, `isBanned` and `isSuspended`
  from MongoDB, so stale tokens cannot keep old privileges. `sellerOnly` requires an
  approved, non-suspended, non-banned seller. Self-registration can only create `user`
  or `seller`; admin accounts come from the seed script. The client's BetterAuth
  `/update-user` hook rejects any attempt to change `role` or `sellerStatus`, and the
  server's profile endpoint only accepts name, phone, address and profile image.
- **Catalogue:** public listing browser with search, category, price range, condition,
  location, featured filter, seller filter and sorting; detail view with view counter.
  Only `approved` / `active` listings are public.
- **Seller onboarding:** buyers submit an application with a shop name, description
  and a privately uploaded NID / business document. Admins approve or reject with a
  reason; approved applicants become sellers, rejected applicants can re-apply.
- **Image uploads & private documents:**
  - Public image endpoints send the validated file to imgbb (`POST
    https://api.imgbb.com/1/upload`) with the server-only `IMGBB_API_KEY` and store
    only the returned `data.url`:
    - `POST /api/uploads/avatar` (any signed-in member) - profile photo.
    - `POST /api/uploads/listing` (approved sellers) - listing photo; up to 6 per
      listing (enforced by the client).
    - `POST /api/uploads/category` (admin only) - category cover image.
  - `POST /api/uploads/document` (buyers and sellers) - NID / business document
    stored privately in the MongoDB `sellerDocuments` collection, never on imgbb. The
    binary `data` field is excluded from normal queries. Seller-facing payloads only
    expose `"Uploaded document"`, `documentUploaded: true` and (for old references)
    `documentLegacy: true`.
  - All uploads accept JPG, PNG or WebP up to 4 MB as multipart field `file`. The
    file's magic bytes must match its declared MIME type.
  - `GET /api/admin/sellers/:userId/document` streams the stored bytes straight from
    MongoDB to an authenticated admin with `Cache-Control: no-store`,
    `X-Content-Type-Options: nosniff` and an inline `Content-Disposition`. Old
    Cloudinary references (`cld:doc:...`) return `410` with a clear message asking the
    seller to upload the document again.
- **Checkout & orders:** Stripe Checkout sessions in BDT for a listing; the webhook
  (and a confirm fallback) records the payment, marks the order paid, reserves the
  listing and cancels competing unpaid orders with automatic refunds. Duplicate
  webhook deliveries are idempotent. Sellers can buy from other shops but not their
  own listings.
- **Fulfilment:** paid orders move `pending -> confirmed -> shipped -> delivered`.
  Sellers mark paid orders shipped (with an optional handover note); buyers confirm
  delivery on shipped orders (sellers can still mark delivered as a fallback); admins
  can inspect every order and issue full refunds. Buyers can cancel unpaid checkouts.
- **Verified reviews:** buyers can review a delivered, paid order once. Reviews are
  verified purchases (`verified: true`) and power listing ratings, seller shop
  ratings and average / distribution summaries. `GET /api/reviews/testimonials` returns
  real 4-5 star reviews with comments for the home page; nothing is hard-coded.
- **Wishlist:** persisted per user (`GET /api/wishlist`, `POST /api/wishlist/:listingId`,
  `DELETE /api/wishlist/:listingId`).
- **Notifications:** in-app notifications (stored in the `notifications` collection) are
  created when an admin approves, rejects or removes a listing; when a seller
  application is approved or rejected; when a seller is suspended or a buyer is
  promoted to seller; when a seller receives a new paid order; and when a payment
  succeeds for a buyer. Users can
  list their notifications with an unread count, mark one as read or mark all as read.
- **Payment history:** `GET /api/payments/mine` (any member) and
  `GET /api/payments/seller` (seller) return rows plus a summary
  (`totalTransactions`, `totalPaid`, `paidCount`, `refundedAmount`).
- **Analytics (`/api/analytics/*`):** every figure is computed in MongoDB with
  aggregation pipelines (`$facet`, `$group`, `$lookup`, `$cond`, `$dateToString`,
  `$bucket`-style month grouping) - no in-memory counting and no stored totals.
  - Buyer: totals, monthly orders/spend, order status mix, recent orders, recent reviews, wishlist count.
  - Seller: listing counts by status, order counts, paid revenue, pending shipments, monthly orders/revenue, listing/order status mix, popular categories, recent orders.
  - Admin: users by role and seller status (pending/approved/rejected/banned/suspended),
    listing status counts, order counts/revenue/status mix, payment totals, pending
    applications, monthly listings/orders/revenue, seller-application funnel, top
    sellers by paid revenue, popular categories, payment status mix, recent orders.
- **Admin console data:** user search and role filter, ban/unban, promote to seller,
  seller list/detail with private document access, seller approve/reject and
  suspend/unsuspend/ban/unban, listing moderation (approve, reject with reason,
  feature/unfeature, remove), category CRUD, order search/status/date-range filters
  and refunds, payment transaction ledger with filters, review listing and deletion.
- **AI shopping assistant:** Gemini answers shopper questions grounded only in live,
  admin-approved listings, returns up to four matching listing ids as full listing
  cards plus follow-up suggestions, retries transient failures and is rate limited
  per IP (20 requests per minute, with `Retry-After`).

## API overview

Base URL: `http://localhost:5000/api` (locally) or `https://<your-server>.vercel.app/api`.
Every response uses the envelope `{ "success": true, "data": ... }` on success; errors
return `{ "success": false, "message": "..." }` (Zod validation failures add
`errors: [{ "path": "...", "message": "..." }]` with HTTP 400). List endpoints use
`page` / `limit` and return a `pagination` object.

| Area | Method & path | Auth | Purpose |
| --- | --- | --- | --- |
| Health | `GET /health` | public | Liveness + database status |
| Assistant | `POST /assistant` | public, rate limited | Gemini shopping assistant (`{ message, history? }`) |
| Analytics | `GET /analytics/buyer` | signed-in member | Buyer overview stats and charts |
| Analytics | `GET /analytics/seller` | approved seller | Seller overview stats and charts |
| Analytics | `GET /analytics/admin` | admin | Platform overview stats and charts |
| Categories | `GET /categories`, `GET /categories/:slug` | public | Active categories with live listing counts |
| Listings | `GET /listings` | public | Search / filter (`search`, `category`, `seller`, `categoryId`, `minPrice`, `maxPrice`, `condition`, `location`, `featured`, `sort`, `page`, `limit`) |
| Listings | `GET /listings/:id`, `GET /listings/:id/reviews` | public | Approved/active listing detail and reviews + summary |
| Listings | `GET /listings/mine`, `GET /listings/mine/:id` | seller | Seller's own listings with status counts |
| Listings | `POST /listings`, `PATCH /listings/:id`, `DELETE /listings/:id` | approved seller | Create / edit (re-enters moderation) / delete unused listing |
| Sellers | `GET /sellers/:id`, `GET /sellers/:id/reviews` | public | Approved seller shop profile and reviews |
| Uploads | `POST /uploads/avatar` | signed-in member | Upload a profile photo to imgbb (multipart `file`) |
| Uploads | `POST /uploads/listing` | approved seller | Upload a listing photo to imgbb (multipart `file`) |
| Uploads | `POST /uploads/category` | admin | Upload a category cover image to imgbb (multipart `file`) |
| Uploads | `POST /uploads/document` | buyer or seller | Upload a private NID / business document stored in MongoDB (multipart `file`) |
| Wishlist | `GET /wishlist`, `POST /wishlist/:listingId`, `DELETE /wishlist/:listingId` | signed-in member | Read / add / remove saved listings |
| Orders | `POST /orders`, `GET /orders`, `GET /orders/:id`, `POST /orders/:id/cancel`, `PATCH /orders/:id/deliver` | buyer or seller | Checkout session, order history, detail, cancel unpaid order, confirm delivery on a shipped paid order |
| Payments | `POST /payments/webhook`, `POST /payments/confirm` | Stripe signature / bearer | Mark paid orders and reserve listings |
| Payments | `GET /payments/mine`, `GET /payments/seller` | signed-in member / seller | Payment history + summary |
| Reviews | `GET /reviews/testimonials`, `GET /reviews/mine`, `POST /reviews` | public / bearer / bearer | Home-page testimonials, own reviews, create the one review per delivered paid order |
| Notifications | `GET /notifications`, `PATCH /notifications/:id/read`, `POST /notifications/read-all` | signed-in member | List with unread count, mark one / all read |
| Seller orders | `GET /seller/orders`, `GET /seller/orders/:id`, `PATCH /seller/orders/:id` | approved seller | Sales queue; actions `ship` (optional `trackingNote`) and `deliver` |
| Seller reviews | `GET /seller/reviews` | approved seller | Reviews left for the signed-in seller |
| Seller applications | `GET /seller-applications/me`, `PUT /seller-applications/me` | buyer or seller | Read / submit the seller application (business name, description, uploaded document) |
| Profile | `GET /profile`, `PATCH /profile` | signed-in member | Read / update name, phone, address and profile photo URL |
| Admin - overview | `GET /admin/stats` | admin | Platform totals (kept for compatibility; `/analytics/admin` is the dashboard source) |
| Admin - users | `GET /admin/users`, `GET /admin/users/:id`, `PATCH /admin/users/:id/status`, `PATCH /admin/users/:id/promote` | admin | Search/filter members, details, `ban` / `unban`, promote to seller |
| Admin - sellers | `GET /admin/sellers`, `GET /admin/sellers/:userId`, `PATCH /admin/sellers/:userId` | admin | Seller applications queue, detail, moderation (`approve` / `reject` + reason) |
| Admin - sellers | `GET /admin/sellers/:userId/document`, `PATCH /admin/sellers/:userId/access` | admin | Stream the private document bytes from MongoDB (`Cache-Control: no-store`; `410` for legacy Cloudinary references); access actions `suspend`, `unsuspend`, `ban`, `unban` |
| Admin - listings | `GET /admin/listings`, `PATCH /admin/listings/:id` | admin | Listing moderation: `approve`, `reject` (+ `rejectionReason`), `feature`, `unfeature`, `remove` |
| Admin - categories | `GET /admin/categories`, `POST /admin/categories`, `PATCH /admin/categories/:id`, `DELETE /admin/categories/:id` | admin | Category CRUD |
| Admin - orders | `GET /admin/orders`, `GET /admin/orders/:id`, `POST /admin/orders/:id/refund` | admin | Order oversight with status/search/date filters, detail, Stripe refund |
| Admin - transactions | `GET /admin/transactions` | admin | Payment ledger with status and date-range filters |
| Admin - reviews | `GET /admin/reviews`, `DELETE /admin/reviews/:id` | admin | Review moderation |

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
- `GET /api/reviews/testimonials` only returns real reviews with a rating of 4 or 5
  and a non-empty comment, so the home page never shows invented quotes.

### Upload rules

- Multipart field name is `file`; max size 4 MB (`413` when larger); one file per request.
- Allowed MIME types are `image/jpeg`, `image/png` and `image/webp`; the server also
  checks magic bytes and rejects mismatches (`400`).
- Public images (avatar, listing photo, category cover) are forwarded to imgbb from
  the server using `IMGBB_API_KEY`; only the returned imgbb `data.url` is stored in
  MongoDB. The API key is never sent to the client or written to logs. If the key is
  missing those endpoints return `503` with a setup message; if imgbb fails or returns
  an unexpected response the API answers `502` with a generic retry message.
- Seller NID / business documents are stored in MongoDB (`sellerDocuments`) as
  `db:doc:<documentId>` and are never sent to imgbb or any other public host. The
  binary payload is excluded from normal queries; only the admin download handler
  selects it and streams it with `Cache-Control: no-store`. Seller application
  payloads only ever expose `"Uploaded document"` plus `documentUploaded` and
  `documentLegacy`; replaced documents are deleted best-effort. Re-applying without a
  new file keeps a valid stored document, but a legacy `cld:doc:` reference must be
  replaced with a fresh upload.
- Old Cloudinary document references (`cld:doc:...`) are detected only to explain the
  failure: `GET /api/admin/sellers/:userId/document` returns `410` with a message
  asking the seller to upload again, and `PUT /api/seller-applications/me` rejects a
  legacy reference (`400`). New uploads never use Cloudinary.

### Assistant notes

- Request body: `{ message: string (2-500), history?: [{ role, content }] (max 8) }`.
- Only live (approved/active) listings are loaded as candidates (capped at 80; when
  the catalogue is larger, listings are ranked by keyword relevance first).
- The model must answer with JSON matching `{ reply, listingIds, followUps }`;
  returned ids are filtered to real candidates (deduped, max 4) and follow-ups are
  cleaned (3-90 chars, max 3).
- Up to two attempts are made for transient Gemini failures (429/5xx, timeout,
  malformed output). Failures return `502` with a friendly message; a missing API
  key returns `503`; the per-IP limit returns `429` with `Retry-After`. Because the
  API runs behind Vercel's edge proxy, `trust proxy` is set to `1` so `req.ip` (and the
  rate limiter) sees the real visitor.
- An empty catalogue returns a canned reply without calling Gemini.

## Deploying to Vercel

The client and the API are deployed as two separate Vercel projects from the two
GitHub repositories.

1. Push this repository to GitHub and import it at <https://vercel.com/new>.
2. Keep the default Node runtime. `vercel.json` rewrites every request to the
   serverless entry point `api/index.ts`, which wraps the same Express app used by
   `src/index.ts` and opens a shared MongoDB connection lazily on cold starts. The
   build command stays `npm run build`.
3. Add the environment variables from the table above to the Vercel project
   (`NODE_ENV=production`, `MONGODB_URI`, `BETTER_AUTH_URL=https://<client>.vercel.app`,
   `CLIENT_URL=https://<client>.vercel.app`, `STRIPE_SECRET_KEY`,
   `STRIPE_WEBHOOK_SECRET`, `GEMINI_API_KEY`, `IMGBB_API_KEY`, and `ADMIN_*` if you
   want to run the seed against the production database).
4. Deploy and open `https://<server>.vercel.app/api/health` - it should return
   `{ "success": true, ... }`. The API base URL is `https://<server>.vercel.app/api`.
5. In the client Vercel project set `NEXT_PUBLIC_API_URL=https://<server>.vercel.app/api`.
   In Stripe, point the webhook endpoint at
   `https://<server>.vercel.app/api/payments/webhook`.
6. Seed the production database once from your machine with the same `MONGODB_URI`
   and `BETTER_AUTH_URL=https://<client>.vercel.app`, then run `npm run seed`.
7. Replace the live URL placeholder at the top of this README and of the client README
   with the deployed URLs.

## npm packages

**Runtime dependencies** (`package.json`)

| Package | Why it is used |
| --- | --- |
| `express` | HTTP framework and routing |
| `mongoose` | MongoDB schemas, queries and aggregation pipelines |
| `zod` | Request validation and environment validation |
| `dotenv` | Loads `.env` in local development |
| `cors` | Allows the configured client origin(s) |
| `cookie-parser` | Reads cookies if a client sends them alongside the bearer token |
| `jose` | Fetches and verifies BetterAuth JWTs via the remote JWKS |
| `stripe` | Checkout sessions, webhooks and refunds |
| `multer` | In-memory multipart parsing for the 4 MB image uploads |
| `@google/genai` | Gemini shopping assistant |

imgbb is called through Node's built-in `fetch`, `FormData` and `AbortSignal.timeout`
APIs, and private documents use Mongoose's `Buffer` type, so no image SDK or cloud
storage package is required.

**Dev dependencies**

| Package | Why it is used |
| --- | --- |
| `typescript` | Type-checking and build (`tsc`) |
| `tsx` | Runs TypeScript directly for `npm run dev` and `npm run seed` |
| `@types/node`, `@types/express`, `@types/cors`, `@types/cookie-parser`, `@types/multer` | Type definitions |

## Project structure

```
api/
  index.ts                   Vercel serverless wrapper around the Express app
src/
  app.ts, index.ts           Express app wiring + local server bootstrap
  config/                    env (Zod-validated) and MongoDB connection
  models/                    Mongoose schemas (User, Category, Listing, Order, Payment, Review, SellerApplication, SellerDocument, Notification)
  middlewares/               JWT auth (authenticate / role guards), upload (multer), error handling
  validators/                Zod request schemas
  services/                  Listing helpers, order serialization, payments, reviews, assistant, imgbb + MongoDB document upload service
  controllers/               Route handlers grouped by area
  routes/                    Express routers mounted under /api
  seed/                      Idempotent seed script
vercel.json                  Rewrites every path to api/index.ts
```

## Error handling

- `AppError(message, status)` for expected failures.
- Zod errors become `400` with `{ success: false, message: "Validation failed", errors }`.
- Mongo duplicate key (`11000`) becomes `409 Duplicate value for <field>`.
- Unknown routes return `404 Route not found: METHOD /path`.
- Stripe, Gemini and imgbb secrets are never logged; assistant and upload failure
  logs redact credentials.
- When `IMGBB_API_KEY` is not configured, public image upload endpoints return `503`
  with an actionable message instead of crashing; startup does not require imgbb
  credentials, and private document uploads keep working because they use MongoDB.
