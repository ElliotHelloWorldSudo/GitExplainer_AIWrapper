import { accessConfig, demoRemaining } from "@/lib/access.js";

// Tells the client how AI requests are paid for on this deployment.
export async function GET(req) {
  const { serverProviders, demo, demoRepos, perVisitor } = accessConfig();
  return Response.json(
    {
      serverKey: serverProviders.length > 0,
      serverProviders,
      demo,
      demoRepos: demo ? demoRepos : [],
      perVisitor: demo ? perVisitor : null,
      remaining: demo ? demoRemaining(req) : null,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
