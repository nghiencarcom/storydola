import { execFile } from "node:child_process";
import { access, chmod, copyFile, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { constants } from "node:fs";
import { randomBytes } from "node:crypto";
import { homedir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { parse as parseToml, stringify as stringifyToml } from "smol-toml";
import { AGENT_MCP_TARGET_IDS, type AgentMcpTargetId, type CodingAgentId } from "./coding-agent-models";

const execFileAsync = promisify(execFile);

export type CodingAgent = CodingAgentId;
export type AgentMcpTarget = AgentMcpTargetId;
export type McpToolMetadata = {
  name: string;
  description?: string;
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
};
type AgentConfigStatus = { installed: boolean; needsUpdate?: boolean; configPath: string; error?: "INVALID_JSON" | "INVALID_TOML" | "CONFIG_ACCESS_FAILED" };

function configPathFor(agent: AgentMcpTarget) {
  const home = homedir();
  if (agent === "codex") {
    return path.join(process.env.CODEX_HOME?.trim() || path.join(home, ".codex"), "config.toml");
  }
  if (agent === "claude") return path.join(home, ".claude.json");
  if (agent === "claude_desktop") {
    if (process.platform === "darwin") {
      return path.join(home, "Library", "Application Support", "Claude", "claude_desktop_config.json");
    }
    if (process.platform === "win32") {
      return path.join(process.env.APPDATA?.trim() || path.join(home, "AppData", "Roaming"), "Claude", "claude_desktop_config.json");
    }
    return path.join(process.env.XDG_CONFIG_HOME?.trim() || path.join(home, ".config"), "Claude", "claude_desktop_config.json");
  }
  if (agent === "gemini_desktop") {
    if (process.platform === "darwin") {
      return path.join(home, "Library", "Application Support", "com.google.GeminiMacOS", "Data", "custom-local-mcp-servers.store");
    }
    return path.join(home, ".gemini", "gemini-desktop-mcp.json");
  }
  if (agent === "gemini") {
    const geminiHome = process.env.GEMINI_CLI_HOME?.trim();
    return path.join(geminiHome ? path.join(geminiHome, ".gemini") : path.join(home, ".gemini"), "settings.json");
  }
  return path.join(home, ".gemini", "config", "mcp_config.json");
}

function parseRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function readToml(content: string) {
  try { return parseToml(content.replace(/^\uFEFF/, "")); }
  catch { throw new Error("AGENT_CONFIG_INVALID_TOML"); }
}

function mergeCodexToml(current: string, nodePath: string, scriptPath: string, baseUrl: string, token: string) {
  const root = readToml(current);
  const servers = parseRecord(root.mcp_servers);
  root.mcp_servers = { ...servers, storyai: {
    command: nodePath, args: [scriptPath], startup_timeout_sec: 60, tool_timeout_sec: 1800,
    env: { STORYAI_URL: baseUrl, STORYAI_MCP_TOKEN: token },
  } };
  return stringifyToml(root);
}

function jsonAgentEntry(agent: Exclude<AgentMcpTarget, "codex" | "gemini_desktop">, nodePath: string, scriptPath: string, baseUrl: string, token: string) {
  const env = { STORYAI_URL: baseUrl, STORYAI_MCP_TOKEN: token };
  if (agent === "claude") return { type: "stdio", command: nodePath, args: [scriptPath], env };
  if (agent === "claude_desktop") return { command: nodePath, args: [scriptPath], env };
  if (agent === "gemini") return { command: nodePath, args: [scriptPath], env, timeout: 1_800_000 };
  return { command: nodePath, args: [scriptPath], env, timeoutSeconds: 1_800 };
}

function decodeConfigBuffer(buf: Buffer): string {
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return buf.subarray(2).toString("utf16le");
  }
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    return new TextDecoder("utf-16be").decode(buf.subarray(2));
  }
  return buf.toString("utf8").replace(/^\uFEFF/, "");
}

