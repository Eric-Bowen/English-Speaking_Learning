"""OpenPronounce 发音评估 HTTP 服务。

包装 openpronounce 库，暴露与官方一致的 /pronunciation 接口，供 server.js 的
/api/pronounce 代理转发调用。

启动（模型下载走国内镜像）：
    set HF_ENDPOINT=https://hf-mirror.com
    uvicorn pronounce_server:app --host 0.0.0.0 --port 8000
"""
import os
import shutil
import tempfile

# 手机音素识别模型：优先用环境变量 OPENPRONOUNCE_PHONEME_MODEL；
# 否则回退到本机已手动下载好的模型目录（Xet 存储在校园网下无法自动下载）。
_DEFAULT_PHONE_MODEL = os.path.join(os.path.expanduser("~"), "openpronounce-models", "wav2vec2-lv-60-espeak-cv-ft")
os.environ.setdefault("OPENPRONOUNCE_PHONEME_MODEL", _DEFAULT_PHONE_MODEL)
# 强制离线加载模型（模型已本地化；否则 openpronounce 会尝试联网检查导致卡住）。
os.environ.setdefault("HF_HUB_OFFLINE", "1")
os.environ.setdefault("TRANSFORMERS_OFFLINE", "1")

from fastapi import FastAPI, File, Form, HTTPException, UploadFile  # noqa: E402

from openpronounce import assess, load_audio  # noqa: E402

app = FastAPI(title="OpenPronounce", version="1.0")


@app.get("/health")
def health():
    return {"ok": True}


@app.post("/pronunciation")
async def pronunciation(
    file: UploadFile = File(...),
    expected_text: str = Form(...),
    lang: str = Form("en"),
):
    suffix = os.path.splitext(file.filename or "")[1] or ".webm"
    tmp = None
    try:
        with tempfile.NamedTemporaryFile(prefix="op_", suffix=suffix, delete=False) as f:
            shutil.copyfileobj(file.file, f)
            tmp = f.name
        waveform = load_audio(tmp)
        # acoustic=False 跳过 TTS（gTTS 需要访问 Google，被墙）与 DTW 声学比较，
        # 评分权重会自动重新分配（与官方 evaluate.py 一致）。
        return assess(waveform, expected_text, lang=lang, acoustic=False, prosody=False)
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    finally:
        if tmp and os.path.exists(tmp):
            try:
                os.unlink(tmp)
            except OSError:
                pass
