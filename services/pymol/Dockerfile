FROM python:3.12-slim-bookworm

ENV PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    LIBGL_ALWAYS_SOFTWARE=1 \
    MESA_GL_VERSION_OVERRIDE=3.3 \
    PYMOL_CACHE_DIR=/tmp/biostructure/cache \
    PYMOL_RENDER_DIR=/tmp/biostructure/renders \
    PORT=8765

# Headless PyMOL needs an X server plus Mesa's software OpenGL stack.
RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        xvfb \
        xauth \
        libgl1 \
        libgl1-mesa-dri \
        libglx-mesa0 \
        libglu1-mesa \
        libglew2.2 \
        libosmesa6 \
        libglib2.0-0 \
        libx11-6 \
        libxrender1 \
        libxext6 \
        libsm6 \
        libice6 \
        libfontconfig1 \
        libfreetype6 \
        libpng16-16 \
        libjpeg62-turbo \
        libtiff6 \
        libwebp7 \
        libxi6 \
        libxmu6 \
        libxpm4 \
        libxft2 \
        libxml2 \
        libgomp1 \
    && rm -rf /var/lib/apt/lists/*

# Slow build networks should retry rather than fail the Render build.
ENV PIP_DEFAULT_TIMEOUT=600 \
    PIP_RETRIES=5

WORKDIR /app

COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY server.py ./
RUN mkdir -p /tmp/biostructure/cache /tmp/biostructure/renders

EXPOSE 8765

# Render injects $PORT. Xvfb gives PyMOL the display it expects even though
# there is no GPU or physical monitor on the free instance.
CMD ["sh", "-c", "xvfb-run -a uvicorn server:app --host 0.0.0.0 --port ${PORT:-8765} --workers 1"]
