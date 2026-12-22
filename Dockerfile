# OneView v1 on Google Cloud Run
FROM python:3.12-slim
WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 CACHE_DIR=/tmp/oneview-v1-cache
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY app.py ./
COPY traffic ./traffic
COPY static ./static
# Cloud Run sends traffic to $PORT (8080 by default)
CMD exec uvicorn app:app --host 0.0.0.0 --port ${PORT:-8080} --workers 2 --log-level warning
