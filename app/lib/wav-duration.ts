import { readFile } from "node:fs/promises";

export type WavSpeechBounds = {
  totalDurationMs: number;
  trimStartMs: number;
  trimEndMs: number;
  speechDurationMs: number;
  hasTrim: boolean;
};

export type WavSilenceTrimOptions = {
  thresholdDb?: number;
  leadPadMs?: number;
  tailPadMs?: number;
  windowMs?: number;
};

type ParsedWavInfo = {
  audioFormat: number;
  channels: number;
  sampleRate: number;
  byteRate: number;
  blockAlign: number;
  bitsPerSample: number;
  dataOffset: number;
  dataSize: number;
};

function parseWavChunks(bytes: Buffer): ParsedWavInfo | undefined {
  if (bytes.length < 44 || bytes.toString("ascii", 0, 4) !== "RIFF" || bytes.toString("ascii", 8, 12) !== "WAVE") {
    return undefined;
  }
  let audioFormat = bytes.readUInt16LE(20);
  let channels = bytes.readUInt16LE(22);
  let sampleRate = bytes.readUInt32LE(24);
  let byteRate = bytes.readUInt32LE(28);
  let blockAlign = bytes.readUInt16LE(32);
  let bitsPerSample = bytes.readUInt16LE(34);

  for (let offset = 12; offset + 8 <= bytes.length;) {
    const chunkId = bytes.toString("ascii", offset, offset + 4);
    const chunkSize = bytes.readUInt32LE(offset + 4);
    if (chunkId === "fmt " && offset + 24 <= bytes.length) {
      audioFormat = bytes.readUInt16LE(offset + 8);
      channels = bytes.readUInt16LE(offset + 10);
      sampleRate = bytes.readUInt32LE(offset + 12);
      byteRate = bytes.readUInt32LE(offset + 16);
      blockAlign = bytes.readUInt16LE(offset + 20);
      bitsPerSample = bytes.readUInt16LE(offset + 22);
    }
    if (chunkId === "data" && byteRate > 0) {
      const dataOffset = offset + 8;
      const dataSize = Math.min(chunkSize, Math.max(0, bytes.length - dataOffset));
      return { audioFormat, channels, sampleRate, byteRate, blockAlign, bitsPerSample, dataOffset, dataSize };
    }
    const next = offset + 8 + chunkSize + (chunkSize % 2);
    if (next <= offset || next > bytes.length) break;
    offset = next;
  }
  return undefined;
}

export function wavDurationMsFromBuffer(bytes: Buffer) {
  const parsed = parseWavChunks(bytes);
  if (!parsed || parsed.byteRate <= 0) return undefined;
  return Math.max(1, Math.round((parsed.dataSize / parsed.byteRate) * 1000));
}

export async function wavDurationMs(filePath: string) {
  try { return wavDurationMsFromBuffer(await readFile(filePath)); } catch { return undefined; }
}

