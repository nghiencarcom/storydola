const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

function loadTs(relPath, imports = {}, envOverrides = {}, platformOverride = process.platform) {
  const source = fs.readFileSync(path.join(__dirname, "..", relPath), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  });
  const exports = {};
  const moduleObj = { exports };
  const fakeProcess = {
    ...process,
    platform: platformOverride,
    env: { ...process.env, ...envOverrides },
  };
  vm.runInNewContext(outputText, {
    exports,
    module: moduleObj,
    console,
    process: fakeProcess,
    Buffer,
    TextDecoder,
    URL,
    setTimeout,
    clearTimeout,
    require: (id) => {
      if (Object.hasOwn(imports, id)) return imports[id];
      if (id === "./coding-agent-models") {
        return {
          CODING_AGENT_IDS: ["codex", "claude", "antigravity", "gemini"],
          AGENT_MCP_TARGET_IDS: ["codex", "claude", "claude_desktop", "antigravity", "gemini", "gemini_desktop"],
          codingAgentModelPresets: { codex: [], claude: [], antigravity: [], gemini: [] },
        };
      }
      return require(id);
    },
  });
  return moduleObj.exports;
}

function makeTempHome() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "storyai-agent-cfg-"));
}

function fakeOsWithHome(homeDir) {
  return {
    ...os,
    homedir: () => homeDir,
  };
}

function fakeChildProcessNoop() {
  return {
    execFile: (_file, _args, _opts, cb) => {
      const callback = typeof _opts === "function" ? _opts : cb;
      if (typeof callback === "function") callback(null, "", "");
    },
    spawn: () => {
      throw new Error("spawn should not be called in unit test");
    },
  };
}

