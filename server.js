import { createServer } from "node:http";
import { createApp } from "./src/app.js";
import { createCopilotClient, createCopilotSessionConfig } from "./src/copilot.js";

const client = createCopilotClient();
const app = createApp({ client, createSessionConfig: createCopilotSessionConfig });
const server = createServer(app);

server.listen(3000, "127.0.0.1", () => {
  console.log("Copilot Search disponível em http://localhost:3000");
});

async function shutdown() {
  try {
    await app.locals.chatService.close();
  } catch (error) {
    console.error("Erro ao encerrar as conversas:", error);
    process.exitCode = 1;
  }
  server.close(async () => {
    try {
      const errors = await client.stop();
      for (const error of errors) {
        console.error("Erro ao encerrar o Copilot:", error);
        process.exitCode = 1;
      }
    } catch (error) {
      console.error("Erro ao encerrar o cliente do Copilot:", error);
      process.exitCode = 1;
    }
  });
}

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
