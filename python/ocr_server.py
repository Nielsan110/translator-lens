"""
Translator Lens — standalone RapidOCR sidecar.

Long-lived Python worker communicating with Electron over stdin/stdout using
newline-delimited JSON:
  Request : {"id": N, "img": "<base64 png>"}
  Response: {"id": N, "lines": [{x, y, w, h, text, score}, ...]}
            or {"id": N, "error": "..."}
"""

import base64
import io
import json
import re
import sys

# Ensure UTF-8 pipes so CJK / accented text never fails on Windows.
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8", newline="\n")
sys.stderr = io.TextIOWrapper(sys.stderr.buffer, encoding="utf-8", newline="\n")


def emit(obj):
    sys.stdout.write(json.dumps(obj, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def log(*args):
    print(*args, file=sys.stderr, flush=True)


def clean_text(text: str) -> str:
    return " ".join(str(text).split())


def fix_ocr_text(text: str) -> str:
    # Common comic/UI lettering OCR confusions (italic I read as / or |, etc.)
    text = re.sub(r"(?<![A-Za-z0-9])[/|](?=['’][A-Za-z])", "I", text)
    text = re.sub(r"(?<=^)[/|](?=\s)", "I", text)
    text = re.sub(r"(?<=\s)[/|](?=\s)", "I", text)
    text = re.sub(r"\s+([,.;:!?])", r"\1", text)
    return text.strip()


def main():
    try:
        from PIL import Image
        from rapidocr import RapidOCR

        # Warm up RapidOCR once so the first user capture is fast.
        engine = RapidOCR()
    except Exception as exc:  # noqa: BLE001
        emit({"ready": False, "error": f"{type(exc).__name__}: {exc}"})
        return

    emit({"ready": True})

    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        req_id = None
        try:
            req = json.loads(line)
            req_id = req.get("id")
            raw = base64.b64decode(req["img"])
            image = Image.open(io.BytesIO(raw)).convert("RGB")
            result = engine(image)
            blocks = []
            if result is not None and result.boxes is not None and result.txts is not None:
                for box, text, score in zip(result.boxes, result.txts, result.scores):
                    text = clean_text(text)
                    if float(score) < 0.5 or not any(c.isalpha() for c in text):
                        continue
                    text = fix_ocr_text(text)
                    xs = [p[0] for p in box]
                    ys = [p[1] for p in box]
                    x, y = int(min(xs)), int(min(ys))
                    w, h = int(max(xs) - min(xs)), int(max(ys) - min(ys))
                    blocks.append(
                        {"x": x, "y": y, "w": w, "h": h,
                         "text": text, "score": round(float(score), 3)}
                    )
            emit({"id": req_id, "lines": blocks})
        except Exception as exc:  # noqa: BLE001
            log("ocr error:", repr(exc))
            emit({"id": req_id, "error": f"{type(exc).__name__}: {exc}"})


if __name__ == "__main__":
    main()
