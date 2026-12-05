import "dotenv/config";
import { createApiApp } from "./create-app.js";
import { LineMessagingApi } from "./lib/line-messaging-api.js";
import { SupabaseChatRepository } from "./services/chat-repository.js";

const app = createApiApp({
  lineApi: new LineMessagingApi(process.env.LINE_CHANNEL_ACCESS_TOKEN),
  repository: new SupabaseChatRepository(),
  channelSecret: process.env.LINE_CHANNEL_SECRET,
  adminApiKey: process.env.ADMIN_API_KEY,
});

// Vercel imports this default export as one Node.js Function. Local npm scripts
// still start the same Express app on PORT.
if (!process.env.VERCEL) {
  const port = Number(process.env.PORT ?? 4000);
  app.listen(port, () => {
    console.log(`API listening on http://localhost:${port}`);
  });
}

export default app;