export function measureWavSpeechBoundsFromBuffer(
  bytes: Buffer,
  options: WavSilenceTrimOptions = {},
): WavSpeechBounds | undefined {
  const parsed = parseWavChunks(bytes);
  if (!parsed || parsed.byteRate <= 0) return undefined;

  const totalDurationMs = Math.max(1, Math.round((parsed.dataSize / parsed.byteRate) * 1000));
  if (parsed.audioFormat !== 1 || parsed.bitsPerSample !== 16 || parsed.sampleRate <= 0 || parsed.channels <= 0) {
    return {
      totalDurationMs,
      trimStartMs: 0,
      trimEndMs: totalDurationMs,
      speechDurationMs: totalDurationMs,
      hasTrim: false,
    };
  }

  const blockAlign = parsed.blockAlign > 0 ? parsed.blockAlign : parsed.channels * 2;
  const totalFrames = Math.floor(parsed.dataSize / blockAlign);
  if (totalFrames <= 0) {
    return {
      totalDurationMs,
      trimStartMs: 0,
      trimEndMs: totalDurationMs,
      speechDurationMs: totalDurationMs,
      hasTrim: false,
    };
  }

  const thresholdDb = options.thresholdDb ?? -38;
  const leadPadMs = Math.max(0, options.leadPadMs ?? 25);
  const tailPadMs = Math.max(0, options.tailPadMs ?? 40);
  const windowMs = Math.max(2, options.windowMs ?? 10);
  const thresholdAmp = Math.pow(10, thresholdDb / 20) * 32768;
  const windowFrames = Math.max(1, Math.round((parsed.sampleRate * windowMs) / 1000));

  let firstActiveWindow = -1;
  let lastActiveWindow = -1;
  let windowIndex = 0;

  for (let startFrame = 0; startFrame < totalFrames; startFrame += windowFrames, windowIndex += 1) {
    const endFrame = Math.min(totalFrames, startFrame + windowFrames);
    let peak = 0;
    let sumSq = 0;
    let sampleCount = 0;
    for (let frame = startFrame; frame < endFrame; frame += 1) {
      const frameByte = parsed.dataOffset + frame * blockAlign;
      for (let ch = 0; ch < parsed.channels; ch += 1) {
        const sampleOffset = frameByte + ch * 2;
        if (sampleOffset + 2 > parsed.dataOffset + parsed.dataSize) break;
        const sample = bytes.readInt16LE(sampleOffset);
        const abs = Math.abs(sample);
        if (abs > peak) peak = abs;
        sumSq += sample * sample;
        sampleCount += 1;
      }
    }
    const rms = sampleCount > 0 ? Math.sqrt(sumSq / sampleCount) : 0;
    if (peak >= thresholdAmp || rms >= thresholdAmp * 0.5) {
      if (firstActiveWindow < 0) firstActiveWindow = windowIndex;
      lastActiveWindow = windowIndex;
    }
  }

  if (firstActiveWindow < 0 || lastActiveWindow < 0) {
    return {
      totalDurationMs,
      trimStartMs: 0,
      trimEndMs: totalDurationMs,
      speechDurationMs: totalDurationMs,
      hasTrim: false,
    };
  }

  const firstActiveMs = (firstActiveWindow * windowFrames * 1000) / parsed.sampleRate;
  const lastActiveEndFrame = Math.min(totalFrames, (lastActiveWindow + 1) * windowFrames);
  const lastActiveEndMs = (lastActiveEndFrame * 1000) / parsed.sampleRate;

  const trimStartMs = Math.max(0, Math.round(firstActiveMs - leadPadMs));
  const trimEndMs = Math.min(totalDurationMs, Math.round(lastActiveEndMs + tailPadMs));
  const hasTrim = (trimStartMs >= 30 || (totalDurationMs - trimEndMs) >= 50) && trimEndMs > trimStartMs + 50;

  if (!hasTrim) {
    return {
      totalDurationMs,
      trimStartMs: 0,
      trimEndMs: totalDurationMs,
      speechDurationMs: totalDurationMs,
      hasTrim: false,
    };
  }

  return {
    totalDurationMs,
    trimStartMs,
    trimEndMs,
    speechDurationMs: Math.max(1, trimEndMs - trimStartMs),
    hasTrim: true,
  };
}

export function trimWavSilenceFromBuffer(
  bytes: Buffer,
  options: WavSilenceTrimOptions = {},
): { buffer: Buffer; bounds?: WavSpeechBounds; changed: boolean } {
  const bounds = measureWavSpeechBoundsFromBuffer(bytes, options);
  if (!bounds || !bounds.hasTrim) {
    return { buffer: bytes, bounds, changed: false };
  }
  const parsed = parseWavChunks(bytes);
  if (!parsed || parsed.audioFormat !== 1 || parsed.bitsPerSample !== 16 || parsed.sampleRate <= 0 || parsed.channels <= 0) {
    return { buffer: bytes, bounds, changed: false };
  }

  const blockAlign = parsed.blockAlign > 0 ? parsed.blockAlign : parsed.channels * 2;
  const totalFrames = Math.floor(parsed.dataSize / blockAlign);
  const startFrame = Math.max(0, Math.min(totalFrames - 1, Math.floor((bounds.trimStartMs * parsed.sampleRate) / 1000)));
  const endFrame = Math.max(startFrame + 1, Math.min(totalFrames, Math.ceil((bounds.trimEndMs * parsed.sampleRate) / 1000)));

  const startByte = parsed.dataOffset + startFrame * blockAlign;
  const endByte = parsed.dataOffset + endFrame * blockAlign;
  const pcmSlice = bytes.subarray(startByte, endByte);
  if (!pcmSlice.length) {
    return { buffer: bytes, bounds: { ...bounds, hasTrim: false, trimStartMs: 0, trimEndMs: bounds.totalDurationMs, speechDurationMs: bounds.totalDurationMs }, changed: false };
  }

  const header = Buffer.alloc(44);
  header.write("RIFF", 0, 4, "ascii");
  header.writeUInt32LE(36 + pcmSlice.length, 4);
  header.write("WAVE", 8, 4, "ascii");
  header.write("fmt ", 12, 4, "ascii");
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(parsed.channels, 22);
  header.writeUInt32LE(parsed.sampleRate, 24);
  header.writeUInt32LE(parsed.sampleRate * blockAlign, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36, 4, "ascii");
  header.writeUInt32LE(pcmSlice.length, 40);

  return {
    buffer: Buffer.concat([header, pcmSlice]),
    bounds,
    changed: true,
  };
}

