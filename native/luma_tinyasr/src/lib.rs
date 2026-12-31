use std::ffi::{CStr, CString, c_char};
use std::fs;
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;

use tinyasr::{DEFAULT_BEAM, Models, SAMPLE_RATE, Transcription, Word};

const RC_OK: i32 = 0;
const RC_ERR: i32 = 1;
const RC_CANCELLED: i32 = 2;

struct CachedModels {
    model_path: PathBuf,
    vad_path: PathBuf,
    models: Arc<Models>,
}

static MODEL_CACHE: Mutex<Option<CachedModels>> = Mutex::new(None);

#[derive(Debug, Clone)]
struct Segment {
    start_ms: u64,
    end_ms: u64,
    text: String,
}

fn pack_id_for_language(lang: &str) -> Option<&'static str> {
    match lang.trim().to_ascii_lowercase().as_str() {
        "en" | "es" | "it" | "pt" => Some("en-es-it-pt"),
        "zh" | "zh-cn" | "zh-hans" | "zh-tw" | "zh-hant" => Some("zh"),
        "ja" | "jp" => Some("ja"),
        "ko" | "kr" => Some("ko"),
        "fr" | "de" => Some("fr-de"),
        "yue" | "cantonese" => Some("yue"),
        _ => None,
    }
}

fn normalize_lang_for_tinyasr(lang: &str) -> String {
    match lang.trim().to_ascii_lowercase().as_str() {
        "zh-cn" | "zh-hans" | "zh-tw" | "zh-hant" => "zh".to_string(),
        "jp" => "ja".to_string(),
        "kr" => "ko".to_string(),
        "cantonese" => "yue".to_string(),
        other => other.to_string(),
    }
}

fn find_first_tzf(dir: &Path) -> Option<PathBuf> {
    if let Ok(rd) = fs::read_dir(dir) {
        let mut entries: Vec<PathBuf> = rd.flatten().map(|e| e.path()).collect();
        entries.sort();
        for p in &entries {
            if p.is_file() && p.extension().and_then(|e| e.to_str()) == Some("tzf") {
                return Some(p.clone());
            }
        }
    }
    let packs = dir.join("packs");
    if let Ok(rd) = fs::read_dir(&packs) {
        let mut dirs: Vec<PathBuf> = rd.flatten().map(|e| e.path()).collect();
        dirs.sort();
        for sub in dirs {
            if sub.is_dir() {
                if let Ok(rd2) = fs::read_dir(&sub) {
                    let mut files: Vec<PathBuf> = rd2.flatten().map(|e| e.path()).collect();
                    files.sort();
                    for f in files {
                        if f.is_file() && f.extension().and_then(|e| e.to_str()) == Some("tzf") {
                            return Some(f);
                        }
                    }
                }
            }
        }
    }
    None
}

fn resolve_model_paths(model_dir_or_file: &Path, language: Option<&str>) -> Result<(PathBuf, PathBuf), String> {
    if model_dir_or_file.is_file() {
        let model_path = model_dir_or_file.to_path_buf();
        let parent = model_path.parent().unwrap_or_else(|| Path::new("."));
        let c1 = parent.join("silero_vad.onnx");
        let c2 = parent.join("vad").join("silero_vad.onnx");
        let c3 = parent
            .parent()
            .and_then(|p| p.parent())
            .map(|p| p.join("vad").join("silero_vad.onnx"));
        let vad_path = if c1.is_file() {
            c1
        } else if c2.is_file() {
            c2
        } else if let Some(p) = c3.filter(|p| p.is_file()) {
            p
        } else {
            return Err(format!(
                "silero_vad.onnx not found near {}",
                model_path.display()
            ));
        };
        return Ok((model_path, vad_path));
    }

    if !model_dir_or_file.is_dir() {
        return Err(format!(
            "TinyASR model directory does not exist: {}",
            model_dir_or_file.display()
        ));
    }

    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Some(lang) = language.map(str::trim).filter(|s| !s.is_empty() && !s.eq_ignore_ascii_case("auto")) {
        if let Some(pack) = pack_id_for_language(lang) {
            candidates.push(
                model_dir_or_file
                    .join("packs")
                    .join(pack)
                    .join(format!("{pack}.tzf")),
            );
            candidates.push(model_dir_or_file.join(format!("{pack}.tzf")));
        }
    }
    let model_path = candidates
        .into_iter()
        .find(|p| p.is_file())
        .or_else(|| find_first_tzf(model_dir_or_file))
        .ok_or_else(|| {
            format!(
                "no .tzf model found in TinyASR model directory: {}",
                model_dir_or_file.display()
            )
        })?;

    let c1 = model_dir_or_file.join("vad").join("silero_vad.onnx");
    let c2 = model_dir_or_file.join("silero_vad.onnx");
    let vad_path = if c1.is_file() {
        c1
    } else if c2.is_file() {
        c2
    } else {
        return Err(format!(
            "silero_vad.onnx not found under {}",
            model_dir_or_file.display()
        ));
    };

    Ok((model_path, vad_path))
}

