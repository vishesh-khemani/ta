FROM debian:bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
      gcc-arm-none-eabi \
      binutils-arm-none-eabi \
      qemu-system-arm \
    && rm -rf /var/lib/apt/lists/*

COPY map.ld /app/map.ld
