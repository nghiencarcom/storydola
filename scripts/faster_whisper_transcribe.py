#!/usr/bin/env python3
import argparse
import json
import os
import sys
import wave
from pathlib import Path

import numpy as np


def load_audio_for_transcribe(audio_path: str):
    if audio_path.lower().endswith(".wav"):
        try:
            with wave.open(audio_path, "rb") as wf:
                channels = wf.getnchannels()
                sample_width = wf.getsampwidth()
                sample_rate = wf.getframerate()
                frames = wf.readframes(wf.getnframes())
            if sample_width == 2 and sample_rate > 0 and channels > 0:
                samples = np.frombuffer(frames, dtype=np.int16).astype(np.float32) / 32768.0
                if channels > 1:
                    samples = samples.reshape(-1, channels).mean(axis=1)
                if sample_rate != 16_000 and len(samples) > 1:
                    target_len = max(1, int(round(len(samples) * 16_000 / sample_rate)))
                    old_idx = np.linspace(0.0, len(samples) - 1, num=len(samples), dtype=np.float32)
                    new_idx = np.linspace(0.0, len(samples) - 1, num=target_len, dtype=np.float32)
                    samples = np.interp(new_idx, old_idx, samples).astype(np.float32)
                return samples
        except Exception:
            pass
    return audio_path


def format_srt_timestamp(seconds: float) -> str:
    ms = max(0, int(round(seconds * 1000)))
    hours = ms // 3_600_000
    minutes = (ms % 3_600_000) // 60_000
    secs = (ms % 60_000) // 1000
    millis = ms % 1000
    return f"{hours:02d}:{minutes:02d}:{secs:02d},{millis:03d}"


def resolve_device_and_compute(requested_device: str, requested_compute: str) -> tuple[str, str]:
    device = (requested_device or "auto").strip().lower()
    if device == "auto":
        try:
            import ctranslate2

            cuda_count = ctranslate2.get_cuda_device_count()
            device = "cuda" if cuda_count > 0 else "cpu"
        except Exception:
            device = "cpu"
    compute_type = (requested_compute or "").strip().lower()
    if not compute_type:
        compute_type = "float16" if device == "cuda" else "int8"
    return device, compute_type


def load_model(model_name_or_path: str, device: str, compute_type: str, download_root: str | None):
    from faster_whisper import WhisperModel

    cpu_threads = int(os.environ.get("STORYAI_FASTER_WHISPER_THREADS", "4") or "4")
    kwargs: dict[str, object] = {
        "device": device,
        "compute_type": compute_type,
        "cpu_threads": max(1, cpu_threads),
    }
    if download_root:
        kwargs["download_root"] = download_root
    return WhisperModel(model_name_or_path, **kwargs)


def run_transcribe(model, audio_input, language: str | None, word_timestamps: bool, vad_filter: bool):
    segments_iter, info = model.transcribe(
        audio_input,
        beam_size=5,
        best_of=5,
        temperature=0,
        condition_on_previous_text=False,
        vad_filter=vad_filter,
        word_timestamps=word_timestamps,
        language=language,
    )
    segments = []
    for seg in segments_iter:
        text = (seg.text or "").strip()
        if not text:
            continue
        words = []
        if getattr(seg, "words", None):
            for w in seg.words:
                w_text = (getattr(w, "word", "") or "").strip()
                if not w_text:
                    continue
                words.append(
                    {
                        "word": w_text,
                        "start": float(getattr(w, "start", seg.start) or seg.start),
                        "end": float(getattr(w, "end", seg.end) or seg.end),
                        "probability": float(getattr(w, "probability", 0.9) or 0.9),
                    }
                )
        segments.append(
            {
                "start": float(seg.start),
                "end": float(seg.end),
                "text": text,
                "words": words,
            }
        )
    return segments, getattr(info, "language", None) or language or "auto"


def main() -> int:
    parser = argparse.ArgumentParser(description="Transcribe audio with faster-whisper")
    parser.add_argument("audio_path", help="Input audio/video file path")
    parser.add_argument("--output-json", default="", help="Optional JSON output path")
    parser.add_argument("--output-srt", default="", help="Optional SRT output path")
    parser.add_argument("--language", default="auto", help="Language code or 'auto'")
    parser.add_argument(
        "--model",
        default=os.environ.get("STORYAI_FASTER_WHISPER_MODEL", "small").strip() or "small",
        help="Model name or local CTranslate2 directory",
    )
    parser.add_argument("--model-dir", default="", help="Optional model directory or download root")
    parser.add_argument("--device", default="auto", choices=["auto", "cuda", "cpu"], help="Execution device")
    parser.add_argument("--compute-type", default="", help="CTranslate2 compute type")
    parser.add_argument("--word-timestamps", action="store_true", help="Include word-level timestamps")
    args = parser.parse_args()

    audio_path = str(Path(args.audio_path).resolve())
    if not os.path.isfile(audio_path):
        print(f"Audio file not found: {audio_path}", file=sys.stderr)
        return 2

    lang_arg = (args.language or "").strip().replace("_", "-").split("-")[0].lower()
    language = None if not lang_arg or lang_arg == "auto" else lang_arg

    model_target = args.model
    download_root: str | None = None
    if args.model_dir:
        model_dir_path = Path(args.model_dir).expanduser()
        if (model_dir_path / "model.bin").is_file():
            model_target = str(model_dir_path)
        else:
            model_dir_path.mkdir(parents=True, exist_ok=True)
            download_root = str(model_dir_path)

    device, compute_type = resolve_device_and_compute(args.device, args.compute_type)
    try:
        model = load_model(model_target, device, compute_type, download_root)
    except Exception as exc:
        if device == "cuda":
            print(f"CUDA init failed ({exc}); retrying on CPU (int8)...", file=sys.stderr)
            device = "cpu"
            compute_type = "int8"
            model = load_model(model_target, device, compute_type, download_root)
        else:
            raise

    audio_input = load_audio_for_transcribe(audio_path)
    segments, detected_language = run_transcribe(
        model, audio_input, language, bool(args.word_timestamps), vad_filter=True
    )
    if not segments:
        segments, detected_language = run_transcribe(
            model, audio_input, language, bool(args.word_timestamps), vad_filter=False
        )

    if args.output_json:
        out_json = Path(args.output_json)
        out_json.parent.mkdir(parents=True, exist_ok=True)
        payload = {
            "language": detected_language,
            "backend": "faster-whisper",
            "device": device,
            "model": model_target,
            "segments": segments,
        }
        out_json.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")

    if args.output_srt:
        out_srt = Path(args.output_srt)
        out_srt.parent.mkdir(parents=True, exist_ok=True)
        srt_blocks = []
        for idx, seg in enumerate(segments, start=1):
            start_ts = format_srt_timestamp(seg["start"])
            end_ts = format_srt_timestamp(max(seg["start"] + 0.05, seg["end"]))
            srt_blocks.append(f"{idx}\n{start_ts} --> {end_ts}\n{seg['text']}")
        out_srt.write_text("\n\n".join(srt_blocks) + ("\n" if srt_blocks else ""), encoding="utf-8")

    if not args.output_json and not args.output_srt:
        print(json.dumps({"language": detected_language, "segments": segments}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
