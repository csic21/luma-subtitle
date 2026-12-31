#include "whisper.h"

#include <algorithm>
#include <atomic>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <fstream>
#include <memory>
#include <mutex>
#include <sstream>
#include <string>
#include <thread>
#include <vector>

static_assert(sizeof(std::atomic<uint32_t>) == sizeof(uint32_t), "atomic<uint32_t> size mismatch");

namespace {

constexpr int32_t RC_OK = 0;
constexpr int32_t RC_ERR = 1;
constexpr int32_t RC_CANCELLED = 2;

struct WhisperHolder {
    whisper_context *ctx = nullptr;
    ~WhisperHolder() {
        if (ctx != nullptr) {
            whisper_free(ctx);
            ctx = nullptr;
        }
    }
};

std::mutex g_cache_mutex;
std::string g_cached_model_path;
std::shared_ptr<WhisperHolder> g_cached_holder;
std::once_flag g_log_once;

void noop_log_callback(enum ggml_log_level, const char *, void *) {}

void silence_whisper_logs() {
    std::call_once(g_log_once, []() {
        whisper_log_set(noop_log_callback, nullptr);
    });
}

char *dup_cstr(const std::string &s) {
    char *buf = static_cast<char *>(std::malloc(s.size() + 1));
    if (buf == nullptr) {
        return nullptr;
    }
    std::memcpy(buf, s.data(), s.size());
    buf[s.size()] = '\0';
    return buf;
}

void write_out(char **slot, const std::string &s) {
    if (slot != nullptr) {
        *slot = dup_cstr(s);
    }
}

bool is_cancelled(const uint32_t *cancel_flag) {
    if (cancel_flag == nullptr) {
        return false;
    }
    const auto *a = reinterpret_cast<const std::atomic<uint32_t> *>(cancel_flag);
    return a->load(std::memory_order_relaxed) != 0u;
}

void set_progress(const uint32_t *progress_pct, int pct) {
    if (progress_pct == nullptr) {
        return;
    }
    uint32_t clamped = static_cast<uint32_t>(std::clamp(pct, 0, 100));
    auto *a = reinterpret_cast<std::atomic<uint32_t> *>(const_cast<uint32_t *>(progress_pct));
    a->store(clamped, std::memory_order_relaxed);
}

uint16_t read_u16_le(const uint8_t *p) {
    return static_cast<uint16_t>(p[0]) | (static_cast<uint16_t>(p[1]) << 8);
}

uint32_t read_u32_le(const uint8_t *p) {
    return static_cast<uint32_t>(p[0])
        | (static_cast<uint32_t>(p[1]) << 8)
        | (static_cast<uint32_t>(p[2]) << 16)
        | (static_cast<uint32_t>(p[3]) << 24);
}

bool read_wav_16k_mono(const std::string &path, std::vector<float> &out_pcm, std::string &err) {
    std::ifstream ifs(path, std::ios::binary | std::ios::ate);
    if (!ifs.is_open()) {
        err = "failed to open WAV file: " + path;
        return false;
    }
    const std::streamsize sz = ifs.tellg();
    if (sz < 44) {
        err = "WAV file is too small or invalid: " + path;
        return false;
    }
    ifs.seekg(0, std::ios::beg);
    std::vector<uint8_t> bytes(static_cast<size_t>(sz));
    if (!ifs.read(reinterpret_cast<char *>(bytes.data()), sz)) {
        err = "failed to read WAV file: " + path;
        return false;
    }
    if (std::memcmp(bytes.data(), "RIFF", 4) != 0 || std::memcmp(bytes.data() + 8, "WAVE", 4) != 0) {
        err = "input is not a valid RIFF/WAVE file";
        return false;
    }

    size_t pos = 12;
    uint16_t audio_format = 0;
    uint16_t channels = 0;
    uint32_t sample_rate = 0;
    uint16_t bits_per_sample = 0;
    bool found_fmt = false;
    const uint8_t *data_ptr = nullptr;
    size_t data_len = 0;

    while (pos + 8 <= bytes.size()) {
        const uint8_t *cid = bytes.data() + pos;
        const uint32_t chunk_size = read_u32_le(bytes.data() + pos + 4);
        pos += 8;
        const size_t avail = bytes.size() - pos;
        const size_t payload_len = std::min<size_t>(chunk_size, avail);
        const uint8_t *payload = bytes.data() + pos;

        if (std::memcmp(cid, "fmt ", 4) == 0) {
            if (payload_len < 16) {
                err = "WAV fmt chunk is truncated";
                return false;
            }
            audio_format = read_u16_le(payload + 0);
            channels = read_u16_le(payload + 2);
            sample_rate = read_u32_le(payload + 4);
            bits_per_sample = read_u16_le(payload + 14);
            found_fmt = true;
        } else if (std::memcmp(cid, "data", 4) == 0) {
            data_ptr = payload;
            data_len = payload_len;
            break;
        }

        const size_t step = payload_len + (chunk_size & 1u);
        if (step > bytes.size() - pos) {
            break;
        }
        pos += step;
    }

    if (!found_fmt) {
        err = "WAV file missing fmt chunk";
        return false;
    }
    if (sample_rate != 16000u) {
        err = "expected 16000 Hz WAV, got " + std::to_string(sample_rate) + " Hz";
        return false;
    }
    if (channels != 1u) {
        err = "expected mono (1 channel) WAV, got " + std::to_string(channels) + " channels";
        return false;
    }
    if (data_ptr == nullptr) {
        err = "WAV file missing data chunk";
        return false;
    }

    if (audio_format == 1u && bits_per_sample == 16u) {
        const size_t n = data_len / 2;
        out_pcm.resize(n);
        for (size_t i = 0; i < n; ++i) {
            int16_t s = static_cast<int16_t>(read_u16_le(data_ptr + i * 2));
            out_pcm[i] = static_cast<float>(s) / 32768.0f;
        }
        return true;
    }
    if (audio_format == 3u && bits_per_sample == 32u) {
        const size_t n = data_len / 4;
        out_pcm.resize(n);
        for (size_t i = 0; i < n; ++i) {
            float s = 0.0f;
            std::memcpy(&s, data_ptr + i * 4, sizeof(float));
            out_pcm[i] = std::clamp(s, -1.0f, 1.0f);
        }
        return true;
    }

    err = "unsupported WAV format=" + std::to_string(audio_format)
        + ", bits=" + std::to_string(bits_per_sample) + " (expected PCM16 or float32)";
    return false;
}

std::string format_srt_ts(int64_t ms) {
    if (ms < 0) {
        ms = 0;
    }
    const int64_t h = ms / 3600000;
    const int64_t m = (ms % 3600000) / 60000;
    const int64_t s = (ms % 60000) / 1000;
    const int64_t r = ms % 1000;
    char buf[32];
    std::snprintf(buf, sizeof(buf), "%02lld:%02lld:%02lld,%03lld",
        static_cast<long long>(h),
        static_cast<long long>(m),
        static_cast<long long>(s),
        static_cast<long long>(r));
    return std::string(buf);
}

std::string trim_whitespace(const std::string &s) {
    size_t start = 0;
    while (start < s.size() && (s[start] == ' ' || s[start] == '\t' || s[start] == '\r' || s[start] == '\n')) {
        ++start;
    }
    size_t end = s.size();
    while (end > start && (s[end - 1] == ' ' || s[end - 1] == '\t' || s[end - 1] == '\r' || s[end - 1] == '\n')) {
        --end;
    }
    return s.substr(start, end - start);
}

std::shared_ptr<WhisperHolder> get_or_load_model(const std::string &model_path, std::string &err) {
    {
        std::lock_guard<std::mutex> lk(g_cache_mutex);
        if (g_cached_holder && g_cached_model_path == model_path) {
            return g_cached_holder;
        }
    }

    silence_whisper_logs();
    whisper_context_params cparams = whisper_context_default_params();
#if defined(__APPLE__)
    cparams.use_gpu = true;
#else
    cparams.use_gpu = false;
#endif
    whisper_context *ctx = whisper_init_from_file_with_params(model_path.c_str(), cparams);
    if (ctx == nullptr) {
        err = "failed to load Whisper model: " + model_path;
        return nullptr;
    }
    auto holder = std::make_shared<WhisperHolder>();
    holder->ctx = ctx;

    std::lock_guard<std::mutex> lk(g_cache_mutex);
    g_cached_model_path = model_path;
    g_cached_holder = holder;
    return holder;
}

struct CallbackState {
    const uint32_t *cancel_flag = nullptr;
    const uint32_t *progress_pct = nullptr;
};

void whisper_progress_cb(struct whisper_context *, struct whisper_state *, int progress, void *user_data) {
    auto *st = static_cast<CallbackState *>(user_data);
    if (st != nullptr) {
        set_progress(st->progress_pct, progress);
    }
}

bool whisper_abort_cb(void *user_data) {
    auto *st = static_cast<CallbackState *>(user_data);
    if (st == nullptr) {
        return false;
    }
    return is_cancelled(st->cancel_flag);
}

} // namespace