export async function measureWavSpeechBoundsFile(
  filePath: string,
  options: WavSilenceTrimOptions = {},
): Promise<WavSpeechBounds | undefined> {
  try {
    return measureWavSpeechBoundsFromBuffer(await readFile(filePath), options);
  } catch {
    return undefined;
  }
}

function scanRangeWindowActivity(
  bytes: Buffer,
  parsed: ParsedWavInfo,
  totalFrames: number,
  rangeStartMs: number,
  rangeEndMs: number,
  thresholdAmp: number,
  windowFrames: number,
): { active: boolean[]; startFrame: number; endFrame: number } {
  const startFrame = Math.max(0, Math.floor((rangeStartMs * parsed.sampleRate) / 1000));
  const endFrame = Math.min(totalFrames, Math.ceil((rangeEndMs * parsed.sampleRate) / 1000));
  const active: boolean[] = [];
  for (let frameStart = startFrame; frameStart < endFrame; frameStart += windowFrames) {
    const frameEnd = Math.min(endFrame, frameStart + windowFrames);
    let peak = 0;
    let sumSq = 0;
    let sampleCount = 0;
    for (let frame = frameStart; frame < frameEnd; frame += 1) {
      const frameByte = parsed.dataOffset + frame * parsed.blockAlign;
      for (let ch = 0; ch < parsed.channels; ch += 1) {
        const sampleOffset = frameByte + ch * 2;
        if (sampleOffset + 2 > parsed.dataOffset + parsed.dataSize) break;
        const sample = bytes.readInt16LE(sampleOffset);
        const abs = Math.abs(sample);
        if (abs > peak) peak = abs;
        sumSq += sample * sample;
        sampleCount += 1;
      }
    }
    const rms = sampleCount > 0 ? Math.sqrt(sumSq / sampleCount) : 0;
    active.push(peak >= thresholdAmp || rms >= thresholdAmp * 0.5);
  }
  return { active, startFrame, endFrame };
}

function findSustainedBurstStart(active: boolean[], fromIdx: number, minWindows: number): number {
  let run = 0;
  for (let i = Math.max(0, fromIdx); i < active.length; i += 1) {
    if (active[i]) {
      run += 1;
      if (run >= minWindows) return i - minWindows + 1;
    } else {
      run = 0;
    }
  }
  return -1;
}

function findLastSustainedBurstEnd(active: boolean[], toIdxInclusive: number, minWindows: number): number {
  let run = 0;
  for (let i = Math.min(active.length - 1, toIdxInclusive); i >= 0; i -= 1) {
    if (active[i]) {
      run += 1;
      if (run >= minWindows) return i + minWindows - 1;
    } else {
      run = 0;
    }
  }
  return -1;
}

export function findFirstActiveSpeechMsInRange(
  bytes: Buffer,
  startMs: number,
  endMs: number,
  options: { thresholdDb?: number; leadPadMs?: number; maxShiftMs?: number; windowMs?: number } = {},
): number | undefined {
  const parsed = parseWavChunks(bytes);
  if (!parsed || parsed.audioFormat !== 1 || parsed.bitsPerSample !== 16 || parsed.sampleRate <= 0 || parsed.channels <= 0) {
    return undefined;
  }
  const safeStartMs = Math.max(0, Math.round(startMs));
  const safeEndMs = Math.round(endMs);
  if (safeEndMs - safeStartMs < 200) return undefined;

  const blockAlign = parsed.blockAlign > 0 ? parsed.blockAlign : parsed.channels * 2;
  const totalFrames = Math.floor(parsed.dataSize / blockAlign);
  if (totalFrames <= 0) return undefined;

  const thresholdDb = options.thresholdDb ?? -36;
  const leadPadMs = Math.max(0, options.leadPadMs ?? 25);
  const maxShiftMs = Math.max(50, options.maxShiftMs ?? 800);
  const windowMs = Math.max(2, options.windowMs ?? 10);
  const thresholdAmp = Math.pow(10, thresholdDb / 20) * 32768;
  const windowFrames = Math.max(1, Math.round((parsed.sampleRate * windowMs) / 1000));

  const scanEndMs = Math.min(safeEndMs - 150, safeStartMs + maxShiftMs);
  if (scanEndMs <= safeStartMs) return undefined;

  const { active, startFrame } = scanRangeWindowActivity(
    bytes,
    { ...parsed, blockAlign },
    totalFrames,
    safeStartMs,
    scanEndMs,
    thresholdAmp,
    windowFrames,
  );
  if (!active.length) return undefined;

  // Case 1: leading silence before speech starts
  if (!active[0]) {
    const burstIdx = findSustainedBurstStart(active, 0, 3);
    if (burstIdx < 0) return undefined;
    const activeMs = ((startFrame + burstIdx * windowFrames) * 1000) / parsed.sampleRate;
    if (activeMs - safeStartMs < 40) return undefined;
    return Math.max(safeStartMs, Math.min(safeEndMs - 150, Math.round(activeMs - leadPadMs)));
  }

  // Case 2: previous-word decay tail bleeds into startMs, followed by silence, then real speech onset
  let tailEndIdx = 0;
  while (tailEndIdx < active.length && active[tailEndIdx]) tailEndIdx += 1;
  if (tailEndIdx <= 8) {
    const burstIdx = findSustainedBurstStart(active, tailEndIdx, 4);
    if (burstIdx >= 0 && burstIdx - tailEndIdx >= 16) {
      const burstMs = ((startFrame + burstIdx * windowFrames) * 1000) / parsed.sampleRate;
      return Math.max(safeStartMs, Math.min(safeEndMs - 150, Math.round(burstMs - leadPadMs)));
    }
  }
  return undefined;
}

