import "dotenv/config";
import { createApiApp } from "./app.js";
import { LineMessagingApi } from "./lib/line-messaging-api.js";
import { SupabaseChatRepository } from "./services/chat-repository.js";

const port = Number(process.env.PORT ?? 4000);

const app = createApiApp({
  lineApi: new LineMessagingApi(process.env.LINE_CHANNEL_ACCESS_TOKEN),
  repository: new SupabaseChatRepository(),
  channelSecret: process.env.LINE_CHANNEL_SECRET,
  adminApiKey: process.env.ADMIN_API_KEY,
});

app.listen(port, () => {
  console.log(`API listening on http://localhost:${port}`);
});
