const API_ORIGIN = "https://api.pebbleseducation.com.au";

export async function onRequest(context) {
  const { request } = context;
  const incomingUrl = new URL(request.url);
  const upstreamUrl = new URL(incomingUrl.pathname + incomingUrl.search, API_ORIGIN);

  try {
    const upstreamRequest = new Request(upstreamUrl.toString(), request);
    return await fetch(upstreamRequest);
  } catch (error) {
    return Response.json(
      {
        error: "School API proxy request failed",
        message: error instanceof Error ? error.message : "Unknown upstream error",
      },
      { status: 502 }
    );
  }
}
