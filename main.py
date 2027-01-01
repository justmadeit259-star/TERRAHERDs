from __future__ import annotations

# ASGI entrypoint for TerraHerd on PaaS hosts (Procfile / Docker / Render).
#
# Run with either:
#     uvicorn main:app --host 0.0.0.0 --port $PORT   # Procfile / Docker / Render
#     python main.py                                # reads PORT, default 8000
#
# All application code still lives in ``src/cropwise``; this module only:
# - puts ``src/`` on ``sys.path`` so the app imports from a plain checkout,
# - loads the repo-root ``.env`` (real environment variables win),
# - trains the git-ignored ExtraTrees model bundle once on first boot when the
#   host did not train it during the build,
# - serves the single-file crop recommender at ``/simple`` and exposes ``app``,
# - runs uvicorn when executed directly.
#
# Environment variables (read by ``src/cropwise/config.py`` / ``auth.py`` / ``api.py``):
#     PORT            listen port for ``python main.py`` (default 8000)
#     DEBUG           default False; docs/openapi only when truthy
#     SECRET_KEY      required, 32+ random chars; no fallback in any mode
#     ALLOWED_ORIGINS / CORS_ORIGINS   exact cross-origin allowlist
import os
import sys
from pathlib import Path

from dotenv import load_dotenv
from fastapi.responses import FileResponse

ROOT = Path(__file__).resolve().parent
SRC = ROOT / "src"
if str(SRC) not in sys.path:
    sys.path.insert(0, str(SRC))

# override=False: values set by the hosting platform always beat `.env`.
load_dotenv(ROOT / ".env", override=False)


def _ensure_model() -> None:
    """Train the model artifact if it is missing (fresh clone / bare Procfile host).

    Docker builds and ``scripts/start.sh`` already train ahead of time, so this
    is a no-op there. Bare Procfile hosts get the same first-boot behaviour
    without needing a custom build command.
    """
    from cropwise.config import MODEL_PATH

    if MODEL_PATH.exists():
        return
    print("Model artifact missing - training now...", flush=True)
    from cropwise import train

    train.main([])


_ensure_model()

from cropwise.api import app  # noqa: E402


# The full dashboard (web/index.html) is served at "/" by the StaticFiles mount
# in api.py. The small single-file recommender stays available at "/simple".
@app.get("/simple")
def simple() -> FileResponse:
    return FileResponse(ROOT / "index.html")


# Routes match in order, so put /simple ahead of the catch-all static mount.
app.router.routes.insert(0, app.router.routes.pop())


if __name__ == "__main__":
    import uvicorn

    try:
        port = int((os.getenv("PORT") or "8000").strip())
    except ValueError:
        port = 8000
    port = max(1, min(port, 65535))
    # proxy_headers=False: uvicorn's own default would otherwise trust
    # X-Forwarded-For from any client connecting via loopback and rewrite the
    # detected client address from it -- silently overriding this app's own,
    # explicitly-gated CROPWISE_TRUST_PROXY check in cropwise.logging_config.
    # client_ip(). Whether X-Forwarded-For is honoured must be decided in one
    # place (that function); uvicorn must never do it behind the app's back.
    uvicorn.run(app, host="0.0.0.0", port=port, proxy_headers=False)
