import { connection } from "next/server";
import { DEFAULT_MODEL, LLM_PROVIDER, listModels } from "@/lib/llm";

export async function GET() {
  // Model availability depends on the live Ollama Cloud account.
  await connection();
  try {
    const { models, defaultModel, warnings } = await listModels();
    return Response.json({
      models,
      defaultModel,
      provider: LLM_PROVIDER,
      ...(warnings?.length ? { warnings } : {}),
    });
  } catch (error) {
    return Response.json(
      {
        models: [],
        defaultModel: DEFAULT_MODEL,
        provider: LLM_PROVIDER,
        error: error instanceof Error ? error.message : "Model service unreachable",
      },
      { status: 200 },
    );
  }
}
