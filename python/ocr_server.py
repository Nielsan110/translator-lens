"""
Translator Lens — OCR sidecar.

A long-lived process that the Electron app talks to over stdin/stdout using
newline-delimited JSON. Each request is {"id": N, "img": "<base64 png>"};
each reply is {"id": N, "blocks": [{x,y,w,h,text,r,g,b}, ...]} in the pixel
coordinates of the supplied image, or {"id": N, "error": "..."}.

The heavy lifting (RapidOCR + speech-bubble grouping) is reused verbatim from
the reference app `hover-translator/app.py`, so quality matches that app.

Usage:  python ocr_server.py <path-to-hover-translator-dir>
"""

import sys
import io
import os
import json
import base64

# Make stdout/stderr UTF-8 so Japanese/CJK text never crashes the pipe.
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8", newline="\n")
sys.stderr = io.TextIOWrapper(sys.stderr.buffer, encoding="utf-8", newline="\n")


def emit(obj):
    sys.stdout.write(json.dumps(obj, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def log(*args):
    print(*args, file=sys.stderr, flush=True)


def main():
    ref_dir = sys.argv[1] if len(sys.argv) > 1 else os.environ.get("TL_REF_DIR", "")
    if ref_dir and ref_dir not in sys.path:
        sys.path.insert(0, ref_dir)

    try:
        import app as ref  # hover-translator/app.py
        from PIL import Image

        # Tesseract is optional here (RapidOCR does the real work) — never let a
        # missing Tesseract binary stop the sidecar from starting.
        try:
            import pytesseract
            tess = ref.find_tesseract()
            if tess:
                pytesseract.pytesseract.tesseract_cmd = tess
        except Exception:  # noqa: BLE001
            pass

        # Warm up RapidOCR so the first real request is fast.
        ref.scene_ocr()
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
            # Use RapidOCR (scene-text) directly for accurate per-line reads —
            # grouping into speech bubbles is done on the Electron side. The
            # reference's own grouping/filters are tuned for its exact capture
            # sizes and drop valid short words, so we keep only the engine here.
            result = ref.scene_ocr()(image)
            blocks = []
            if result is not None and result.boxes is not None and result.txts is not None:
                for box, text, score in zip(result.boxes, result.txts, result.scores):
                    text = ref.clean_text(text)
                    if float(score) < 0.5 or not any(c.isalpha() for c in text):
                        continue
                    # italic-I read as slash, common word fixes, honorifics.
                    text = ref.fix_ocr_text(text)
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
