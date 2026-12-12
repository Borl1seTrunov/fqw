FROM python:3.12-slim-bookworm
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends colmap && apt-get clean
ENV PYTHONUNBUFFERED=1 OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=4
RUN pip install --no-cache-dir --only-binary=:all: numpy==2.2.6 opencv-python-headless==4.12.0.88 scikit-image==0.25.2 fastapi==0.116.1 uvicorn==0.35.0 'psycopg[binary]==3.2.9'
COPY *.py ./
CMD ["uvicorn","main:app","--host","0.0.0.0","--port","8000"]