fn read_wav_16k_mono(bytes: &[u8]) -> Result<Vec<f32>, String> {
    if bytes.len() < 44 || &bytes[0..4] != b"RIFF" || &bytes[8..12] != b"WAVE" {
        return Err("input is not a valid RIFF/WAVE file".to_string());
    }
    let mut pos = 12usize;
    let mut audio_format: u16 = 0;
    let mut channels: u16 = 0;
    let mut sample_rate: u32 = 0;
    let mut bits_per_sample: u16 = 0;
    let mut data_slice: Option<&[u8]> = None;

    while pos + 8 <= bytes.len() {
        let chunk_id = &bytes[pos..pos + 4];
        let chunk_size = u32::from_le_bytes([
            bytes[pos + 4],
            bytes[pos + 5],
            bytes[pos + 6],
            bytes[pos + 7],
        ]) as usize;
        pos += 8;
        let chunk_end = pos.saturating_add(chunk_size).min(bytes.len());
        let payload = &bytes[pos..chunk_end];

        if chunk_id == b"fmt " {
            if payload.len() < 16 {
                return Err("WAV fmt chunk is truncated".to_string());
            }
            audio_format = u16::from_le_bytes([payload[0], payload[1]]);
            channels = u16::from_le_bytes([payload[2], payload[3]]);
            sample_rate = u32::from_le_bytes([payload[4], payload[5], payload[6], payload[7]]);
            bits_per_sample = u16::from_le_bytes([payload[14], payload[15]]);
        } else if chunk_id == b"data" {
            data_slice = Some(payload);
            break;
        }

        pos = chunk_end + (chunk_size & 1);
    }

    if sample_rate != SAMPLE_RATE {
        return Err(format!(
            "expected {SAMPLE_RATE} Hz WAV, got {sample_rate} Hz"
        ));
    }
    if channels != 1 {
        return Err(format!(
            "expected mono (1 channel) WAV, got {channels} channels"
        ));
    }
    let data = data_slice.ok_or("WAV file missing data chunk")?;

    match (audio_format, bits_per_sample) {
        (1, 16) => {
            let mut out = Vec::with_capacity(data.len() / 2);
            for frame in data.chunks_exact(2) {
                let s = i16::from_le_bytes([frame[0], frame[1]]);
                out.push(f32::from(s) / 32768.0);
            }
            Ok(out)
        }
        (3, 32) => {
            let mut out = Vec::with_capacity(data.len() / 4);
            for frame in data.chunks_exact(4) {
                let s = f32::from_le_bytes([frame[0], frame[1], frame[2], frame[3]]);
                out.push(s.clamp(-1.0, 1.0));
            }
            Ok(out)
        }
        _ => Err(format!(
            "unsupported WAV format={audio_format}, bits={bits_per_sample} (expected PCM16 or float32)"
        )),
    }
}

fn words_to_segment(words: Vec<Word>) -> Option<Segment> {
    if words.is_empty() {
        return None;
    }
    let mut text = String::new();
    let mut start_s = f32::INFINITY;
    let mut end_s = 0.0f32;

    for w in &words {
        let t = w.text.trim();
        if t.is_empty() {
            continue;
        }
        if !text.is_empty() && !w.join {
            text.push(' ');
        }
        text.push_str(t);
        if w.start.is_finite() && w.start < start_s {
            start_s = w.start.max(0.0);
        }
        if w.end.is_finite() && w.end > end_s {
            end_s = w.end.max(0.0);
        }
    }

    let trimmed = text.trim().to_string();
    if trimmed.is_empty() {
        return None;
    }
    if !start_s.is_finite() {
        start_s = 0.0;
    }
    if end_s < start_s {
        end_s = start_s;
    }
    let start_ms = (f64::from(start_s) * 1000.0).round().max(0.0) as u64;
    let end_ms = ((f64::from(end_s) * 1000.0).round().max(0.0) as u64).max(start_ms);
    Some(Segment {
        start_ms,
        end_ms,
        text: trimmed,
    })
}