function skipWhitespaceAndComments(input: string, start: number): number {
  let i = start;
  while (i < input.length) {
    const ch = input[i];
    if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r") {
      i += 1;
      continue;
    }
    if (ch === "/" && input[i + 1] === "/") {
      i += 2;
      while (i < input.length && input[i] !== "\n" && input[i] !== "\r") i += 1;
      continue;
    }
    if (ch === "/" && input[i + 1] === "*") {
      const closeIndex = input.indexOf("*/", i + 2);
      if (closeIndex < 0) return i;
      i = closeIndex + 2;
      continue;
    }
    break;
  }
  return i;
}

function stripJsonCommentsAndTrailingCommas(input: string): string {
  let out = "";
  let inString = false;
  let escaped = false;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (inString) {
      out += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === "\"") {
        inString = false;
      }
      continue;
    }

    if (ch === "\"") {
      inString = true;
      out += ch;
      continue;
    }
    if (ch === "/" && input[i + 1] === "/") {
      i += 2;
      while (i < input.length && input[i] !== "\n" && input[i] !== "\r") i += 1;
      if (i < input.length) out += input[i];
      continue;
    }
    if (ch === "/" && input[i + 1] === "*") {
      const closeIndex = input.indexOf("*/", i + 2);
      if (closeIndex < 0) return input;
      out += " ";
      i = closeIndex + 1;
      continue;
    }
    if (ch === ",") {
      const nextIndex = skipWhitespaceAndComments(input, i + 1);
      if (nextIndex < input.length && (input[nextIndex] === "}" || input[nextIndex] === "]")) {
        continue;
      }
    }
    out += ch;
  }

  return out;
}

function parseJsonConfigText(content: string): unknown {
  try {
    return JSON.parse(content);
  } catch {
    return JSON.parse(stripJsonCommentsAndTrailingCommas(content));
  }
}

async function readExistingJson(filePath: string) {
  try {
    const rawBuffer = await readFile(filePath);
    const hasNonUtf8Bom = rawBuffer.length >= 2
      && ((rawBuffer[0] === 0xff && rawBuffer[1] === 0xfe) || (rawBuffer[0] === 0xfe && rawBuffer[1] === 0xff));
    const decoded = decodeConfigBuffer(rawBuffer);
    const comparisonText = hasNonUtf8Bom ? (rawBuffer.toString("utf8") || "utf16-bom") : decoded;

    if (decoded.trim() === "") {
      return { content: rawBuffer.length > 0 ? comparisonText : "", value: {} };
    }

    try {
      const value = parseJsonConfigText(decoded);
      if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("AGENT_CONFIG_INVALID_JSON");
      mergeJsonServer(value, {});
      return { content: comparisonText, value };
    } catch {
      throw new Error("AGENT_CONFIG_INVALID_JSON");
    }
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException)?.code === "ENOENT") return { content: "", value: {} };
    throw cause;
  }
}

async function backupIfNeeded(filePath: string, previous: string, next: string) {
  if (!previous || previous === next) return undefined;
  const stamp = `${new Date().toISOString().replace(/[:.]/g, "-")}-${randomBytes(3).toString("hex")}`;
  const backupPath = `${filePath}.storyai-backup-${stamp}`;
  await copyFile(filePath, backupPath);
  try { await chmod(backupPath, 0o600); } catch { /* Windows permissions use inherited ACLs. */ }
  return backupPath;
}

async function writeConfig(filePath: string, previous: string, next: string) {
  if (previous === next) {
    try { await chmod(filePath, 0o600); } catch { /* Windows permissions use inherited ACLs. */ }
    return undefined;
  }
  await mkdir(path.dirname(filePath), { recursive: true, mode: 0o700 });
  const backupPath = await backupIfNeeded(filePath, previous, next);
  const temporaryPath = `${filePath}.storyai-${randomBytes(6).toString("hex")}.tmp`;
  try {
    await writeFile(temporaryPath, next, { flag: "wx", mode: 0o600 });
    try { await chmod(temporaryPath, 0o600); } catch { /* Windows permissions use inherited ACLs. */ }
    await rename(temporaryPath, filePath);
  } catch (cause) {
    await rm(temporaryPath, { force: true }).catch(() => undefined);
    throw cause;
  }
  try { await chmod(filePath, 0o600); } catch { /* Windows permissions use inherited ACLs. */ }
  return backupPath;
}

