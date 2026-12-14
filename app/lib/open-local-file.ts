export type OpenLocalFileResult = {
  ok: boolean;
  path?: string;
  directory?: string;
  error?: string;
};

export async function openLocalFile(
  url: string,
  options?: { dir?: boolean },
): Promise<OpenLocalFileResult> {
  try {
    const target = new URL(url, window.location.origin);
    target.searchParams.delete("download");
    target.searchParams.set("reveal", options?.dir ? "dir" : "1");
    const response = await fetch(`${target.pathname}${target.search}`, {
      method: "GET",
      cache: "no-store",
      headers: { "X-StoryAI-Local-Action": "reveal" },
    });
    const payload = await response.json().catch(() => ({})) as {
      ok?: boolean;
      path?: string;
      directory?: string;
      message?: string;
      error?: string;
    };
    if (!response.ok || !payload.ok) {
      return {
        ok: false,
        error: payload.message || payload.error || `Không mở được file trên máy (HTTP ${response.status}).`,
      };
    }
    return { ok: true, path: payload.path, directory: payload.directory };
  } catch (cause) {
    return {
      ok: false,
      error: cause instanceof Error ? cause.message : "Không mở được file trên máy.",
    };
  }
}