export function findLastActiveSpeechMsInRange(
  bytes: Buffer,
  startMs: number,
  endMs: number,
  options: { thresholdDb?: number; tailPadMs?: number; maxShiftMs?: number; windowMs?: number } = {},
): number | undefined {
  const parsed = parseWavChunks(bytes);
  if (!parsed || parsed.audioFormat !== 1 || parsed.bitsPerSample !== 16 || parsed.sampleRate <= 0 || parsed.channels <= 0) {
    return undefined;
  }
  const safeStartMs = Math.max(0, Math.round(startMs));
  const safeEndMs = Math.round(endMs);
  if (safeEndMs - safeStartMs < 200) return undefined;

  const blockAlign = parsed.blockAlign > 0 ? parsed.blockAlign : parsed.channels * 2;
  const totalFrames = Math.floor(parsed.dataSize / blockAlign);
  if (totalFrames <= 0) return undefined;

  const thresholdDb = options.thresholdDb ?? -36;
  const tailPadMs = Math.max(0, options.tailPadMs ?? 40);
  const maxShiftMs = Math.max(50, options.maxShiftMs ?? 600);
  const windowMs = Math.max(2, options.windowMs ?? 10);
  const thresholdAmp = Math.pow(10, thresholdDb / 20) * 32768;
  const windowFrames = Math.max(1, Math.round((parsed.sampleRate * windowMs) / 1000));

  const scanStartMs = Math.max(safeStartMs + 150, safeEndMs - maxShiftMs);
  if (scanStartMs >= safeEndMs) return undefined;

  const { active, startFrame, endFrame } = scanRangeWindowActivity(
    bytes,
    { ...parsed, blockAlign },
    totalFrames,
    scanStartMs,
    safeEndMs,
    thresholdAmp,
    windowFrames,
  );
  if (!active.length) return undefined;

  const lastIdx = active.length - 1;
  // Case 1: trailing silence at endMs
  if (!active[lastIdx]) {
    const burstEndIdx = findLastSustainedBurstEnd(active, lastIdx, 3);
    if (burstEndIdx < 0) return undefined;
    const burstEndFrame = Math.min(endFrame, startFrame + (burstEndIdx + 1) * windowFrames);
    const burstEndMs = (burstEndFrame * 1000) / parsed.sampleRate;
    if (safeEndMs - burstEndMs < 40) return undefined;
    return Math.max(safeStartMs + 150, Math.min(safeEndMs, Math.round(burstEndMs + tailPadMs)));
  }

  // Case 2: next-word onset bleeds into endMs, preceded by silence after real speech end
  let leadStartIdx = lastIdx;
  while (leadStartIdx >= 0 && active[leadStartIdx]) leadStartIdx -= 1;
  const bleedWindows = lastIdx - leadStartIdx;
  if (bleedWindows <= 6) {
    const prevBurstEndIdx = findLastSustainedBurstEnd(active, leadStartIdx, 4);
    if (prevBurstEndIdx >= 0 && leadStartIdx - prevBurstEndIdx >= 16) {
      const prevBurstEndFrame = Math.min(endFrame, startFrame + (prevBurstEndIdx + 1) * windowFrames);
      const prevBurstEndMs = (prevBurstEndFrame * 1000) / parsed.sampleRate;
      return Math.max(safeStartMs + 150, Math.min(safeEndMs, Math.round(prevBurstEndMs + tailPadMs)));
    }
  }
  return undefined;
}
