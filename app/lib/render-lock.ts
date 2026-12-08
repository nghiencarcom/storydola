type RenderLockGlobal = typeof globalThis & {
  __storyAIActiveRenderProjects?: Set<string>;
  __storyAIActiveEpisodeRenders?: Map<string, Set<string>>;
};

function activeProjects() {
  const globalWithLock = globalThis as RenderLockGlobal;
  globalWithLock.__storyAIActiveRenderProjects ||= new Set<string>();
  return globalWithLock.__storyAIActiveRenderProjects;
}

function activeEpisodeRenders() {
  const globalWithLock = globalThis as RenderLockGlobal;
  globalWithLock.__storyAIActiveEpisodeRenders ||= new Map<string, Set<string>>();
  return globalWithLock.__storyAIActiveEpisodeRenders;
}

export function episodeRenderLockKey(chunkId: string, language = "") {
  const cleanLanguage = language.trim().toLowerCase();
  return cleanLanguage ? `${chunkId}:${cleanLanguage}` : chunkId;
}

export function claimProjectRender(slug: string) {
  const active = activeProjects();
  const episodeLocks = activeEpisodeRenders().get(slug);
  if (active.has(slug) || (episodeLocks && episodeLocks.size > 0)) return false;
  active.add(slug);
  return true;
}

export function isProjectRenderActive(slug: string) {
  if (activeProjects().has(slug)) return true;
  const episodeLocks = activeEpisodeRenders().get(slug);
  return Boolean(episodeLocks && episodeLocks.size > 0);
}

export function releaseProjectRender(slug: string) {
  activeProjects().delete(slug);
}

export function claimEpisodeRender(slug: string, chunkId: string, language = "") {
  if (activeProjects().has(slug)) return false;
  const map = activeEpisodeRenders();
  const episodeLocks = map.get(slug) || new Set<string>();
  const key = episodeRenderLockKey(chunkId, language);
  if (episodeLocks.has(key)) return false;
  episodeLocks.add(key);
  map.set(slug, episodeLocks);
  return true;
}

export function isEpisodeRenderActive(slug: string, chunkId: string, language = "") {
  if (activeProjects().has(slug)) return true;
  const key = episodeRenderLockKey(chunkId, language);
  return Boolean(activeEpisodeRenders().get(slug)?.has(key));
}

export function releaseEpisodeRender(slug: string, chunkId: string, language = "") {
  const map = activeEpisodeRenders();
  const episodeLocks = map.get(slug);
  if (!episodeLocks) return;
  episodeLocks.delete(episodeRenderLockKey(chunkId, language));
  if (episodeLocks.size === 0) map.delete(slug);
}
