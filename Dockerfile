FROM python:3.12.8-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PYTHONPATH=/app/src \
    PORT=8000

WORKDIR /app

# Install dependencies first so this layer is cached between app-code changes.
COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY . .

# The trained bundle is gitignored, so train it into the image at build time.
RUN PYTHONPATH=.:src:/app:/app/src python -m cropwise.train

EXPOSE 8000

# start.sh trains only if the artifact is missing (useful outside Docker too).
CMD ["sh", "scripts/start.sh"]
