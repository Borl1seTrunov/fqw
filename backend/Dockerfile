FROM scratch AS avarchive
ADD --checksum=sha256:f43f498312859af627f2f7f65a6d33c2a3411b37989b8b680c04c8c690dcb640 https://github.com/alicevision/AliceVision/releases/download/v3.3.0/AliceVision-3.3.0-Linux.tar.gz /av330.tgz

FROM python:3.12-slim-bookworm
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends colmap && apt-get clean
ENV PYTHONUNBUFFERED=1 OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=4
RUN pip install --no-cache-dir --only-binary=:all: networkx==3.7 numpy==2.2.6 opencv-python-headless==4.12.0.88 scikit-image==0.25.2 fastapi==0.116.1 uvicorn==0.35.0 'psycopg[binary]==3.2.9'
ARG GPU=0
RUN if [ "$GPU" = 1 ]; then pip install --no-cache-dir pycolmap-cuda12==4.2.1; else pip install --no-cache-dir pycolmap==4.2.1; fi
# Use only the Meshroom SfM executable, shared libraries and color configuration.
RUN --mount=type=bind,from=avarchive,source=/,target=/archive \
    mkdir -p /opt && tar xzf /archive/av330.tgz -C /opt --wildcards \
        'aliceVision/bin/aliceVision_incrementalSfM*' 'aliceVision/lib/*.so*' \
        'aliceVision/share/aliceVision/config.ocio' 'aliceVision/share/aliceVision/luts/*' \
        'aliceVision/share/aliceVision/*.md' && \
    ALICEVISION_ROOT=/opt/aliceVision LD_LIBRARY_PATH=/opt/aliceVision/lib /opt/aliceVision/bin/aliceVision_incrementalSfM --help 2>&1 | grep minAngleInitialPair
COPY *.py ./
CMD ["uvicorn","main:app","--host","0.0.0.0","--port","8000"]
