# Robolingo LINE OA Webchat

Monorepo for the Robolingo customer support webchat.

## Workspaces

- `apps/web` — Next.js 15, TypeScript and Tailwind CSS frontend
- `apps/api` — Express and TypeScript API
- `supabase/migrations` — versioned PostgreSQL schema migrations

## Local development

Use Node.js 20 or later and npm. Install packages from the repository root:

```bash
npm install
```

Copy both environment templates and configure the server-to-server key before starting the apps:

```bash
cp apps/api/.env.example apps/api/.env
cp apps/web/.env.example apps/web/.env.local
openssl rand -hex 32
```

Set the generated value as `ADMIN_API_KEY` in both files. Set Supabase service-role and LINE credentials only in `apps/api/.env`. The web app also needs its server-side Supabase Auth URL, publishable key, and configured Admin user UUID; see the Admin authentication setup below.

Run the apps in separate terminals:

```bash
npm run dev:web
npm run dev:api
```

The web app is available at `http://localhost:3000` and the API at `http://localhost:4000`.

## Supabase setup

1. Create a project in the [Supabase Dashboard](https://supabase.com/dashboard).
2. In the project settings, copy the Project URL, server-side `service_role` key, and publishable key. The API uses `service_role`; the web server uses only the publishable key for Supabase Auth.
3. Copy `apps/api/.env.example` to `apps/api/.env`, then set `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`. Keep this file private. Never add either value to the web app or prefix it with `NEXT_PUBLIC_`.
4. Install the [Supabase CLI](https://supabase.com/docs/guides/cli) if it is not already available. From the repository root, authenticate, link this checkout to the project, and apply pending migrations:

   ```bash
   npx supabase login
   npx supabase link --project-ref <your-project-ref>
   npx supabase db push --remote
   ```

   The project ref is in the Supabase project URL (`https://<project-ref>.supabase.co`). Apply migrations in filename order; they create the tables, message RPC, and inbox view. Review pending changes before confirming the CLI prompt. Do not apply migrations automatically to a production database.

## Admin authentication setup

1. In Supabase Dashboard, open **Authentication → Sign In / Providers** and enable Email authentication. Turn off public sign-ups so only accounts created or invited by an administrator can sign in. Keep email confirmation enabled for the Admin account.
2. Under **Authentication → Users**, create or invite the Admin account. Copy its Auth user UUID; set it as `ADMIN_USER_ID` in `apps/web/.env.local` and in the web deployment's server-side environment.
3. Configure `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` in `apps/web/.env.local`. These are used only by server-side Supabase SSR code. Never place `SUPABASE_SERVICE_ROLE_KEY`, LINE credentials, or `ADMIN_API_KEY` in browser code or `NEXT_PUBLIC_*` variables.
4. Keep `API_BASE_URL` and `ADMIN_API_KEY` in the web server environment. Keep the matching `ADMIN_API_KEY`, service-role key, and LINE credentials in `apps/api/.env` or the API deployment's secret store.
5. Set the Supabase **Site URL** to the web app origin. Add local and production app URLs under allowed redirect URLs if using email confirmation or recovery links.

The web app uses server-managed Email/Password sign-in and sign-out. Session cookies are `HttpOnly`, `SameSite=Lax`, and `Secure` in production; middleware refreshes them. The Inbox page and every Next.js data/send Route Handler verify the current user with Supabase Auth and compare its UUID with `ADMIN_USER_ID`. Missing sessions receive `401`; signed-in users with another UUID receive `403`. No Chat schema changes or browser-side Supabase client are required.

Supabase Auth provides rate limits for sign-in; configure the project's Auth rate limits in the Dashboard. Message sending does not use an in-memory limiter because it would not work reliably across serverless or multi-instance deployments. Before exposing a public URL, configure a hosting-edge or API-gateway rate limit for `POST /api/messages/send`, keyed by the authenticated Admin/session, and consider a WAF limit for invalid webhook traffic.

## Database and access strategy

Apply the three files under `supabase/migrations` in filename order. The first creates the tables, indexes, foreign keys, timestamp triggers, and Realtime publication membership; the second adds the one-conversation-per-user constraint and atomic idempotent `record_message` function; the third adds the RLS-invoker inbox view used by the conversation list API. They are additive and do not change the web UI schema or existing LINE message data. They have not been applied to a remote database.

Row Level Security is enabled on all three tables. No policies are created for `anon` or `authenticated`, and those roles have no direct table grants, so browser clients cannot read or write these records. The API obtains a lazy, server-only Supabase client from `apps/api/src/lib/supabase.ts`; it uses `SUPABASE_SERVICE_ROLE_KEY`, which bypasses RLS. Keep that key only in the API environment and add authorization checks to trusted API routes before exposing data. Realtime is enabled at the database publication level; browser subscriptions will remain blocked until narrowly scoped RLS policies are designed and added.

`messages.line_message_id` has a unique partial index for non-null values to make webhook retries idempotent. Timestamps use `timestamptz` with PostgreSQL `now()` defaults; `updated_at` is maintained by database triggers.

## LINE Messaging API setup

1. Create a Messaging API channel for your LINE Official Account in the [LINE Developers Console](https://developers.line.biz/console/). Copy the channel secret from **Basic settings** and issue a channel access token from **Messaging API** settings.
2. Add `LINE_CHANNEL_SECRET` and `LINE_CHANNEL_ACCESS_TOKEN` to `apps/api/.env`. Keep both values server-side; do not place them in `apps/web`, `NEXT_PUBLIC_*` variables, source control, or client responses.
3. Deploy the API at a publicly reachable HTTPS URL. In the channel’s **Messaging API → Webhook settings**, set the webhook URL to `https://<your-api-host>/webhook`, enable **Use webhook**, and use **Verify** to confirm delivery. LINE requires signature verification using the unmodified raw request body and channel secret ([official signature guidance](https://developers.line.biz/en/docs/messaging-api/verify-webhook-signature/)).
4. The API handles text message and follow events. It fetches user profiles using the [Get profile endpoint](https://developers.line.biz/en/reference/messaging-api/#get-profile), stores message events, and sends replies through the [Push message endpoint](https://developers.line.biz/en/reference/messaging-api/#send-push-message).

Required API environment variables are listed in `apps/api/.env.example`: `PORT`, `WEB_ORIGIN`, `ADMIN_API_KEY`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `LINE_CHANNEL_ACCESS_TOKEN`, and `LINE_CHANNEL_SECRET`. The web server variables in `apps/web/.env.example` are `API_BASE_URL`, `ADMIN_API_KEY`, `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, and `ADMIN_USER_ID`. The publishable key is used only by server code here; never add the service-role key or LINE credentials to the web environment.

### API endpoints

- `POST /webhook` — accepts LINE webhook payloads after raw-body signature verification. Invalid signatures receive `401`; successfully processed or safely deduplicated events receive `200`.
- `GET /conversations?limit=50&offset=0` — returns user profile, latest message, unread count, timestamps, and pagination metadata.
- `GET /conversations/:conversationId/messages?limit=50&offset=0` — returns a chronological page of messages for a conversation.
- `POST /messages/send` — JSON body `{ "conversationId": "<uuid>", "text": "..." }`. The recipient LINE user ID is resolved from the database, never accepted from the request.

Conversation reads and message sends require the `x-admin-api-key` header. The browser never receives this key: same-origin Next.js Route Handlers under `/api/conversations`, `/api/conversations/:conversationId/messages`, and `/api/messages/send` verify the Admin session first, then add the key server-side before proxying to Express. The Express API key remains a backend credential and does not replace Admin user authentication.

The inbox refreshes the conversation list every 10 seconds and the selected conversation’s messages every 5 seconds. Supabase service-role credentials remain in the API only.

Automated API tests use mocked LINE HTTP responses and an in-memory repository; web authentication tests use mocked sessions. Neither suite requires real Supabase or LINE credentials:

```bash
npm run test:api
npm run test:web
npm run test
```

The root `npm run test` command runs both API and web suites.

## Workspace commands

```bash
npm run build
npm run typecheck
npm run lint
```
