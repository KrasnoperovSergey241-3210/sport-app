FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt \
    && groupadd --system sport \
    && useradd --system --gid sport sport \
    && mkdir -p /app/staticfiles /var/lib/sport/beat \
    && chown sport:sport /app/staticfiles /var/lib/sport/beat
COPY --chown=sport:sport . .
USER sport
CMD ["gunicorn", "config.wsgi:application", "--bind", "0.0.0.0:8000", "--workers", "2"]