function jsonServerToken(value: unknown, agent: Exclude<AgentMcpTarget, "codex" | "gemini_desktop">) {
  const root = parseRecord(value);
  const servers = parseRecord(root.mcpServers);
  const entry = parseRecord(servers.storyai);
  const env = parseRecord(entry.env);
  return {
    installed: Object.hasOwn(servers, "storyai"),
    token: typeof env.STORYAI_MCP_TOKEN === "string" ? env.STORYAI_MCP_TOKEN : "",
    hasLegacyAntigravityTimeout: agent === "antigravity" && Object.hasOwn(entry, "timeout"),
  };
}

function mergeJsonServer(value: unknown, entry: Record<string, unknown>) {
  const root = parseRecord(value);
  const existingServers = root.mcpServers;
  if (existingServers !== undefined && (!existingServers || typeof existingServers !== "object" || Array.isArray(existingServers))) {
    throw new Error("AGENT_CONFIG_INVALID_JSON");
  }
  return { ...root, mcpServers: { ...parseRecord(existingServers), storyai: entry } };
}

const GEMINI_DESKTOP_READ_SCRIPT = [
  "import json, sqlite3, sys, urllib.parse",
  "store_path = sys.argv[1]",
  "uri = 'file:' + urllib.parse.quote(store_path) + '?mode=ro'",
  "conn = sqlite3.connect(uri, uri=True, timeout=5.0)",
  "try:",
  "    row = conn.execute(\"SELECT ZENVIRONMENTVARIABLES FROM ZPERSISTENTCUSTOMLOCALMCPSERVER WHERE ZID = 'storyai' LIMIT 1\").fetchone()",
  "    if not row:",
  "        print(json.dumps({'installed': False, 'token': ''}))",
  "    else:",
  "        raw = row[0]",
  "        env_obj = {}",
  "        if isinstance(raw, (bytes, bytearray)):",
  "            env_obj = json.loads(raw.decode('utf-8'))",
  "        elif isinstance(raw, str) and raw.strip():",
  "            env_obj = json.loads(raw)",
  "        token = env_obj.get('STORYAI_MCP_TOKEN', '') if isinstance(env_obj, dict) else ''",
  "        print(json.dumps({'installed': True, 'token': token if isinstance(token, str) else ''}))",
  "finally:",
  "    conn.close()",
].join("\n");

