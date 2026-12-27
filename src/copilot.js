import { CopilotClient } from "@github/copilot-sdk";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

export function createCopilotClient() {
  const runtimeEnvironment = { ...process.env };
  delete runtimeEnvironment.COPILOT_CLI_PATH;

  return new CopilotClient({
    mode: "empty",
    baseDirectory: join(homedir(), ".copilot"),
    useLoggedInUser: true,
    logLevel: "error",
    env: runtimeEnvironment,
  });
}

export function createCopilotSessionConfig(conversationId) {
  return {
    sessionId: conversationId,
    model: "auto",
    streaming: true,
    workingDirectory: tmpdir(),
    systemMessage: {
      mode: "append",
      content:
        "Você é um assistente de busca. Responda em português, de forma direta e útil, com no máximo 200 palavras. Não alegue ter acessado arquivos, executado ações ou consultado fontes externas.",
    },
    tools: [],
    availableTools: [],
    mcpServers: {},
    customAgents: [],
    includedBuiltinAgents: [],
    includedBuiltinSkills: [],
    skipCustomInstructions: true,
    enableSessionTelemetry: false,
    onPermissionRequest: async () => ({
      kind: "reject",
      feedback: "O acesso a ferramentas está desabilitado neste aplicativo.",
    }),
  };
}
