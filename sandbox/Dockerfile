FROM docker:27-cli AS cli

FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1
COPY --from=cli /usr/local/bin/docker /usr/local/bin/docker
WORKDIR /srv
COPY requirements.txt .
RUN pip install -r requirements.txt
COPY app.py .
EXPOSE 8080
# Runs as root only to reach the Docker socket. Jobs themselves run as uid 65534 with no capabilities.
CMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "8080"]