fn format_srt_ts(ms: u64) -> String {
    let h = ms / 3_600_000;
    let m = (ms % 3_600_000) / 60_000;
    let s = (ms % 60_000) / 1_000;
    let r = ms % 1_000;
    format!("{h:02}:{m:02}:{s:02},{r:03}")
}

fn render_srt(segments: &[Segment]) -> String {
    let mut out = String::new();
    for (i, seg) in segments.iter().enumerate() {
        out.push_str(&format!(
            "{}\n{} --> {}\n{}\n\n",
            i + 1,
            format_srt_ts(seg.start_ms),
            format_srt_ts(seg.end_ms),
            seg.text
        ));
    }
    out
}

fn get_or_load_models(model_path: &Path, vad_path: &Path) -> Result<Arc<Models>, String> {
    {
        let guard = MODEL_CACHE.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(cached) = guard.as_ref() {
            if cached.model_path == model_path && cached.vad_path == vad_path {
                return Ok(Arc::clone(&cached.models));
            }
        }
    }

    let mut models = Models::load_file(model_path, vad_path).map_err(|e| {
        format!(
            "failed to load TinyASR models (asr={}, vad={}): {e}",
            model_path.display(),
            vad_path.display()
        )
    })?;
    let default_threads = thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(4)
        .min(8);
    models.set_threads(default_threads);
    let arc = Arc::new(models);

    let mut guard = MODEL_CACHE.lock().unwrap_or_else(|e| e.into_inner());
    *guard = Some(CachedModels {
        model_path: model_path.to_path_buf(),
        vad_path: vad_path.to_path_buf(),
        models: Arc::clone(&arc),
    });
    Ok(arc)
}

unsafe fn write_out_cstr(slot: *mut *mut c_char, s: &str) {
    if slot.is_null() {
        return;
    }
    let sanitized = s.replace('\0', " ");
    if let Ok(cs) = CString::new(sanitized) {
        unsafe {
            *slot = cs.into_raw();
        }
    }
}

unsafe fn is_cancelled(cancel_flag: *const AtomicU32) -> bool {
    if cancel_flag.is_null() {
        return false;
    }
    unsafe { (*cancel_flag).load(Ordering::Relaxed) != 0 }
}

unsafe fn set_progress(progress_pct: *const AtomicU32, pct: u32) {
    if progress_pct.is_null() {
        return;
    }
    unsafe {
        (*progress_pct).store(pct.min(100), Ordering::Relaxed);
    }
}

unsafe fn cstr_arg<'a>(ptr: *const c_char, name: &str) -> Result<&'a str, String> {
    if ptr.is_null() {
        return Err(format!("null pointer for {name}"));
    }
    unsafe { CStr::from_ptr(ptr) }
        .to_str()
        .map_err(|_| format!("invalid UTF-8 for {name}"))
}

#[unsafe(no_mangle)]
pub extern "C" fn luma_tinyasr_is_available() -> i32 {
    1
}

