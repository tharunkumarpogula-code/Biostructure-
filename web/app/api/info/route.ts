import { PYMOL_TOKEN, PYMOL_URL } from "@/lib/config";

/**
 * Serves structure metadata (chains, sequences, ligands, counts) for a mounted
 * source. The workbench uses it for the metadata table and sequence inspector.
 * GET /api/info?source=pdb:1TUP (or alphafold:P00533)
 */
export async function GET(request: Request) {
  const source = new URL(request.url).searchParams.get("source")?.trim();
  if (!source || !/^[a-zA-Z]+:[A-Za-z0-9_-]+$/.test(source)) {
    return Response.json(
      { error: "Invalid source. Expected pdb:1M17 or alphafold:P00533" },
      { status: 400 },
    );
  }

  try {
    const upstream = await fetch(`${PYMOL_URL}/info/${encodeURIComponent(source)}`, {
      headers: PYMOL_TOKEN ? { "X-PyMOL-Token": PYMOL_TOKEN } : undefined,
      signal: AbortSignal.timeout(90000),
      cache: "no-store",
    });
    const payload = await upstream.json().catch(() => null);
    if (!upstream.ok || !payload) {
      return Response.json(
        { error: `Structure metadata unavailable (${upstream.status})` },
        { status: upstream.status >= 400 ? upstream.status : 502 },
      );
    }
    return Response.json(payload);
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Structure metadata service unavailable" },
      { status: 502 },
    );
  }
}
