const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const vm = require("node:vm");
const { NextRequest } = require("next/server");
const ts = require("typescript");

const user = { id: "user-1", email: "mai+100%@example.test", name: "Nguyễn Ánh Mai 🌸" };
const origin = "http://localhost:3012";

function setup(fetch, signals = AbortSignal, clock = Date) {
  const imports = {
    "./seedance-accounts": { claimLegacySeedanceAccounts: async () => {} },
    "./server-store": { claimLegacyWorkspace: async () => {} },
    "./app/lib/agent-access-store": { resolveAgentAccessToken: async () => ({ ownerId: user.id, maiVideoToken: "fixture" }) },
  };
  function load(file) {
    const source = fs.readFileSync(path.join(__dirname, "..", file), "utf8");
    const { outputText } = ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    });
    const exports = {};
    vm.runInNewContext(outputText, {
      exports, fetch, crypto, URL, Headers, TextEncoder, Date: clock, AbortSignal: signals, setTimeout, process: { env: {} },
      require: id => imports[id] || require(id),
    }, { filename: file });
    return exports;
  }
  const shared = load("app/lib/maivideo-auth-shared.ts");
  imports["./maivideo-auth-shared"] = imports["./app/lib/maivideo-auth-shared"] = shared;
  const { proxy } = load("proxy.ts");
  const { proxyMaiVideoPasswordAuth } = load("app/lib/maivideo-auth.ts");
  const headers = { cookie: "maivideo_auth=fixture" };
  return {
    request: (pathname, options = {}) => proxy(new NextRequest(origin + pathname, { headers, ...options })),
    login: () => proxyMaiVideoPasswordAuth(new Request(origin + "/api/auth/login"), "login", { email: user.email, password: "fixture" }),
    session: async (response) => {
      const forwarded = new Headers();
      for (const key of ["id", "name", "email", "role"]) {
        const name = "x-storyai-user-" + key;
        const value = response.headers.get("x-middleware-request-" + name);
        if (value) forwarded.set(name, value);
      }
      imports["next/headers"] = { headers: async () => forwarded };
      return (await load("app/api/auth/session/route.ts").GET()).json();
    },
  };
}

test("login skips the old cookie, sets HttpOnly and preserves Vietnamese user names", async () => {
  const calls = [];
  const app = setup(async url => {
    calls.push(new URL(url).pathname);
    return Response.json({ user, token: "fixture" });
  });
  await app.request("/api/auth/login", { method: "POST" });
  const result = await app.login();
  assert.deepEqual(calls, ["/api/auth/login"]);
  assert.equal(result.status, 200);
  assert.match(result.headers.get("set-cookie"), /maivideo_auth=fixture; Path=\/; HttpOnly/);
  assert.deepEqual(await result.json(), { success: true, user });
  assert.deepEqual(await app.session(await app.request("/api/auth/session")), { user });
});

test("a slow response body times out without sending the password twice", async () => {
  const controller = new AbortController();
  let posts = 0;
  const app = setup(async () => {
    posts++;
    return { text: async () => { controller.abort(); throw controller.signal.reason; } };
  }, { timeout: ms => { assert.equal(ms, 90_000); return controller.signal; } });
  const response = await app.login();
  assert.equal(response.status, 504);
  assert.equal((await response.json()).code, "MAIVIDEO_AUTH_TIMEOUT");
  assert.equal(posts, 1);
});

test("a temporary outage never grants access or drops the session, and recovery uses the same cookie", async () => {
  let online = false;
  let now = Date.now();
  let calls = 0;
  const app = setup(async () => {
    calls++;
    return online ? Response.json({ user }) : new Response(null, { status: 503 });
  }, AbortSignal, { now: () => now });
  const [page, api, agent] = await Promise.all([
    app.request("/dashboard"), app.request("/api/auth/session"),
    app.request("/api/agent/v1/projects", { headers: { authorization: "Bearer storyai_mcp_fixture" } }),
  ]);
  for (const response of [page, api, agent]) {
    assert.equal(response.status, 503);
    for (const key of ["location", "set-cookie", "x-middleware-next"]) assert.equal(response.headers.get(key), null);
  }
  assert.match(await page.text(), /Thử lại/);
  for (const response of [api, agent]) assert.equal((await response.json()).code, "MAIVIDEO_AUTH_UNAVAILABLE");
  online = true;
  now += 4_999;
  assert.equal((await app.request("/api/projects")).status, 503);
  assert.equal(calls, 1);
  now += 1;
  assert.deepEqual(await app.session(await app.request("/api/auth/session")), { user });
});

test("concurrent checks share a single retry after a network failure", async () => {
  let calls = 0;
  const app = setup(async () => {
    if (++calls === 1) throw new TypeError("connection reset");
    return Response.json({ user });
  });
  const results = await Promise.all([app.request("/dashboard"), app.request("/api/projects")]);
  assert.ok(results.every(r => r.headers.get("x-middleware-next") === "1"));
  assert.equal(calls, 2);
});

test("invalid credentials and rejected sessions still require login", async () => {
  const app = setup(async () => Response.json({ detail: "Sai mật khẩu" }, { status: 401 }));
  assert.equal((await app.login()).status, 401);
  assert.equal((await app.request("/api/projects")).status, 401);
  const page = await app.request("/dashboard");
  assert.equal(page.status, 307);
  assert.equal(new URL(page.headers.get("location")).searchParams.get("next"), "/dashboard");
});