#[unsafe(no_mangle)]
pub extern "C" fn luma_tinyasr_clear_cache() {
    let _ = catch_unwind(AssertUnwindSafe(|| {
        let mut guard = MODEL_CACHE.lock().unwrap_or_else(|e| e.into_inner());
        *guard = None;
    }));
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn luma_tinyasr_free_str(ptr: *mut c_char) {
    let _ = catch_unwind(AssertUnwindSafe(|| {
        if !ptr.is_null() {
            unsafe {
                let _ = CString::from_raw(ptr);
            }
        }
    }));
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn luma_tinyasr_transcribe_wav(
    model_dir: *const c_char,
    wav_path: *const c_char,
    language: *const c_char,
    cancel_flag: *const AtomicU32,
    progress_pct: *const AtomicU32,
    out_srt: *mut *mut c_char,
    out_err: *mut *mut c_char,
) -> i32 {
    let res = catch_unwind(AssertUnwindSafe(|| -> i32 {
        unsafe {
            if !out_srt.is_null() {
                *out_srt = std::ptr::null_mut();
            }
            if !out_err.is_null() {
                *out_err = std::ptr::null_mut();
            }
            set_progress(progress_pct, 0);
            if is_cancelled(cancel_flag) {
                write_out_cstr(out_err, "Cancelled");
                return RC_CANCELLED;
            }
        }

        let model_dir_s = match unsafe { cstr_arg(model_dir, "model_dir") } {
            Ok(s) => s,
            Err(e) => {
                unsafe { write_out_cstr(out_err, &e) };
                return RC_ERR;
            }
        };
        let wav_path_s = match unsafe { cstr_arg(wav_path, "wav_path") } {
            Ok(s) => s,
            Err(e) => {
                unsafe { write_out_cstr(out_err, &e) };
                return RC_ERR;
            }
        };
        let lang_opt = if language.is_null() {
            None
        } else {
            match unsafe { CStr::from_ptr(language) }.to_str() {
                Ok(s) => Some(s),
                Err(_) => {
                    unsafe { write_out_cstr(out_err, "invalid UTF-8 for language") };
                    return RC_ERR;
                }
            }
        };

        let (model_path, vad_path) = match resolve_model_paths(Path::new(model_dir_s), lang_opt) {
            Ok(p) => p,
            Err(e) => {
                unsafe { write_out_cstr(out_err, &e) };
                return RC_ERR;
            }
        };

        let wav_bytes = match fs::read(wav_path_s) {
            Ok(b) => b,
            Err(e) => {
                unsafe {
                    write_out_cstr(out_err, &format!("failed to read WAV {wav_path_s}: {e}"))
                };
                return RC_ERR;
            }
        };
        let pcm = match read_wav_16k_mono(&wav_bytes) {
            Ok(p) => p,
            Err(e) => {
                unsafe { write_out_cstr(out_err, &e) };
                return RC_ERR;
            }
        };

        if unsafe { is_cancelled(cancel_flag) } {
            unsafe { write_out_cstr(out_err, "Cancelled") };
            return RC_CANCELLED;
        }

        let models = match get_or_load_models(&model_path, &vad_path) {
            Ok(m) => m,
            Err(e) => {
                unsafe { write_out_cstr(out_err, &e) };
                return RC_ERR;
            }
        };

        if unsafe { is_cancelled(cancel_flag) } {
            unsafe { write_out_cstr(out_err, "Cancelled") };
            return RC_CANCELLED;
        }

        let available_langs: Vec<String> = models.langs().into_iter().map(|s| s.to_string()).collect();
        let chosen_lang = match lang_opt.map(str::trim) {
            Some(l) if !l.is_empty() && !l.eq_ignore_ascii_case("auto") => {
                normalize_lang_for_tinyasr(l)
            }
            _ => match available_langs.first() {
                Some(l) => l.clone(),
                None => {
                    unsafe { write_out_cstr(out_err, "TinyASR model exposes no languages") };
                    return RC_ERR;
                }
            },
        };

        let mut tr = match Transcription::new(&models, &chosen_lang, DEFAULT_BEAM) {
            Ok(t) => t,
            Err(e) => {
                unsafe { write_out_cstr(out_err, &e) };
                return RC_ERR;
            }
        };

        let mut segments: Vec<Segment> = Vec::new();
        let chunk_size = SAMPLE_RATE as usize;
        let total_chunks = pcm.len().div_ceil(chunk_size).max(1);
        for (idx, chunk) in pcm.chunks(chunk_size).enumerate() {
            if unsafe { is_cancelled(cancel_flag) } {
                unsafe { write_out_cstr(out_err, "Cancelled") };
                return RC_CANCELLED;
            }
            tr.push(chunk);
            while let Some(words) = tr.next() {
                if let Some(seg) = words_to_segment(words) {
                    segments.push(seg);
                }
            }
            let pct = (((idx + 1) * 95) / total_chunks) as u32;
            unsafe { set_progress(progress_pct, pct) };
        }

        if unsafe { is_cancelled(cancel_flag) } {
            unsafe { write_out_cstr(out_err, "Cancelled") };
            return RC_CANCELLED;
        }

        tr.finish();
        for words in tr {
            if unsafe { is_cancelled(cancel_flag) } {
                unsafe { write_out_cstr(out_err, "Cancelled") };
                return RC_CANCELLED;
            }
            if let Some(seg) = words_to_segment(words) {
                segments.push(seg);
            }
        }

        let srt = render_srt(&segments);
        unsafe {
            set_progress(progress_pct, 100);
            write_out_cstr(out_srt, &srt);
        }
        RC_OK
    }));

    match res {
        Ok(rc) => rc,
        Err(_) => {
            unsafe { write_out_cstr(out_err, "internal panic in luma_tinyasr") };
            RC_ERR
        }
    }
}

// --- Safe atomic-u32 & C-string helpers for Blood FFI (zero std.Unsafe needed) ---

#[unsafe(no_mangle)]
pub extern "C" fn luma_tinyasr_u32_new(initial: u32) -> u64 {
    let b = Box::new(AtomicU32::new(initial));
    Box::into_raw(b) as u64
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn luma_tinyasr_u32_load(ptr: u64) -> u32 {
    if ptr == 0 {
        return 0;
    }
    let a = ptr as *const AtomicU32;
    unsafe { (*a).load(Ordering::Relaxed) }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn luma_tinyasr_u32_store(ptr: u64, val: u32) {
    if ptr == 0 {
        return;
    }
    let a = ptr as *const AtomicU32;
    unsafe { (*a).store(val, Ordering::Relaxed) }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn luma_tinyasr_u32_free(ptr: u64) {
    if ptr == 0 {
        return;
    }
    let a = ptr as *mut AtomicU32;
    unsafe {
        let _ = Box::from_raw(a);
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn luma_tinyasr_str_len(ptr: u64) -> u64 {
    if ptr == 0 {
        return 0;
    }
    let c = ptr as *const c_char;
    unsafe { CStr::from_ptr(c).to_bytes().len() as u64 }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn luma_tinyasr_str_copy(ptr: u64, dst: *mut u8, cap: usize) -> u64 {
    if ptr == 0 || dst.is_null() || cap == 0 {
        return 0;
    }
    let bytes = unsafe { CStr::from_ptr(ptr as *const c_char).to_bytes() };
    let n = bytes.len().min(cap);
    unsafe {
        std::ptr::copy_nonoverlapping(bytes.as_ptr(), dst, n);
    }
    n as u64
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn available_and_cancel_flag() {
        assert_eq!(luma_tinyasr_is_available(), 1);
        let cancel = AtomicU32::new(1);
        let prog = AtomicU32::new(0);
        let dir = CString::new("/nonexistent").unwrap();
        let wav = CString::new("/nonexistent.wav").unwrap();
        let lang = CString::new("en").unwrap();
        let mut out_srt: *mut c_char = std::ptr::null_mut();
        let mut out_err: *mut c_char = std::ptr::null_mut();
        let rc = unsafe {
            luma_tinyasr_transcribe_wav(
                dir.as_ptr(),
                wav.as_ptr(),
                lang.as_ptr(),
                &cancel as *const AtomicU32,
                &prog as *const AtomicU32,
                &mut out_srt,
                &mut out_err,
            )
        };
        assert_eq!(rc, RC_CANCELLED);
        assert!(out_srt.is_null());
        assert!(!out_err.is_null());
        let err_s = unsafe { CStr::from_ptr(out_err).to_string_lossy().into_owned() };
        assert_eq!(err_s, "Cancelled");
        unsafe { luma_tinyasr_free_str(out_err) };
    }

    #[test]
    fn missing_dir_returns_error() {
        let dir = CString::new("/definitely/missing/tinyasr/dir").unwrap();
        let wav = CString::new("/definitely/missing.wav").unwrap();
        let lang = CString::new("zh").unwrap();
        let mut out_srt: *mut c_char = std::ptr::null_mut();
        let mut out_err: *mut c_char = std::ptr::null_mut();
        let rc = unsafe {
            luma_tinyasr_transcribe_wav(
                dir.as_ptr(),
                wav.as_ptr(),
                lang.as_ptr(),
                std::ptr::null(),
                std::ptr::null(),
                &mut out_srt,
                &mut out_err,
            )
        };
        assert_eq!(rc, RC_ERR);
        assert!(out_srt.is_null());
        assert!(!out_err.is_null());
        unsafe { luma_tinyasr_free_str(out_err) };
    }
}
