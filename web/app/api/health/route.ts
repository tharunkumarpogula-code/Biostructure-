import { connection } from "next/server";
import { checkLlm, PYMOL_URL } from "@/lib/llm";

async function checkPymol(): Promise<{ ok: boolean; detail?: string }> {
  try {
    const response = await fetch(`${PYMOL_URL}/health`, {
      signal: AbortSignal.timeout(8000),
      cache: "no-store",
    });
    if (!response.ok) return { ok: false, detail: `${response.status}` };
    const body = (await response.json()) as Record<string, unknown>;
    return {
      ok: true,
      detail: String(body.pymol_version ?? body.version ?? "") || "ready",
    };
  } catch (error) {
    return {
      ok: false,
      detail: error instanceof Error ? error.message : "unreachable",
    };
  }
}

export async function GET() {
  // Health must reflect the live services, never a build-time snapshot.
  await connection();
  const [llm, pymol] = await Promise.all([checkLlm(), checkPymol()]);
  return Response.json({
    llm,
    pymol,
    ready: llm.ok && pymol.ok,
  });
}
