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

  // Only proxy backend paths. Let Pages serve the React app and its assets.
  if (!isBackendPath(incomingUrl.pathname)) {
    return context.next();
  }

  const upstreamUrl = new URL(
    incomingUrl.pathname + incomingUrl.search,
    API_ORIGIN
  );

  try {
    // Keep the original method, headers, cookies, authorization and body,
    // while changing only the destination to the existing production API.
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
