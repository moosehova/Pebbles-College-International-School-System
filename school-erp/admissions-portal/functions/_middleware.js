const API_ORIGIN = "https://api.pebbleseducation.com.au";

function isBackendPath(pathname) {
  return (
    pathname === "/api" ||
    pathname.startsWith("/api/") ||
    pathname === "/uploads" ||
    pathname.startsWith("/uploads/")
  );
}

export async function onRequest(context) {
  const { request } = context;
  const incomingUrl = new URL(request.url);

  // Proxy only backend paths. All other requests continue through Pages.
  if (!isBackendPath(incomingUrl.pathname)) {
    return context.next();
  }

  const upstreamUrl = new URL(
    incomingUrl.pathname + incomingUrl.search,
    API_ORIGIN
  );

  try {
    // Preserve method, headers, cookies, authorization and body.
    const upstreamRequest = new Request(upstreamUrl.toString(), request);
    return await fetch(upstreamRequest);
  } catch (error) {
    return Response.json(
      {
        error: "Backend proxy request failed",
        message: error instanceof Error ? error.message : "Unknown upstream error",
      },
      { status: 502 }
    );
  }
}
