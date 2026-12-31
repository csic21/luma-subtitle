#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
WHISPER_TAG="v1.8.3"
WHISPER_DIR="${ROOT_DIR}/native/whisper.cpp"
WHISPER_BUILD_DIR="${ROOT_DIR}/native/build/luma_whisper"
OUT_LIB_DIR="${ROOT_DIR}/native/lib"

mkdir -p "${OUT_LIB_DIR}"

echo "==> [1/2] Building luma_tinyasr (Rust staticlib)"
cargo build --release --manifest-path "${ROOT_DIR}/native/luma_tinyasr/Cargo.toml"
cp "${ROOT_DIR}/native/luma_tinyasr/target/release/libluma_tinyasr.a" "${OUT_LIB_DIR}/libluma_tinyasr.a"

echo "==> [2/2] Building luma_whisper (whisper.cpp ${WHISPER_TAG} staticlib)"
if [ ! -d "${WHISPER_DIR}/.git" ]; then
    rm -rf "${WHISPER_DIR}"
    git clone --depth 1 --branch "${WHISPER_TAG}" https://github.com/ggml-org/whisper.cpp.git "${WHISPER_DIR}"
fi

CMAKE_GEN_ARGS=()
if command -v clang >/dev/null 2>&1 && command -v clang++ >/dev/null 2>&1; then
    CMAKE_GEN_ARGS+=(-DCMAKE_C_COMPILER=clang -DCMAKE_CXX_COMPILER=clang++)
fi
if command -v ninja >/dev/null 2>&1; then
    CMAKE_GEN_ARGS+=(-G Ninja)
fi

UNAME_S="$(uname -s)"
CMAKE_BIN=""
for cand in "$(command -v cmake 2>/dev/null || true)" /opt/homebrew/bin/cmake /usr/local/bin/cmake /Applications/CMake.app/Contents/bin/cmake; do
    if [ -n "${cand}" ] && [ -x "${cand}" ]; then
        CMAKE_BIN="${cand}"
        break
    fi
done
if [ -z "${CMAKE_BIN}" ] && [ "${UNAME_S}" = "Darwin" ]; then
    if command -v brew >/dev/null 2>&1; then
        echo "==> Installing cmake via Homebrew"
        brew install cmake
        CMAKE_BIN="$(command -v cmake || echo /opt/homebrew/bin/cmake)"
    else
        echo "==> Downloading portable CMake for macOS"
        CMAKE_VER="3.31.6"
        CMAKE_TMP="${RUNNER_TEMP:-/tmp}/luma-cmake-${CMAKE_VER}"
        if [ ! -x "${CMAKE_TMP}/CMake.app/Contents/bin/cmake" ]; then
            mkdir -p "${CMAKE_TMP}"
            curl -fsSL "https://github.com/Kitware/CMake/releases/download/v${CMAKE_VER}/cmake-${CMAKE_VER}-macos-universal.tar.gz"                 | tar -xz -C "${CMAKE_TMP}" --strip-components=1
        fi
        CMAKE_BIN="${CMAKE_TMP}/CMake.app/Contents/bin/cmake"
    fi
fi
if [ -z "${CMAKE_BIN}" ] || [ ! -x "${CMAKE_BIN}" ]; then
    echo "ERROR: cmake not found" >&2
    exit 1
fi
echo "==> Using cmake: ${CMAKE_BIN}"

PLATFORM_ARGS=()
if [ "${UNAME_S}" = "Darwin" ]; then
    PLATFORM_ARGS=(
        -DGGML_METAL=ON
        -DGGML_METAL_EMBED_LIBRARY=ON
        -DGGML_BLAS=ON
        -DGGML_ACCELERATE=ON
    )
else
    PLATFORM_ARGS=(
        -DGGML_METAL=OFF
        -DGGML_CUDA=OFF
        -DGGML_VULKAN=OFF
        -DGGML_BLAS=OFF
        -DGGML_AVX512=OFF
    )
fi

"${CMAKE_BIN}" -S "${ROOT_DIR}/native/luma_whisper" -B "${WHISPER_BUILD_DIR}"     "${CMAKE_GEN_ARGS[@]}"     -DCMAKE_BUILD_TYPE=Release     -DWHISPER_CPP_DIR="${WHISPER_DIR}"     -DBUILD_SHARED_LIBS=OFF     -DWHISPER_BUILD_EXAMPLES=OFF     -DWHISPER_BUILD_TESTS=OFF     -DWHISPER_BUILD_SERVER=OFF     -DGGML_OPENMP=OFF     -DGGML_NATIVE=OFF     "${PLATFORM_ARGS[@]}"

JOBS="$(nproc 2>/dev/null || sysctl -n hw.ncpu 2>/dev/null || echo 4)"
"${CMAKE_BIN}" --build "${WHISPER_BUILD_DIR}" --target luma_whisper -j "${JOBS}"

# Collect all produced static archives and merge into a single libluma_whisper.a
ARCHIVES=()
while IFS= read -r a; do
    [ -n "${a}" ] && ARCHIVES+=("${a}")
done < <(find "${WHISPER_BUILD_DIR}" -name '*.a' | sort)

if [ "${#ARCHIVES[@]}" -eq 0 ]; then
    echo "ERROR: no .a archives found in ${WHISPER_BUILD_DIR}" >&2
    exit 1
fi

echo "==> Merging ${#ARCHIVES[@]} archives into ${OUT_LIB_DIR}/libluma_whisper.a"
if [ "${UNAME_S}" = "Darwin" ]; then
    libtool -static -o "${OUT_LIB_DIR}/libluma_whisper.a" "${ARCHIVES[@]}"
else
    MRI_FILE="${WHISPER_BUILD_DIR}/merge.mri"
    {
        echo "CREATE ${OUT_LIB_DIR}/libluma_whisper.a"
        for a in "${ARCHIVES[@]}"; do
            echo "ADDLIB ${a}"
        done
        echo "SAVE"
        echo "END"
    } > "${MRI_FILE}"
    ar -M < "${MRI_FILE}"
    ranlib "${OUT_LIB_DIR}/libluma_whisper.a"
fi

ls -lh "${OUT_LIB_DIR}/libluma_tinyasr.a" "${OUT_LIB_DIR}/libluma_whisper.a"
