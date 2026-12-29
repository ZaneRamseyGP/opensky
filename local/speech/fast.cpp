#include "whisper.h"
#include <algorithm>
#include <cstdint>
#include <string>
#include <vector>

static whisper_context *ctx;
static std::string result;
extern "C" bool load_model(const char *path) {
    auto p = whisper_context_default_params();
    p.use_gpu = false;
    p.flash_attn = true;
    ctx = whisper_init_from_file_with_params(path, p);
    return ctx != nullptr;
}

// One persistent model, one request at a time (HTTPServer is sequential).
extern "C" const char *recognize_samples(const int16_t *pcm, int count, int threads, int window) {
    std::vector<float> audio(std::max(count, 16000), 0);
    for (int i=0;i<count;++i) audio[i] = float(pcm[i])/32768.f;
    auto p = whisper_full_default_params(WHISPER_SAMPLING_GREEDY);
    p.n_threads = threads;
    p.greedy.best_of = 1;
    p.temperature_inc = 0;
    p.no_context = true;
    p.language = "en";
    p.no_timestamps = true;
    p.print_progress = p.print_realtime = p.print_timestamps = p.print_special = false;
    p.suppress_nst = true;
    p.audio_ctx = window;
    if (whisper_full(ctx,p,audio.data(),audio.size()) != 0) return nullptr;
    result.clear();
    for(int i=0;i<whisper_full_n_segments(ctx);++i)
        result += whisper_full_get_segment_text(ctx,i);
    return result.c_str();
}
