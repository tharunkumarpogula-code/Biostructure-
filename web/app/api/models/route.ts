import { DEFAULT_MODEL, listModels } from "@/lib/ollama";


export async function GET() {
  try {
    const { models, defaultModel } = await listModels();
    return Response.json({ models, defaultModel });
  } catch (error) {
    return Response.json(
      {
        models: [],
        defaultModel: DEFAULT_MODEL,
        error: error instanceof Error ? error.message : "Ollama unreachable",
      },
      { status: 200 },
    );
  }
}
