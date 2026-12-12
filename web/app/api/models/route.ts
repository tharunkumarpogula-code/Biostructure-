import { DEFAULT_MODEL, LLM_PROVIDER, listModels } from "@/lib/llm";

export async function GET() {
  try {
    const { models, defaultModel } = await listModels();
    return Response.json({ models, defaultModel, provider: LLM_PROVIDER });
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
