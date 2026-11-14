FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1

WORKDIR /app/backend
COPY requirements.txt ./
RUN pip install --no-cache-dir --require-hashes -r requirements.txt \
    && useradd --create-home --uid 1000 --user-group app

COPY --chown=app:app . .
RUN mkdir -p /app/backend/staticfiles && chown app:app /app/backend/staticfiles
USER app

# Static assets are part of the release image; these placeholders are build-only.
RUN DJANGO_SETTINGS_MODULE=config.production \
    DJANGO_SECRET_KEY=build-only-static-collection-secret-not-used-by-the-runtime \
    DJANGO_ALLOWED_HOSTS=localhost \
    DJANGO_CSRF_TRUSTED_ORIGINS=https://localhost \
    POSTGRES_PASSWORD=build-only \
    python manage.py collectstatic --noinput

EXPOSE 8000