extern "C" {

int32_t luma_whisper_is_available(void) {
    return 1;
}

void luma_whisper_clear_cache(void) {
    try {
        std::lock_guard<std::mutex> lk(g_cache_mutex);
        g_cached_model_path.clear();
        g_cached_holder.reset();
    } catch (...) {
    }
}

void luma_whisper_free_str(char *ptr) {
    if (ptr != nullptr) {
        std::free(ptr);
    }
}

uint64_t luma_whisper_str_len(uint64_t ptr) {
    if (ptr == 0) {
        return 0;
    }
    return static_cast<uint64_t>(std::strlen(reinterpret_cast<const char *>(static_cast<uintptr_t>(ptr))));
}

uint64_t luma_whisper_str_copy(uint64_t ptr, uint8_t *dst, size_t cap) {
    if (ptr == 0 || dst == nullptr || cap == 0) {
        return 0;
    }
    const char *src = reinterpret_cast<const char *>(static_cast<uintptr_t>(ptr));
    const size_t len = std::strlen(src);
    const size_t n = std::min(len, cap);
    std::memcpy(dst, src, n);
    return static_cast<uint64_t>(n);
}

int32_t luma_whisper_transcribe_wav(
    const char *model_path,
    const char *wav_path,
    const char *language,
    int32_t threads,
    const uint32_t *cancel_flag,
    const uint32_t *progress_pct,
    char **out_srt,
    char **out_err
) {
    try {
        if (out_srt != nullptr) {
            *out_srt = nullptr;
        }
        if (out_err != nullptr) {
            *out_err = nullptr;
        }
        set_progress(progress_pct, 0);
        if (is_cancelled(cancel_flag)) {
            write_out(out_err, "Cancelled");
            return RC_CANCELLED;
        }
        if (model_path == nullptr || model_path[0] == '\0') {
            write_out(out_err, "Whisper model path is empty");
            return RC_ERR;
        }
        if (wav_path == nullptr || wav_path[0] == '\0') {
            write_out(out_err, "WAV path is empty");
            return RC_ERR;
        }

        std::vector<float> pcm;
        std::string err;
        if (!read_wav_16k_mono(wav_path, pcm, err)) {
            write_out(out_err, err);
            return RC_ERR;
        }
        if (is_cancelled(cancel_flag)) {
            write_out(out_err, "Cancelled");
            return RC_CANCELLED;
        }

        auto holder = get_or_load_model(model_path, err);
        if (!holder) {
            write_out(out_err, err);
            return RC_ERR;
        }
        if (is_cancelled(cancel_flag)) {
            write_out(out_err, "Cancelled");
            return RC_CANCELLED;
        }

        whisper_state *state = whisper_init_state(holder->ctx);
        if (state == nullptr) {
            write_out(out_err, "failed to initialize Whisper state");
            return RC_ERR;
        }
        struct StateGuard {
            whisper_state *s;
            ~StateGuard() {
                if (s != nullptr) {
                    whisper_free_state(s);
                }
            }
        } guard{state};

        whisper_full_params wparams = whisper_full_default_params(WHISPER_SAMPLING_GREEDY);
        int32_t n_threads = threads;
        if (n_threads <= 0) {
            unsigned hc = std::thread::hardware_concurrency();
            n_threads = static_cast<int32_t>(std::clamp<unsigned>(hc == 0 ? 4 : hc, 1, 8));
        }
        wparams.n_threads = n_threads;
        wparams.print_progress = false;
        wparams.print_realtime = false;
        wparams.print_timestamps = false;
        wparams.print_special = false;
        wparams.translate = false;

        std::string lang_str;
        if (language != nullptr) {
            lang_str = trim_whitespace(language);
        }
        if (lang_str.empty() || lang_str == "auto" || lang_str == "AUTO") {
            wparams.language = "auto";
        } else {
            wparams.language = lang_str.c_str();
        }

        CallbackState cb_state{cancel_flag, progress_pct};
        wparams.progress_callback = whisper_progress_cb;
        wparams.progress_callback_user_data = &cb_state;
        wparams.abort_callback = whisper_abort_cb;
        wparams.abort_callback_user_data = &cb_state;

        const int rc = whisper_full_with_state(
            holder->ctx,
            state,
            wparams,
            pcm.data(),
            static_cast<int>(pcm.size())
        );

        if (is_cancelled(cancel_flag)) {
            write_out(out_err, "Cancelled");
            return RC_CANCELLED;
        }
        if (rc != 0) {
            write_out(out_err, "whisper_full_with_state failed with code " + std::to_string(rc));
            return RC_ERR;
        }

        const int n_seg = whisper_full_n_segments_from_state(state);
        std::ostringstream srt;
        int out_idx = 0;
        for (int i = 0; i < n_seg; ++i) {
            const char *raw_text = whisper_full_get_segment_text_from_state(state, i);
            if (raw_text == nullptr) {
                continue;
            }
            std::string text = trim_whitespace(raw_text);
            if (text.empty()) {
                continue;
            }
            int64_t t0_ms = whisper_full_get_segment_t0_from_state(state, i) * 10;
            int64_t t1_ms = whisper_full_get_segment_t1_from_state(state, i) * 10;
            if (t0_ms < 0) t0_ms = 0;
            if (t1_ms < t0_ms) t1_ms = t0_ms;
            ++out_idx;
            srt << out_idx << "\n"
                << format_srt_ts(t0_ms) << " --> " << format_srt_ts(t1_ms) << "\n"
                << text << "\n\n";
        }

        set_progress(progress_pct, 100);
        write_out(out_srt, srt.str());
        return RC_OK;
    } catch (const std::exception &e) {
        write_out(out_err, std::string("luma_whisper exception: ") + e.what());
        return RC_ERR;
    } catch (...) {
        write_out(out_err, "unknown C++ exception in luma_whisper");
        return RC_ERR;
    }
}

} // extern "C"
