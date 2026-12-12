import { PYMOL_TOKEN, PYMOL_URL } from "@/lib/config";

/**
 * Serves raw coordinates to the in-browser NGL viewer.
 * GET /api/structure?source=pdb:1M17  (or alphafold:P00533)
 */
export async function GET(request: Request) {
  const source = new URL(request.url).searchParams.get("source")?.trim();
  if (!source || !/^[a-zA-Z]+:[A-Za-z0-9_-]+$/.test(source)) {
    return new Response("Invalid source. Expected pdb:1M17 or alphafold:P00533", { status: 400 });
  }

  try {
    const upstream = await fetch(`${PYMOL_URL}/structure/${encodeURIComponent(source)}`, {
      headers: PYMOL_TOKEN ? { "X-PyMOL-Token": PYMOL_TOKEN } : undefined,
      signal: AbortSignal.timeout(60000),
      cache: "no-store",
    });
    if (!upstream.ok) {
      return new Response(`Structure unavailable (${upstream.status})`, { status: upstream.status });
    }
    const text = await upstream.text();
    return new Response(text, {
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "public, max-age=3600",
      },
    });
  } catch (error) {
    return new Response(
      error instanceof Error ? error.message : "Structure service unavailable",
      { status: 502 },
    );
  }
}
