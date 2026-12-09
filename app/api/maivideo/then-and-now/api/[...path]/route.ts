import { proxyMaiVideoThenAndNowApi } from "../../../../../lib/maivideo-then-and-now-proxy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ path: string[] }> };

export async function GET(request: Request, context: RouteContext) {
  const { path } = await context.params;
  return proxyMaiVideoThenAndNowApi(request, path || []);
}

export async function POST(request: Request, context: RouteContext) {
  const { path } = await context.params;
  return proxyMaiVideoThenAndNowApi(request, path || []);
}
