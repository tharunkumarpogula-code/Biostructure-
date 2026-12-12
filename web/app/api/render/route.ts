import { DEMO_MODE, PYMOL_TIMEOUT_MS, PYMOL_TOKEN, PYMOL_URL } from "@/lib/config";

export const maxDuration = 300;

/** Manual render triggered from the studio toolbar. */
export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  if (!body || typeof body.source !== "string") {
    return Response.json({ error: "source is required" }, { status: 400 });
  }

  try {
    const upstream = await fetch(`${PYMOL_URL}/render`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(PYMOL_TOKEN ? { "X-PyMOL-Token": PYMOL_TOKEN } : {}),
      },
      body: JSON.stringify({
        style: "cartoon",
        color: "spectrum",
        background: "white",
        views: "front",
        width: 1200,
        height: 900,
        ray: true,
        ...body,
        ...(DEMO_MODE ? { views: "front", width: 900, height: 675 } : {}),
      }),
      signal: AbortSignal.timeout(PYMOL_TIMEOUT_MS),
    });

    const payload = await upstream.json().catch(() => ({ error: "Malformed render response" }));
    return Response.json(payload, { status: upstream.status });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Render service unavailable" },
      { status: 502 },
    );
  }
}
