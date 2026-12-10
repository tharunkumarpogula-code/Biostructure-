import { OLLAMA_URL, PYMOL_URL } from "@/lib/ollama";


async function check(url: string): Promise<{ ok: boolean; detail?: string }> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(2500), cache: "no-store" });
    if (!res.ok) return { ok: false, detail: `${res.status}` };
    const body = (await res.json()) as Record<string, unknown>;
    return { ok: true, detail: String(body.pymol_version ?? body.version ?? "") || undefined };
  } catch (error) {
    return { ok: false, detail: error instanceof Error ? error.message : "unreachable" };
  }
}

export async function GET() {
  const [ollama, pymol] = await Promise.all([
    check(`${OLLAMA_URL}/api/tags`),
    check(`${PYMOL_URL}/health`),
  ]);
  return Response.json({
    ollama,
    pymol,
    ready: ollama.ok && pymol.ok,
  });
}