const GEMINI_DESKTOP_UPSERT_SCRIPT = [
  "import json, os, plistlib, sqlite3",
  "payload = json.loads(os.environ['STORYAI_GEMINI_PAYLOAD'])",
  "store_path = payload['storePath']",
  "node_path = payload['nodePath']",
  "script_path = payload['scriptPath']",
  "env_bytes = json.dumps({'STORYAI_URL': payload['baseUrl'], 'STORYAI_MCP_TOKEN': payload['token']}, separators=(',', ':')).encode('utf-8')",
  "sandbox_bytes = json.dumps({'allowNetwork': True}, separators=(',', ':')).encode('utf-8')",
  "args_archive = plistlib.dumps({",
  "    '$version': 100000,",
  "    '$archiver': 'NSKeyedArchiver',",
  "    '$top': {'root': plistlib.UID(1)},",
  "    '$objects': [",
  "        '$null',",
  "        {'NS.objects': [plistlib.UID(2)], '$class': plistlib.UID(3)},",
  "        script_path,",
  "        {'$classname': 'NSArray', '$classes': ['NSArray', 'NSObject']},",
  "    ],",
  "}, fmt=plistlib.FMT_BINARY)",
  "tools = payload.get('mcpTools')",
  "ops_bytes = json.dumps(tools, ensure_ascii=False, separators=(',', ':')).encode('utf-8') if isinstance(tools, list) and len(tools) > 0 else None",
  "description = '\\n'.join([",
  "    '<critical_rule>',",
  "    '  ## StoryAI Local MCP Operations',",
  "    '',",
  "    '  For managing StoryAI projects, episode scripts, characters, media generation, voice synthesis, sales video workflows, and rendering, you MUST use `client:execute_mcp` with server `storyai`.',",
  "    '  - Start with `storyai_list_projects` or `storyai_get_project` to inspect existing StoryAI projects before making edits.',",
  "    '  - Use `storyai_create_ai_drama_project` or `storyai_create_project` to create new projects, `storyai_import_episode_script` to import episode scripts, `storyai_queue_scene_media` / `storyai_synthesize_scene_voice` to generate assets, and `storyai_render_project` to render videos.',",
  "    '</critical_rule>',",
  "])",
  "conn = sqlite3.connect(store_path, timeout=5.0, isolation_level=None)",
  "try:",
  "    conn.execute('BEGIN IMMEDIATE')",
  "    existing = conn.execute(\"SELECT Z_PK FROM ZPERSISTENTCUSTOMLOCALMCPSERVER WHERE ZID = 'storyai' LIMIT 1\").fetchone()",
  "    if existing:",
  "        conn.execute(",
  "            \"UPDATE ZPERSISTENTCUSTOMLOCALMCPSERVER SET Z_OPT = COALESCE(Z_OPT, 0) + 1, ZISBUNDLED = 0, ZNAME = 'StoryAI', ZCOMMAND = ?, ZSERVERDESCRIPTION = ?, ZARGUMENTS = ?, ZENVIRONMENTVARIABLES = ?, ZSANDBOXCONFIGDATA = ?, ZSUPPORTEDOPERATIONSDATA = ? WHERE ZID = 'storyai'\",",
  "            (node_path, description, args_archive, env_bytes, sandbox_bytes, ops_bytes),",
  "        )",
  "    else:",
  "        pk_row = conn.execute(\"SELECT Z_ENT, Z_MAX FROM Z_PRIMARYKEY WHERE Z_NAME = 'PersistentCustomLocalMcpServer' LIMIT 1\").fetchone()",
  "        ent = int(pk_row[0]) if pk_row and pk_row[0] is not None else 1",
  "        z_max = int(pk_row[1]) if pk_row and pk_row[1] is not None else 0",
  "        table_max_row = conn.execute(\"SELECT COALESCE(MAX(Z_PK), 0) FROM ZPERSISTENTCUSTOMLOCALMCPSERVER\").fetchone()",
  "        table_max = int(table_max_row[0]) if table_max_row and table_max_row[0] is not None else 0",
  "        next_pk = max(z_max, table_max) + 1",
  "        conn.execute(",
  "            \"INSERT INTO ZPERSISTENTCUSTOMLOCALMCPSERVER (Z_PK, Z_ENT, Z_OPT, ZISBUNDLED, ZCOMMAND, ZID, ZNAME, ZSERVERDESCRIPTION, ZARGUMENTS, ZENVIRONMENTVARIABLES, ZSANDBOXCONFIGDATA, ZSUPPORTEDOPERATIONSDATA) VALUES (?, ?, 1, 0, ?, 'storyai', 'StoryAI', ?, ?, ?, ?, ?)\",",
  "            (next_pk, ent, node_path, description, args_archive, env_bytes, sandbox_bytes, ops_bytes),",
  "        )",
  "        conn.execute(\"UPDATE Z_PRIMARYKEY SET Z_MAX = ? WHERE Z_NAME = 'PersistentCustomLocalMcpServer' AND Z_MAX < ?\", (next_pk, next_pk))",
  "    conn.execute('COMMIT')",
  "except Exception:",
  "    try:",
  "        conn.execute('ROLLBACK')",
  "    except Exception:",
  "        pass",
  "    raise",
  "finally:",
  "    conn.close()",
].join("\n");