async function main() {
  // 1. Empty / whitespace mcp_config.json should not trigger INVALID_JSON and should install cleanly
  {
    const homeDir = makeTempHome();
    try {
      const configDir = path.join(homeDir, ".gemini", "config");
      const configPath = path.join(configDir, "mcp_config.json");
      fs.mkdirSync(configDir, { recursive: true });
      fs.writeFileSync(configPath, "   \n\t  ", "utf8");

      const manager = loadTs("app/lib/agent-config-manager.ts", {
        "node:os": fakeOsWithHome(homeDir),
        "node:child_process": fakeChildProcessNoop(),
      });

      const statuses = await manager.getCodingAgentConfigStatuses("storyai_mcp_tok1");
      assert.equal(statuses.antigravity.installed, false);
      assert.equal(statuses.antigravity.error, undefined);

      const installed = await manager.installCodingAgentConfig({
        agent: "antigravity",
        nodePath: process.execPath,
        scriptPath: "/app/scripts/storyai-mcp.mjs",
        baseUrl: "http://127.0.0.1:3012",
        token: "storyai_mcp_tok1",
      });
      assert.equal(installed.configPath, configPath);

      const parsed = JSON.parse(fs.readFileSync(configPath, "utf8"));
      assert.equal(parsed.mcpServers.storyai.env.STORYAI_MCP_TOKEN, "storyai_mcp_tok1");
      assert.equal(parsed.mcpServers.storyai.timeoutSeconds, 1800);
    } finally {
      fs.rmSync(homeDir, { recursive: true, force: true });
    }
  }

  // 2. UTF-16LE BOM mcp_config.json should parse, preserve existing servers, back up, and rewrite as UTF-8
  {
    const homeDir = makeTempHome();
    try {
      const configDir = path.join(homeDir, ".gemini", "config");
      const configPath = path.join(configDir, "mcp_config.json");
      fs.mkdirSync(configDir, { recursive: true });
      const utf16Content = Buffer.concat([
        Buffer.from([0xff, 0xfe]),
        Buffer.from(JSON.stringify({ mcpServers: { other: { command: "npx", args: ["other-mcp"] } } }, null, 2), "utf16le"),
      ]);
      fs.writeFileSync(configPath, utf16Content);

      const manager = loadTs("app/lib/agent-config-manager.ts", {
        "node:os": fakeOsWithHome(homeDir),
        "node:child_process": fakeChildProcessNoop(),
      });

      const statuses = await manager.getCodingAgentConfigStatuses("storyai_mcp_tok2");
      assert.equal(statuses.antigravity.installed, false);
      assert.equal(statuses.antigravity.error, undefined);

      const installed = await manager.installCodingAgentConfig({
        agent: "antigravity",
        nodePath: process.execPath,
        scriptPath: "/app/scripts/storyai-mcp.mjs",
        baseUrl: "http://127.0.0.1:3012",
        token: "storyai_mcp_tok2",
      });
      assert.ok(installed.backupPath && fs.existsSync(installed.backupPath));

      const parsed = JSON.parse(fs.readFileSync(configPath, "utf8"));
      assert.deepEqual(parsed.mcpServers.other, { command: "npx", args: ["other-mcp"] });
      assert.equal(parsed.mcpServers.storyai.env.STORYAI_MCP_TOKEN, "storyai_mcp_tok2");
    } finally {
      fs.rmSync(homeDir, { recursive: true, force: true });
    }
  }

  // 3. JSONC comments + URLs inside strings + trailing commas should parse cleanly and back up on write
  {
    const homeDir = makeTempHome();
    try {
      const configDir = path.join(homeDir, ".gemini", "config");
      const configPath = path.join(configDir, "mcp_config.json");
      fs.mkdirSync(configDir, { recursive: true });
      const jsonc = `{
  // Antigravity MCP servers
  "mcpServers": {
    /* keep URL intact */
    "remote": {
      "url": "https://mcp.example.com/mcp", // inline comment
    },
  },
}
`;
      fs.writeFileSync(configPath, jsonc, "utf8");

      const manager = loadTs("app/lib/agent-config-manager.ts", {
        "node:os": fakeOsWithHome(homeDir),
        "node:child_process": fakeChildProcessNoop(),
      });

      const statuses = await manager.getCodingAgentConfigStatuses("storyai_mcp_tok3");
      assert.equal(statuses.antigravity.installed, false);
      assert.equal(statuses.antigravity.error, undefined);

      const installed = await manager.installCodingAgentConfig({
        agent: "antigravity",
        nodePath: process.execPath,
        scriptPath: "/app/scripts/storyai-mcp.mjs",
        baseUrl: "http://127.0.0.1:3012",
        token: "storyai_mcp_tok3",
      });
      assert.ok(installed.backupPath && fs.existsSync(installed.backupPath));

      const parsed = JSON.parse(fs.readFileSync(configPath, "utf8"));
      assert.equal(parsed.mcpServers.remote.url, "https://mcp.example.com/mcp");
      assert.equal(parsed.mcpServers.storyai.env.STORYAI_MCP_TOKEN, "storyai_mcp_tok3");
    } finally {
      fs.rmSync(homeDir, { recursive: true, force: true });
    }
  }

  // 4. Corrupt mcp_config.json reports INVALID_JSON and repairInvalidConfig backs it up and recovers
  {
    const homeDir = makeTempHome();
    try {
      const configDir = path.join(homeDir, ".gemini", "config");
      const configPath = path.join(configDir, "mcp_config.json");
      fs.mkdirSync(configDir, { recursive: true });
      fs.writeFileSync(configPath, "{ broken json", "utf8");

      const manager = loadTs("app/lib/agent-config-manager.ts", {
        "node:os": fakeOsWithHome(homeDir),
        "node:child_process": fakeChildProcessNoop(),
      });

      const statuses = await manager.getCodingAgentConfigStatuses("storyai_mcp_tok4");
      assert.equal(statuses.antigravity.installed, false);
      assert.equal(statuses.antigravity.error, "INVALID_JSON");

      const installed = await manager.installCodingAgentConfig({
        agent: "antigravity",
        nodePath: process.execPath,
        scriptPath: "/app/scripts/storyai-mcp.mjs",
        baseUrl: "http://127.0.0.1:3012",
        token: "storyai_mcp_tok4",
        repairInvalidConfig: true,
      });
      assert.ok(installed.backupPath && fs.existsSync(installed.backupPath));
      assert.equal(fs.readFileSync(installed.backupPath, "utf8"), "{ broken json");

      const parsed = JSON.parse(fs.readFileSync(configPath, "utf8"));
      assert.equal(parsed.mcpServers.storyai.env.STORYAI_MCP_TOKEN, "storyai_mcp_tok4");
    } finally {
      fs.rmSync(homeDir, { recursive: true, force: true });
    }
  }

  // 5. Desktop App executables make mcpTargetAvailable / getAgentMcpTargetAvailability true even when CLIs are missing
  {
    const homeDir = makeTempHome();
    try {
      const cli = loadTs(
        "app/lib/coding-agent-cli.ts",
        {
          "node:os": fakeOsWithHome(homeDir),
          "./antigravity-acp": { runAntigravityImages: async () => "" },
          "./coding-agent-models": {
            CODING_AGENT_IDS: ["codex", "claude", "antigravity", "gemini"],
            AGENT_MCP_TARGET_IDS: ["codex", "claude", "claude_desktop", "antigravity", "gemini", "gemini_desktop"],
            codingAgentModelPresets: { codex: [], claude: [], antigravity: [], gemini: [] },
          },
        },
        {
          PATH: "",
          HOME: homeDir,
          USERPROFILE: homeDir,
          LOCALAPPDATA: path.join(homeDir, "AppData", "Local"),
          APPDATA: path.join(homeDir, "AppData", "Roaming"),
          ProgramFiles: path.join(homeDir, "Program Files"),
          CODEX_HOME: path.join(homeDir, "custom-codex"),
          GEMINI_CLI_HOME: path.join(homeDir, "custom-gemini-home"),
          STORYAI_CODEX_CLI_PATH: path.join(homeDir, "missing-codex.exe"),
          STORYAI_CLAUDE_CLI_PATH: path.join(homeDir, "missing-claude.exe"),
          STORYAI_ANTIGRAVITY_CLI_PATH: path.join(homeDir, "missing-agy.exe"),
          STORYAI_GEMINI_CLI_PATH: path.join(homeDir, "missing-gemini.exe"),
        },
        "win32",
      );

      const beforeStatuses = await cli.getCodingAgentCliStatuses({ includeModels: false });
      const beforeTargets = await cli.getAgentMcpTargetAvailability(beforeStatuses);
      assert.equal(beforeTargets.antigravity, false);
      assert.equal(beforeTargets.codex, false);
      assert.equal(beforeTargets.claude, false);
      assert.equal(beforeTargets.claude_desktop, false);
      assert.equal(beforeTargets.gemini, false);
      assert.equal(beforeTargets.gemini_desktop, false);

      const antigravityExe = path.join(homeDir, "AppData", "Local", "Programs", "Antigravity", "Antigravity.exe");
      const codexExe = path.join(homeDir, "AppData", "Local", "Programs", "Codex", "Codex.exe");
      const claudeDesktopExe = path.join(homeDir, "AppData", "Local", "AnthropicClaude", "Claude.exe");
      const geminiSettings = path.join(homeDir, "custom-gemini-home", ".gemini", "settings.json");
      for (const file of [antigravityExe, codexExe, claudeDesktopExe, geminiSettings]) {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, "", "utf8");
      }

      const afterStatuses = await cli.getCodingAgentCliStatuses({ includeModels: false });
      const afterTargets = await cli.getAgentMcpTargetAvailability(afterStatuses);

      assert.equal(afterStatuses.find((item) => item.id === "antigravity")?.available, false);
      assert.equal(afterStatuses.find((item) => item.id === "antigravity")?.mcpTargetAvailable, true);
      assert.equal(afterStatuses.find((item) => item.id === "codex")?.available, false);
      assert.equal(afterStatuses.find((item) => item.id === "codex")?.mcpTargetAvailable, true);
      assert.equal(afterStatuses.find((item) => item.id === "gemini")?.available, false);
      assert.equal(afterStatuses.find((item) => item.id === "gemini")?.mcpTargetAvailable, true);
      assert.equal(afterStatuses.find((item) => item.id === "claude")?.available, false);
      assert.equal(afterStatuses.find((item) => item.id === "claude")?.mcpTargetAvailable, false);
      assert.equal(afterTargets.antigravity, true);
      assert.equal(afterTargets.codex, true);
      assert.equal(afterTargets.claude, false);
      assert.equal(afterTargets.claude_desktop, true);
      assert.equal(afterTargets.gemini, true);
      assert.equal(afterTargets.gemini_desktop, false);
    } finally {
      fs.rmSync(homeDir, { recursive: true, force: true });
    }
  }

  // 5b. macOS Gemini Desktop (Gemini.app) detection is independent from Gemini CLI
  {
    const homeDir = makeTempHome();
    try {
      const cli = loadTs(
        "app/lib/coding-agent-cli.ts",
        {
          "node:os": fakeOsWithHome(homeDir),
          "./antigravity-acp": { runAntigravityImages: async () => "" },
          "./coding-agent-models": {
            CODING_AGENT_IDS: ["codex", "claude", "antigravity", "gemini"],
            AGENT_MCP_TARGET_IDS: ["codex", "claude", "claude_desktop", "antigravity", "gemini", "gemini_desktop"],
            codingAgentModelPresets: { codex: [], claude: [], antigravity: [], gemini: [] },
          },
        },
        {
          PATH: "",
          HOME: homeDir,
          GEMINI_CLI_HOME: path.join(homeDir, "custom-gemini-home"),
          STORYAI_CODEX_CLI_PATH: path.join(homeDir, "missing-codex"),
          STORYAI_CLAUDE_CLI_PATH: path.join(homeDir, "missing-claude"),
          STORYAI_ANTIGRAVITY_CLI_PATH: path.join(homeDir, "missing-agy"),
          STORYAI_GEMINI_CLI_PATH: path.join(homeDir, "missing-gemini"),
        },
        "darwin",
      );

      const storePath = path.join(homeDir, "Library", "Application Support", "com.google.GeminiMacOS", "Data", "custom-local-mcp-servers.store");
      fs.mkdirSync(path.dirname(storePath), { recursive: true });
      fs.writeFileSync(storePath, "", "utf8");

      const statuses = await cli.getCodingAgentCliStatuses({ includeModels: false });
      const targets = await cli.getAgentMcpTargetAvailability(statuses);
      assert.equal(targets.gemini_desktop, true);
      assert.equal(targets.gemini, false);
    } finally {
      fs.rmSync(homeDir, { recursive: true, force: true });
    }
  }

  // 6. Claude Desktop config path & install on macOS and Windows preserve existing mcpServers
  for (const scenario of [
    {
      platform: "darwin",
      env: {},
      expectedPath: (homeDir) => path.join(homeDir, "Library", "Application Support", "Claude", "claude_desktop_config.json"),
    },
    {
      platform: "win32",
      env: (homeDir) => ({ APPDATA: path.join(homeDir, "AppData", "Roaming") }),
      expectedPath: (homeDir) => path.join(homeDir, "AppData", "Roaming", "Claude", "claude_desktop_config.json"),
    },
  ]) {
    const homeDir = makeTempHome();
    try {
      const configPath = scenario.expectedPath(homeDir);
      fs.mkdirSync(path.dirname(configPath), { recursive: true });
      fs.writeFileSync(configPath, JSON.stringify({ mcpServers: { existing: { command: "node", args: ["other.js"] } } }, null, 2), "utf8");

      const envOverrides = typeof scenario.env === "function" ? scenario.env(homeDir) : scenario.env;
      const manager = loadTs(
        "app/lib/agent-config-manager.ts",
        {
          "node:os": fakeOsWithHome(homeDir),
          "node:child_process": fakeChildProcessNoop(),
        },
        envOverrides,
        scenario.platform,
      );

      const installed = await manager.installCodingAgentConfig({
        agent: "claude_desktop",
        nodePath: process.execPath,
        scriptPath: "/app/scripts/storyai-mcp.mjs",
        baseUrl: "http://127.0.0.1:3012",
        token: "storyai_mcp_cd",
      });
      assert.equal(installed.configPath, configPath);

      const parsed = JSON.parse(fs.readFileSync(configPath, "utf8"));
      assert.deepEqual(parsed.mcpServers.existing, { command: "node", args: ["other.js"] });
      assert.deepEqual(parsed.mcpServers.storyai, {
        command: process.execPath,
        args: ["/app/scripts/storyai-mcp.mjs"],
        env: { STORYAI_URL: "http://127.0.0.1:3012", STORYAI_MCP_TOKEN: "storyai_mcp_cd" },
      });

      const statuses = await manager.getCodingAgentConfigStatuses("storyai_mcp_cd");
      assert.equal(statuses.claude_desktop.installed, true);
      assert.equal(statuses.claude_desktop.needsUpdate, undefined);
      assert.equal(statuses.claude_desktop.configPath, configPath);
    } finally {
      fs.rmSync(homeDir, { recursive: true, force: true });
    }
  }

  // 7. Gemini settings.json preserves existing settings and uses timeout in milliseconds (1800000)
  {
    const homeDir = makeTempHome();
    try {
      const configDir = path.join(homeDir, ".gemini");
      const configPath = path.join(configDir, "settings.json");
      fs.mkdirSync(configDir, { recursive: true });
      fs.writeFileSync(configPath, JSON.stringify({ theme: "dark", mcpServers: { docs: { command: "npx", args: ["docs-mcp"] } } }, null, 2), "utf8");

      const manager = loadTs(
        "app/lib/agent-config-manager.ts",
        {
          "node:os": fakeOsWithHome(homeDir),
          "node:child_process": fakeChildProcessNoop(),
        },
        { GEMINI_CLI_HOME: "" },
      );

      const installed = await manager.installCodingAgentConfig({
        agent: "gemini",
        nodePath: process.execPath,
        scriptPath: "/app/scripts/storyai-mcp.mjs",
        baseUrl: "http://127.0.0.1:3012",
        token: "storyai_mcp_gem",
      });
      assert.equal(installed.configPath, configPath);

      const parsed = JSON.parse(fs.readFileSync(configPath, "utf8"));
      assert.equal(parsed.theme, "dark");
      assert.deepEqual(parsed.mcpServers.docs, { command: "npx", args: ["docs-mcp"] });
      assert.deepEqual(parsed.mcpServers.storyai, {
        command: process.execPath,
        args: ["/app/scripts/storyai-mcp.mjs"],
        env: { STORYAI_URL: "http://127.0.0.1:3012", STORYAI_MCP_TOKEN: "storyai_mcp_gem" },
        timeout: 1_800_000,
      });

      const statuses = await manager.getCodingAgentConfigStatuses("storyai_mcp_gem");
      assert.equal(statuses.gemini.installed, true);
      assert.equal(statuses.gemini.needsUpdate, undefined);
      assert.equal(statuses.gemini.configPath, configPath);
    } finally {
      fs.rmSync(homeDir, { recursive: true, force: true });
    }
  }

  // 8. macOS Gemini Desktop (Gemini.app) SQLite store read/insert/update preserves schema, NSKeyedArchiver plist, and Z_PRIMARYKEY
  {
    const { execFileSync } = require("node:child_process");
    const homeDir = makeTempHome();
    try {
      const storePath = path.join(homeDir, "Library", "Application Support", "com.google.GeminiMacOS", "Data", "custom-local-mcp-servers.store");
      fs.mkdirSync(path.dirname(storePath), { recursive: true });
      execFileSync("python3", ["-c", `
import sqlite3, sys
conn = sqlite3.connect(sys.argv[1])
conn.execute("""
CREATE TABLE ZPERSISTENTCUSTOMLOCALMCPSERVER (
  Z_PK INTEGER PRIMARY KEY, Z_ENT INTEGER, Z_OPT INTEGER, ZISBUNDLED INTEGER,
  ZCOMMAND VARCHAR, ZID VARCHAR, ZNAME VARCHAR, ZSERVERDESCRIPTION VARCHAR,
  ZARGUMENTS BLOB, ZENVIRONMENTVARIABLES BLOB, ZSANDBOXCONFIGDATA BLOB, ZSUPPORTEDOPERATIONSDATA BLOB
)
""")
conn.execute("CREATE UNIQUE INDEX Z_PersistentCustomLocalMcpServer_UNIQUE_id ON ZPERSISTENTCUSTOMLOCALMCPSERVER (ZID COLLATE BINARY ASC)")
conn.execute("CREATE TABLE Z_PRIMARYKEY (Z_ENT INTEGER PRIMARY KEY, Z_NAME VARCHAR, Z_SUPER INTEGER, Z_MAX INTEGER)")
conn.execute("INSERT INTO Z_PRIMARYKEY (Z_ENT, Z_NAME, Z_SUPER, Z_MAX) VALUES (1, 'PersistentCustomLocalMcpServer', 0, 9)")
conn.execute("INSERT INTO ZPERSISTENTCUSTOMLOCALMCPSERVER (Z_PK, Z_ENT, Z_OPT, ZISBUNDLED, ZID, ZNAME, ZCOMMAND) VALUES (9, 1, 1, 1, 'autodesk', 'Autodesk Fusion', 'autodesk_mcp_server')")
conn.commit()
conn.close()
`, storePath]);

      const manager = loadTs(
        "app/lib/agent-config-manager.ts",
        {
          "node:os": fakeOsWithHome(homeDir),
        },
        { STORYAI_AUTO_INSTALL_GEMINI_CLI: "false" },
        "darwin",
      );

      const before = await manager.getCodingAgentConfigStatuses("storyai_mcp_gd1");
      assert.equal(before.gemini_desktop.installed, false);
      assert.equal(before.gemini_desktop.error, undefined);
      assert.equal(before.gemini_desktop.configPath, storePath);

      const installed = await manager.installCodingAgentConfig({
        agent: "gemini_desktop",
        nodePath: process.execPath,
        scriptPath: "/app/scripts/storyai-mcp.mjs",
        baseUrl: "http://127.0.0.1:3012",
        token: "storyai_mcp_gd1",
        mcpTools: [{ name: "storyai_list_projects", description: "List StoryAI projects", readOnlyHint: true, destructiveHint: false }],
      });
      assert.equal(installed.configPath, storePath);
      assert.ok(installed.backupPath && fs.existsSync(installed.backupPath));

      const afterFirst = await manager.getCodingAgentConfigStatuses("storyai_mcp_gd1");
      assert.equal(afterFirst.gemini_desktop.installed, true);
      assert.equal(afterFirst.gemini_desktop.needsUpdate, undefined);

      const needsUpdate = await manager.getCodingAgentConfigStatuses("storyai_mcp_gd2");
      assert.equal(needsUpdate.gemini_desktop.installed, true);
      assert.equal(needsUpdate.gemini_desktop.needsUpdate, true);

      const inspectFirst = JSON.parse(execFileSync("python3", ["-c", `
import json, plistlib, sqlite3, sys
conn = sqlite3.connect(sys.argv[1])
count = conn.execute("SELECT COUNT(*) FROM ZPERSISTENTCUSTOMLOCALMCPSERVER").fetchone()[0]
zmax = conn.execute("SELECT Z_MAX FROM Z_PRIMARYKEY WHERE Z_NAME = 'PersistentCustomLocalMcpServer'").fetchone()[0]
row = conn.execute("SELECT Z_PK, Z_ENT, Z_OPT, ZISBUNDLED, ZID, ZNAME, ZCOMMAND, ZARGUMENTS, ZENVIRONMENTVARIABLES, ZSANDBOXCONFIGDATA, ZSUPPORTEDOPERATIONSDATA FROM ZPERSISTENTCUSTOMLOCALMCPSERVER WHERE ZID = 'storyai'").fetchone()
args_obj = plistlib.loads(row[7])
print(json.dumps({
  "count": count,
  "zmax": zmax,
  "pk": row[0],
  "ent": row[1],
  "opt": row[2],
  "bundled": row[3],
  "id": row[4],
  "name": row[5],
  "command": row[6],
  "args": args_obj["$objects"][2],
  "env": json.loads(row[8].decode("utf-8")),
  "sandbox": row[9].decode("utf-8") if row[9] is not None else None,
  "ops": json.loads(row[10].decode("utf-8")),
}))
conn.close()
`, storePath], { encoding: "utf8" }));

      assert.equal(inspectFirst.count, 2);
      assert.equal(inspectFirst.pk, 10);
      assert.equal(inspectFirst.zmax, 10);
      assert.equal(inspectFirst.ent, 1);
      assert.equal(inspectFirst.opt, 1);
      assert.equal(inspectFirst.bundled, 0);
      assert.equal(inspectFirst.id, "storyai");
      assert.equal(inspectFirst.name, "StoryAI");
      assert.equal(inspectFirst.command, process.execPath);
      assert.equal(inspectFirst.args, "/app/scripts/storyai-mcp.mjs");
      assert.deepEqual(inspectFirst.env, { STORYAI_URL: "http://127.0.0.1:3012", STORYAI_MCP_TOKEN: "storyai_mcp_gd1" });
      assert.deepEqual(JSON.parse(inspectFirst.sandbox), { allowNetwork: true });
      assert.deepEqual(inspectFirst.ops, [{ name: "storyai_list_projects", description: "List StoryAI projects", readOnlyHint: true, destructiveHint: false }]);

      // Re-installing updates row in place without duplicating
      await manager.installCodingAgentConfig({
        agent: "gemini_desktop",
        nodePath: process.execPath,
        scriptPath: "/app/scripts/storyai-mcp.mjs",
        baseUrl: "http://127.0.0.1:3012",
        token: "storyai_mcp_gd2",
      });
      const afterSecond = await manager.getCodingAgentConfigStatuses("storyai_mcp_gd2");
      assert.equal(afterSecond.gemini_desktop.installed, true);
      assert.equal(afterSecond.gemini_desktop.needsUpdate, undefined);

      const inspectSecond = JSON.parse(execFileSync("python3", ["-c", `
import json, sqlite3, sys
conn = sqlite3.connect(sys.argv[1])
count = conn.execute("SELECT COUNT(*) FROM ZPERSISTENTCUSTOMLOCALMCPSERVER WHERE ZID = 'storyai'").fetchone()[0]
row = conn.execute("SELECT Z_OPT, ZENVIRONMENTVARIABLES FROM ZPERSISTENTCUSTOMLOCALMCPSERVER WHERE ZID = 'storyai'").fetchone()
print(json.dumps({"count": count, "opt": row[0], "env": json.loads(row[1].decode("utf-8"))}))
conn.close()
`, storePath], { encoding: "utf8" }));

      assert.equal(inspectSecond.count, 1);
      assert.equal(inspectSecond.opt, 2);
      assert.deepEqual(inspectSecond.env, { STORYAI_URL: "http://127.0.0.1:3012", STORYAI_MCP_TOKEN: "storyai_mcp_gd2" });
    } finally {
      fs.rmSync(homeDir, { recursive: true, force: true });
    }
  }

  // 9. coding-agent-preferences persists and restores sessionId and rejects invalid characters
  {
    const tempDataDir = makeTempHome();
    try {
      const prefs = loadTs("app/lib/coding-agent-preferences.ts", {
        "./data-directory": { DATA_DIR: tempDataDir },
        "./coding-agent-models": {
          isCodingAgentId: (value) => ["codex", "claude", "antigravity", "gemini"].includes(value),
        },
      });

      await prefs.saveCodingAgentPreference("owner-1", {
        agent: "antigravity",
        model: "gemini-2.5-pro",
        quality: "high",
        speed: "standard",
        sessionId: "717dd28d-136e-48aa-9824-2239776d7741",
      });
      const saved = await prefs.getCodingAgentPreference("owner-1");
      assert.equal(saved.agent, "antigravity");
      assert.equal(saved.sessionId, "717dd28d-136e-48aa-9824-2239776d7741");

      await assert.rejects(
        () => prefs.saveCodingAgentPreference("owner-1", {
          agent: "antigravity",
          model: "",
          quality: "auto",
          speed: "standard",
          sessionId: "bad session id; rm -rf",
        }),
        /CODING_AGENT_PREFERENCE_INVALID/,
      );

      await prefs.saveCodingAgentPreference("owner-1", {
        agent: "codex",
        model: "",
        quality: "auto",
        speed: "standard",
        sessionId: "",
      });
      const cleared = await prefs.getCodingAgentPreference("owner-1");
      assert.equal(cleared.agent, "codex");
      assert.equal(cleared.sessionId, undefined);
    } finally {
      fs.rmSync(tempDataDir, { recursive: true, force: true });
    }
  }

  // 10. listCodingAgentSessions("antigravity") parses `agy conversations list` output and sorts newest-first
  {
    const homeDir = makeTempHome();
    const fakeAgy = path.join(homeDir, "agy");
    fs.writeFileSync(fakeAgy, "", { mode: 0o755 });
    try {
      const sampleOutput = [
        "Saved conversations: 2 (total 10.0 MB)",
        "",
        "ID                                    SIZE    MODIFIED          STATUS  TITLE",
        "11111111-1111-1111-1111-111111111111  2.1 MB  2026-11-26 20:46  idle    Older Conversation",
        "22222222-2222-2222-2222-222222222222  5.8 MB  2026-12-05 15:21  idle    Newer Conversation",
      ].join("\n");

      const cli = loadTs(
        "app/lib/coding-agent-cli.ts",
        {
          "node:os": fakeOsWithHome(homeDir),
          "node:child_process": {
            execFile: (_file, _args, _opts, cb) => {
              const callback = typeof _opts === "function" ? _opts : cb;
              callback(null, { stdout: sampleOutput, stderr: "" });
            },
            spawn: () => { throw new Error("not used"); },
          },
          "./antigravity-acp": { runAntigravityImages: async () => "" },
        },
        {
          PATH: "",
          STORYAI_ANTIGRAVITY_CLI_PATH: fakeAgy,
        },
      );

      const sessions = await cli.listCodingAgentSessions("antigravity", 10);
      assert.equal(sessions.length, 2);
      assert.equal(sessions[0].id, "22222222-2222-2222-2222-222222222222");
      assert.equal(sessions[0].title, "Newer Conversation");
      assert.equal(sessions[0].updatedAt, "2026-12-05T15:21:00.000Z");
      assert.equal(sessions[1].id, "11111111-1111-1111-1111-111111111111");
      assert.equal(sessions[1].title, "Older Conversation");
    } finally {
      fs.rmSync(homeDir, { recursive: true, force: true });
    }
  }

  // 11. scripts/github-tarball.cjs detects Gemini Desktop app and resolves gemini executable
  {
    const homeDir = makeTempHome();
    const fakeGeminiBin = path.join(homeDir, ".gemini", "bin", process.platform === "win32" ? "gemini.cmd" : "gemini");
    const fakeStore = path.join(homeDir, "Library", "Application Support", "com.google.GeminiMacOS", "Data", "custom-local-mcp-servers.store");
    fs.mkdirSync(path.dirname(fakeGeminiBin), { recursive: true });
    fs.mkdirSync(path.dirname(fakeStore), { recursive: true });
    fs.writeFileSync(fakeGeminiBin, "", "utf8");
    fs.writeFileSync(fakeStore, "", "utf8");
    try {
      const tarballSource = fs.readFileSync(path.join(__dirname, "..", "scripts", "github-tarball.cjs"), "utf8");
      const exports = {};
      const moduleObj = { exports };
      vm.runInNewContext(tarballSource, {
        exports,
        module: moduleObj,
        console,
        process: {
          ...process,
          platform: "darwin",
          env: { ...process.env, PATH: "", STORYAI_GEMINI_CLI_PATH: "" },
        },
        Buffer,
        require: (id) => {
          if (id === "node:os") return fakeOsWithHome(homeDir);
          if (id === "node:child_process") {
            return {
              ...require("node:child_process"),
              spawnSync: (cmd, args) => {
                if (cmd === fakeGeminiBin && Array.isArray(args) && args[0] === "--version") {
                  return { status: 0, stdout: "0.0.0", stderr: "" };
                }
                return { status: 1, stdout: "", stderr: "" };
              },
            };
          }
          return require(id);
        },
      });

      assert.equal(moduleObj.exports.hasGeminiAppInstalled(), true);
      assert.equal(moduleObj.exports.resolveGeminiExecutable(), fakeGeminiBin);
    } finally {
      fs.rmSync(homeDir, { recursive: true, force: true });
    }
  }

  console.log("agent-config-and-antigravity-connect tests passed");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
