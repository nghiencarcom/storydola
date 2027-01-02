import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { NextResponse } from "next/server";
import { getCurrentUserId } from "../../../../lib/auth-server";
import { DOC_STUDIO_DEMO_FILES, DOC_STUDIO_REMOTE_DEMO_URLS, getDocStudioJob, getDocStudioOutputPath } from "../../../../lib/doc-studio-worker";

export const runtime = "nodejs";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const owner = await getCurrentUserId().catch(() => null);
  if (!owner) return NextResponse.json({ message: "Vui lòng đăng nhập lại." }, { status: 401 });

  const { id } = await context.params;
  let filePath = "";

  if (DOC_STUDIO_DEMO_FILES[id]) {
    filePath = path.join(process.cwd(), DOC_STUDIO_DEMO_FILES[id]);
  } else {
    const job = await getDocStudioJob(owner, id);
    if (!job || job.status !== "ready") {
      return NextResponse.json({ message: "Video chưa sẵn sàng." }, { status: 404 });
    }
    filePath = getDocStudioOutputPath(owner, id);
  }

  let stat: fs.Stats;
  try {
    stat = await fsp.stat(filePath);
  } catch {
    if (DOC_STUDIO_DEMO_FILES[id] && DOC_STUDIO_REMOTE_DEMO_URLS[id]) {
      return NextResponse.redirect(DOC_STUDIO_REMOTE_DEMO_URLS[id], 302);
    }
    return NextResponse.json({ message: "Không tìm thấy file video." }, { status: 404 });
  }

  const fileSize = stat.size;
  const range = request.headers.get("range");
  const isDownload = new URL(request.url).searchParams.get("download") === "1";
  const baseHeaders: Record<string, string> = {
    "Content-Type": "video/mp4",
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, no-cache",
    ...(isDownload ? { "Content-Disposition": `attachment; filename="${id}.mp4"` } : {}),
  };

  if (range) {
    const match = range.match(/bytes=(\d+)-(\d*)/);
    if (!match) return new NextResponse(null, { status: 416 });
    const start = Number(match[1]);
    const end = match[2] ? Math.min(Number(match[2]), fileSize - 1) : fileSize - 1;
    if (start >= fileSize || end < start) {
      return new NextResponse(null, { status: 416, headers: { "Content-Range": `bytes */${fileSize}` } });
    }
    const stream = fs.createReadStream(filePath, { start, end });
    return new NextResponse(Readable.toWeb(stream) as ReadableStream, {
      status: 206,
      headers: {
        ...baseHeaders,
        "Content-Range": `bytes ${start}-${end}/${fileSize}`,
        "Content-Length": String(end - start + 1),
      },
    });
  }

  const stream = fs.createReadStream(filePath);
  return new NextResponse(Readable.toWeb(stream) as ReadableStream, {
    status: 200,
    headers: {
      ...baseHeaders,
      "Content-Length": String(fileSize),
    },
  });
}
