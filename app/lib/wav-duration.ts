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
