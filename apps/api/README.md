# Robolingo API

Express API for the Robolingo LINE OA Webchat. It handles LINE webhooks, persists chat data in Supabase, and sends LINE messages.

## Vercel deployment

Deploy this workspace as a separate Vercel project:

| Vercel setting | Value |
| --- | --- |
| Root Directory | `apps/api` |
| Framework Preset | Auto-detect Express |
| Build Command | Leave at Vercel's default (remove the current `npm run build` override) |
| Output Directory | Leave at Vercel's default (no override) |
| Install Command | Leave at Vercel's default so it uses the repository npm workspace lockfile |
| Start Command | Not used for Vercel Functions; leave unset |

Vercel detects `src/index.ts` as the Express entry point. That file imports and instantiates Express directly, registers the existing routes, and exports the Express app as the default export for the Node.js Function. Vercel sends requests to that app, and Express matches the original request paths (`/health`, `/webhook`, `/conversations`, and `/messages/send`); no catch-all rewrite or `vercel.json` is needed. `src/create-app.ts` contains the reusable route setup and is deliberately not named as a Vercel entry point.

The `PORT` variable and `app.listen()` are used only by local `npm run dev:api` / `npm run start:api` scripts. On Vercel, the platform invokes the exported app directly.

Add these variables to the API Vercel project's server-side Environment Variables. Use the API `.env.example` as the name list and enter real values only in Vercel's environment settings:

- `WEB_ORIGIN` — allowed browser origin for Express CORS.
- `ADMIN_API_KEY` — long random key shared with the Next.js server environment. Admin endpoints require this header; it does not replace Admin login.
- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY` — API only; never add this to the web project or browser environment.
- `LINE_CHANNEL_ACCESS_TOKEN`
- `LINE_CHANNEL_SECRET`

`PORT` is optional on Vercel and should normally be omitted there.

After deployment, check `GET https://<api-domain>/health`. Configure LINE Developers to send webhooks to `https://<api-domain>/webhook`. This endpoint stays public for LINE delivery and verifies `X-Line-Signature` against the unmodified request body before processing an event. The read and send endpoints remain protected by `ADMIN_API_KEY`.

## Local development

From the monorepo root, copy the example to `apps/api/.env`, fill in local credentials, and run:

```bash
npm run dev:api
```

The local listener uses `PORT` (default `4000`). Build with `npm run build --workspace=@line-oa/api`; run API tests with `npm run test:api` from the monorepo root. Tests mock LINE and Supabase operations and do not need real credentials.

## Routes

- `GET /health` — public health response.
- `POST /webhook` — public LINE callback with signature verification, event deduplication, and Supabase persistence.
- `GET /conversations` — requires `x-admin-api-key`.
- `GET /conversations/:conversationId/messages` — requires `x-admin-api-key`.
- `POST /messages/send` — requires `x-admin-api-key`; resolves the LINE recipient from the conversation in Supabase.
