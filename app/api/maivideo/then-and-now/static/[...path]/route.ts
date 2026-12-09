import { proxyMaiVideoThenAndNowStatic } from "../../../../../lib/maivideo-then-and-now-proxy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ path: string[] }> };

export async function GET(request: Request, context: RouteContext) {
  const { path } = await context.params;
  return proxyMaiVideoThenAndNowStatic(request, path || []);
}

export async function HEAD(request: Request, context: RouteContext) {
  const { path } = await context.params;
  return proxyMaiVideoThenAndNowStatic(request, path || []);
}
