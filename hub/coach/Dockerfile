FROM python:3.12-slim
# libgl/glib are needed by OpenCV's FFmpeg backend in slim images.
RUN apt-get update && apt-get install -y --no-install-recommends libgl1 libglib2.0-0 libegl1 libgles2 curl && rm -rf /var/lib/apt/lists/*
RUN pip install --no-cache-dir mediapipe==1.2.3 opencv-python-headless==5.1.0.95
WORKDIR /app
COPY pose_landmarker_lite.task coach.py ./
RUN useradd -m coach
USER coach
EXPOSE 8091
CMD ["python", "-u", "coach.py"]
