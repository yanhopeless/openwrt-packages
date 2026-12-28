FROM debian:bookworm-slim

ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends \
    bash \
    bc \
    bison \
    build-essential \
    bzip2 \
    ca-certificates \
    clang \
    cmake \
    cpio \
    curl \
    diffutils \
    file \
    flex \
    g++ \
    gawk \
    gcc \
    gettext \
    git \
    jq \
    libelf-dev \
    libncurses5-dev \
    libssl-dev \
    locales \
    make \
    ninja-build \
    openssl \
    patch \
    perl \
    pkg-config \
    python3 \
    python3-dev \
    python3-distutils \
    python3-pip \
    python3-setuptools \
    rsync \
    subversion \
    swig \
    tar \
    time \
    unzip \
    wget \
    xsltproc \
    xz-utils \
    zlib1g-dev \
    zstd \
    && sed -i 's/# en_US.UTF-8 UTF-8/en_US.UTF-8 UTF-8/' /etc/locale.gen \
    && locale-gen \
    && rm -rf /var/lib/apt/lists/*

ENV LANG=en_US.UTF-8 \
    LC_ALL=en_US.UTF-8 \
    TZ=UTC

RUN groupadd -g 1001 builder && useradd -m -u 1001 -g 1001 -s /bin/bash builder
USER builder
WORKDIR /work