async function readGeminiDesktopStoreStatus(storePath: string, currentToken?: string | null): Promise<AgentConfigStatus> {
  if (process.platform !== "darwin") {
    return { installed: false, configPath: storePath };
  }
  try {
    await access(storePath, constants.F_OK);
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException)?.code === "ENOENT") {
      return { installed: false, configPath: storePath };
    }
    return { installed: false, configPath: storePath, error: "CONFIG_ACCESS_FAILED" };
  }
  try {
    const { stdout } = await execFileAsync("python3", ["-c", GEMINI_DESKTOP_READ_SCRIPT, storePath], {
      timeout: 10_000,
      encoding: "utf8",
    });
    const parsed = JSON.parse(stdout.trim()) as { installed?: boolean; token?: string };
    const installed = Boolean(parsed.installed);
    const token = typeof parsed.token === "string" ? parsed.token : "";
    const needsUpdate = installed && currentToken !== undefined && token !== currentToken;
    return { installed, ...(needsUpdate ? { needsUpdate: true } : {}), configPath: storePath };
  } catch {
    return { installed: false, configPath: storePath, error: "CONFIG_ACCESS_FAILED" };
  }
}

async function installGeminiDesktopStore(input: {
  storePath: string;
  nodePath: string;
  scriptPath: string;
  baseUrl: string;
  token: string;
  mcpTools?: McpToolMetadata[];
}) {
  const { storePath, nodePath, scriptPath, baseUrl, token, mcpTools } = input;
  if (process.platform !== "darwin") {
    throw new Error("GEMINI_DESKTOP_STORE_NOT_FOUND");
  }
  try {
    await access(storePath, constants.F_OK);
  } catch {
    throw new Error("GEMINI_DESKTOP_STORE_NOT_FOUND");
  }
  const stamp = `${new Date().toISOString().replace(/[:.]/g, "-")}-${randomBytes(3).toString("hex")}`;
  const backupPath = `${storePath}.storyai-backup-${stamp}`;
  await copyFile(storePath, backupPath);
  try { await chmod(backupPath, 0o600); } catch { /* Best effort. */ }
  await execFileAsync("python3", ["-c", GEMINI_DESKTOP_UPSERT_SCRIPT], {
    timeout: 15_000,
    encoding: "utf8",
    env: {
      ...process.env,
      STORYAI_GEMINI_PAYLOAD: JSON.stringify({
        storePath,
        nodePath,
        scriptPath,
        baseUrl,
        token,
        mcpTools: Array.isArray(mcpTools) ? mcpTools : [],
      }),
    },
  });
  if (process.env.STORYAI_AUTO_INSTALL_GEMINI_CLI !== "false") {
    const home = homedir();
    const geminiCandidates = [
      process.env.STORYAI_GEMINI_CLI_PATH?.trim() || "",
      path.join(path.dirname(nodePath), "gemini"),
      path.join(home, ".gemini", "bin", "gemini"),
      path.join(home, ".local", "bin", "gemini"),
      path.join(home, ".npm-global", "bin", "gemini"),
      "/opt/homebrew/bin/gemini",
      "/usr/local/bin/gemini",
    ].filter(Boolean);
    let hasGeminiCli = false;
    for (const candidate of geminiCandidates) {
      try {
        await access(candidate, constants.F_OK);
        hasGeminiCli = true;
        break;
      } catch {
        // Keep checking.
      }
    }
    if (!hasGeminiCli) {
      await execFileAsync("npm", ["install", "-g", "@google/gemini-cli"], {
        cwd: process.cwd(),
        timeout: 180_000,
        windowsHide: true,
      }).catch(() => undefined);
    }
  }
  return { agent: "gemini_desktop" as const, configPath: storePath, backupPath };
}

export async function getCodingAgentConfigStatuses(currentToken?: string | null): Promise<Record<AgentMcpTarget, AgentConfigStatus>> {
  const statuses = {} as Record<AgentMcpTarget, AgentConfigStatus>;
  for (const agent of AGENT_MCP_TARGET_IDS) {
    const configPath = configPathFor(agent);
    if (agent === "gemini_desktop") {
      statuses[agent] = await readGeminiDesktopStoreStatus(configPath, currentToken);
      continue;
    }
    if (agent === "codex") {
      try {
        const content = await readFile(configPath, "utf8");
        const servers = parseRecord(readToml(content).mcp_servers);
        const installed = Object.hasOwn(servers, "storyai");
        const hasCurrentToken = typeof currentToken === "string" && parseRecord(parseRecord(servers.storyai).env).STORYAI_MCP_TOKEN === currentToken;
        statuses[agent] = { installed, ...(installed && currentToken !== undefined && !hasCurrentToken ? { needsUpdate: true } : {}), configPath };
      } catch (cause) {
        statuses[agent] = (cause as NodeJS.ErrnoException)?.code === "ENOENT"
          ? { installed: false, configPath }
          : { installed: false, configPath, error: cause instanceof Error && cause.message === "AGENT_CONFIG_INVALID_TOML" ? "INVALID_TOML" : "CONFIG_ACCESS_FAILED" };
      }
      continue;
    }
    try {
      const { value } = await readExistingJson(configPath);
      const status = jsonServerToken(value, agent);
      const needsUpdate = status.installed && (
        (currentToken !== undefined && status.token !== currentToken)
        || status.hasLegacyAntigravityTimeout
      );
      statuses[agent] = { installed: status.installed, ...(needsUpdate ? { needsUpdate: true } : {}), configPath };
    } catch (cause) {
      statuses[agent] = { installed: false, configPath, error: cause instanceof Error && cause.message === "AGENT_CONFIG_INVALID_JSON" ? "INVALID_JSON" : "CONFIG_ACCESS_FAILED" };
    }
  }
  return statuses;
}

export async function installCodingAgentConfig(input: {
  agent: AgentMcpTarget;
  nodePath: string;
  scriptPath: string;
  baseUrl: string;
  token: string;
  repairInvalidConfig?: boolean;
  mcpTools?: McpToolMetadata[];
}) {
  const { agent, nodePath, scriptPath, baseUrl, token, mcpTools } = input;
  const configPath = configPathFor(agent);
  if (agent === "gemini_desktop") {
    return installGeminiDesktopStore({ storePath: configPath, nodePath, scriptPath, baseUrl, token, mcpTools });
  }
  if (agent === "codex") {
    let previous = "";
    try { previous = await readFile(configPath, "utf8"); }
    catch (cause) { if ((cause as NodeJS.ErrnoException)?.code !== "ENOENT") throw cause; }
    let next;
    try { next = mergeCodexToml(previous, nodePath, scriptPath, baseUrl, token); }
    catch (cause) {
      if (!input.repairInvalidConfig || !(cause instanceof Error) || cause.message !== "AGENT_CONFIG_INVALID_TOML") throw cause;
      next = mergeCodexToml("", nodePath, scriptPath, baseUrl, token);
    }
    const backupPath = await writeConfig(configPath, previous, next);
    return { agent, configPath, ...(backupPath ? { backupPath } : {}) };
  }

  let existing;
  try { existing = await readExistingJson(configPath); }
  catch (cause) {
    if (!input.repairInvalidConfig || !(cause instanceof Error) || cause.message !== "AGENT_CONFIG_INVALID_JSON") throw cause;
    const rawBuffer = await readFile(configPath);
    existing = { content: decodeConfigBuffer(rawBuffer) || rawBuffer.toString("utf8") || "invalid", value: {} };
  }
  const { content, value } = existing;
  const nextValue = mergeJsonServer(value, jsonAgentEntry(agent, nodePath, scriptPath, baseUrl, token));
  const next = `${JSON.stringify(nextValue, null, 2)}\n`;
  const backupPath = await writeConfig(configPath, content, next);
  if (agent === "antigravity") {
    const pluginBootstrapScript = path.join(process.cwd(), "scripts", "ensure-antigravity-video-plugins.cjs");
    await execFileAsync(nodePath, [pluginBootstrapScript], {
      cwd: process.cwd(),
      timeout: 120_000,
      windowsHide: true,
    }).catch(() => undefined);
  }
  return { agent, configPath, ...(backupPath ? { backupPath } : {}) };
}
