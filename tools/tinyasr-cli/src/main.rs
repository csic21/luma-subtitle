use std::env;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process;
use std::thread;

use tinyasr::{DEFAULT_BEAM, Models, SAMPLE_RATE, Transcription, Word};

const VERSION: &str = env!("CARGO_PKG_VERSION");

#[derive(Debug, Default)]
struct Args {
    model: Option<PathBuf>,
    model_dir: Option<PathBuf>,
    vad: Option<PathBuf>,
    input: Option<PathBuf>,
    output: Option<PathBuf>,
    srt: Option<PathBuf>,
    language: Option<String>,
    threads: Option<usize>,
    beam: Option<usize>,
    show_help: bool,
    show_version: bool,
}

#[derive(Debug, Clone, PartialEq)]
struct Segment {
    start_ms: u64,
    end_ms: u64,
    text: String,
    words: Vec<Word>,
}

fn print_help() {
    println!(
        "tinyasr-cli {VERSION} (TinyASR library v{})\n\n\
         USAGE:\n\
           tinyasr-cli --input <16khz_mono.wav> --output <out.json> [OPTIONS]\n\n\
         OPTIONS:\n\
           --model <path>       Path to uncompressed .tzf recognizer model\n\
           --vad <path>         Path to uncompressed silero_vad.onnx model\n\
           --model-dir <dir>    Directory containing TinyASR packs/ and vad/silero_vad.onnx\n\
           --input <wav>        Input 16 kHz mono PCM16 (or float32) WAV file\n\
           --output <json>      Output JSON file path (or '-' for stdout)\n\
           --srt <srt>          Optional output SRT file path\n\
           --language <code>    Language code (e.g. en, zh, ja, ko, fr, de, es, it, pt, yue)\n\
           --threads <n>        Worker threads (default: min(available_parallelism, 8))\n\
           --beam <n>           Beam width for full-context pass (default: {DEFAULT_BEAM})\n\
           -V, --version        Show version\n\
           -h, --help           Show this help",
        tinyasr::version()
    );
}

fn parse_args<I: IntoIterator<Item = String>>(iter: I) -> Result<Args, String> {
    let mut args = Args::default();
    let mut it = iter.into_iter();
    while let Some(flag) = it.next() {
        match flag.as_str() {
            "-h" | "--help" => args.show_help = true,
            "-V" | "--version" => args.show_version = true,
            "--model" | "-m" => {
                let v = it.next().ok_or("missing value for --model")?;
                args.model = Some(PathBuf::from(v));
            }
            "--model-dir" | "-d" => {
                let v = it.next().ok_or("missing value for --model-dir")?;
                args.model_dir = Some(PathBuf::from(v));
            }
            "--vad" => {
                let v = it.next().ok_or("missing value for --vad")?;
                args.vad = Some(PathBuf::from(v));
            }
            "--input" | "-i" => {
                let v = it.next().ok_or("missing value for --input")?;
                args.input = Some(PathBuf::from(v));
            }
            "--output" | "-o" => {
                let v = it.next().ok_or("missing value for --output")?;
                args.output = Some(PathBuf::from(v));
            }
            "--srt" => {
                let v = it.next().ok_or("missing value for --srt")?;
                args.srt = Some(PathBuf::from(v));
            }
            "--language" | "-l" => {
                let v = it.next().ok_or("missing value for --language")?;
                args.language = Some(v);
            }
            "--threads" | "-t" => {
                let v = it.next().ok_or("missing value for --threads")?;
                let n = v.parse::<usize>().map_err(|_| format!("invalid --threads: {v}"))?;
                args.threads = Some(n.max(1));
            }
            "--beam" => {
                let v = it.next().ok_or("missing value for --beam")?;
                let n = v.parse::<usize>().map_err(|_| format!("invalid --beam: {v}"))?;
                args.beam = Some(n.max(1));
            }
            other => return Err(format!("unknown argument: {other}")),
        }
    }
    Ok(args)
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

fn resolve_model_paths(args: &Args) -> Result<(PathBuf, PathBuf), String> {
    let model_path = if let Some(m) = &args.model {
        m.clone()
    } else if let Some(dir) = &args.model_dir {
        let mut candidates: Vec<PathBuf> = Vec::new();
        if let Some(lang) = &args.language {
            if let Some(pack) = pack_id_for_language(lang) {
                candidates.push(dir.join("packs").join(pack).join(format!("{pack}.tzf")));
                candidates.push(dir.join(format!("{pack}.tzf")));
            }
        }
        let chosen = candidates
            .into_iter()
            .find(|p| p.is_file())
            .or_else(|| find_first_tzf(dir));
        chosen.ok_or_else(|| format!("no .tzf model found in model directory: {}", dir.display()))?
    } else {
        return Err("either --model or --model-dir is required".to_string());
    };

    let vad_path = if let Some(v) = &args.vad {
        v.clone()
    } else if let Some(dir) = &args.model_dir {
        let c1 = dir.join("vad").join("silero_vad.onnx");
        let c2 = dir.join("silero_vad.onnx");
        if c1.is_file() {
            c1
        } else if c2.is_file() {
            c2
        } else {
            return Err(format!("silero_vad.onnx not found under {}", dir.display()));
        }
    } else {
        let parent = model_path.parent().unwrap_or_else(|| Path::new("."));
        let c1 = parent.join("silero_vad.onnx");
        let c2 = parent.join("vad").join("silero_vad.onnx");
        let c3 = parent
            .parent()
            .and_then(|p| p.parent())
            .map(|p| p.join("vad").join("silero_vad.onnx"));
        if c1.is_file() {
            c1
        } else if c2.is_file() {
            c2
        } else if let Some(p) = c3.filter(|p| p.is_file()) {
            p
        } else {
            return Err("silero_vad.onnx not found; pass --vad <path> or --model-dir <dir>".to_string());
        }
    };

    Ok((model_path, vad_path))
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

/// Minimal RIFF/WAVE reader supporting 16 kHz mono PCM16 (format 1) and IEEE float32 (format 3).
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
            "expected {SAMPLE_RATE} Hz WAV, got {sample_rate} Hz (extract with ffmpeg -ar 16000 -ac 1)"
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
        words,
    })
}

fn json_escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 2);
    out.push('"');
    for ch in s.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => {
                out.push_str(&format!("\\u{:04x}", c as u32));
            }
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

fn render_json(language: &str, segments: &[Segment]) -> String {
    let mut out = String::new();
    out.push_str("{\"engine\":\"tinyasr\",\"version\":");
    out.push_str(&tinyasr::version().to_string());
    out.push_str(",\"language\":");
    out.push_str(&json_escape(language));
    out.push_str(",\"segments\":[");
    for (i, seg) in segments.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        let start_s = (seg.start_ms as f64) / 1000.0;
        let end_s = (seg.end_ms as f64) / 1000.0;
        out.push_str(&format!(
            "{{\"id\":{},\"start\":{:.3},\"end\":{:.3},\"start_ms\":{},\"end_ms\":{},\"text\":{},\"words\":[",
            i + 1,
            start_s,
            end_s,
            seg.start_ms,
            seg.end_ms,
            json_escape(&seg.text)
        ));
        for (j, w) in seg.words.iter().enumerate() {
            if j > 0 {
                out.push(',');
            }
            out.push_str(&format!(
                "{{\"text\":{},\"start\":{:.3},\"end\":{:.3},\"join\":{}}}",
                json_escape(&w.text),
                w.start.max(0.0),
                w.end.max(0.0),
                w.join
            ));
        }
        out.push_str("]}");
    }
    out.push_str("]}\n");
    out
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

fn run(args: Args) -> Result<(), String> {
    if args.show_help {
        print_help();
        return Ok(());
    }
    if args.show_version {
        println!("tinyasr-cli {VERSION} (tinyasr v{})", tinyasr::version());
        return Ok(());
    }

    let input_path = args
        .input
        .clone()
        .ok_or("missing required --input <wav> argument")?;
    let (model_path, vad_path) = resolve_model_paths(&args)?;

    let wav_bytes = fs::read(&input_path)
        .map_err(|e| format!("failed to read WAV {}: {e}", input_path.display()))?;
    let pcm = read_wav_16k_mono(&wav_bytes)?;

    let mut models = Models::load_file(&model_path, &vad_path).map_err(|e| {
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
    models.set_threads(args.threads.unwrap_or(default_threads));

    let available_langs: Vec<String> = models.langs().into_iter().map(|s| s.to_string()).collect();
    let chosen_lang = match args.language.as_deref().map(str::trim) {
        Some(l) if !l.is_empty() && !l.eq_ignore_ascii_case("auto") => {
            normalize_lang_for_tinyasr(l)
        }
        _ => available_langs
            .first()
            .cloned()
            .ok_or("model exposes no languages")?,
    };

    let beam = args.beam.unwrap_or(DEFAULT_BEAM);
    let mut tr = Transcription::new(&models, &chosen_lang, beam)?;

    let mut segments: Vec<Segment> = Vec::new();
    let chunk_size = SAMPLE_RATE as usize;
    for chunk in pcm.chunks(chunk_size) {
        tr.push(chunk);
        while let Some(words) = tr.next() {
            if let Some(seg) = words_to_segment(words) {
                segments.push(seg);
            }
        }
    }
    tr.finish();
    for words in tr {
        if let Some(seg) = words_to_segment(words) {
            segments.push(seg);
        }
    }

    let json = render_json(&chosen_lang, &segments);
    if let Some(out_path) = &args.output {
        if out_path == Path::new("-") {
            let mut stdout = std::io::stdout().lock();
            stdout
                .write_all(json.as_bytes())
                .map_err(|e| format!("failed to write stdout: {e}"))?;
        } else {
            if let Some(parent) = out_path.parent().filter(|p| !p.as_os_str().is_empty()) {
                fs::create_dir_all(parent)
                    .map_err(|e| format!("failed to create dir {}: {e}", parent.display()))?;
            }
            fs::write(out_path, json.as_bytes())
                .map_err(|e| format!("failed to write {}: {e}", out_path.display()))?;
        }
    } else if args.srt.is_none() {
        let mut stdout = std::io::stdout().lock();
        stdout
            .write_all(json.as_bytes())
            .map_err(|e| format!("failed to write stdout: {e}"))?;
    }

    if let Some(srt_path) = &args.srt {
        if let Some(parent) = srt_path.parent().filter(|p| !p.as_os_str().is_empty()) {
            fs::create_dir_all(parent)
                .map_err(|e| format!("failed to create dir {}: {e}", parent.display()))?;
        }
        let srt = render_srt(&segments);
        fs::write(srt_path, srt.as_bytes())
            .map_err(|e| format!("failed to write {}: {e}", srt_path.display()))?;
    }

    Ok(())
}

fn main() {
    let args = match parse_args(env::args().skip(1)) {
        Ok(a) => a,
        Err(e) => {
            eprintln!("tinyasr-cli error: {e}");
            process::exit(2);
        }
    };
    if let Err(e) = run(args) {
        eprintln!("tinyasr-cli error: {e}");
        process::exit(1);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make_pcm16_wav(sample_rate: u32, channels: u16, samples: &[i16]) -> Vec<u8> {
        let data_len = (samples.len() * 2) as u32;
        let riff_len = 36 + data_len;
        let byte_rate = sample_rate * u32::from(channels) * 2;
        let block_align = channels * 2;
        let mut buf = Vec::new();
        buf.extend_from_slice(b"RIFF");
        buf.extend_from_slice(&riff_len.to_le_bytes());
        buf.extend_from_slice(b"WAVE");
        buf.extend_from_slice(b"fmt ");
        buf.extend_from_slice(&16u32.to_le_bytes());
        buf.extend_from_slice(&1u16.to_le_bytes());
        buf.extend_from_slice(&channels.to_le_bytes());
        buf.extend_from_slice(&sample_rate.to_le_bytes());
        buf.extend_from_slice(&byte_rate.to_le_bytes());
        buf.extend_from_slice(&block_align.to_le_bytes());
        buf.extend_from_slice(&16u16.to_le_bytes());
        buf.extend_from_slice(b"data");
        buf.extend_from_slice(&data_len.to_le_bytes());
        for &s in samples {
            buf.extend_from_slice(&s.to_le_bytes());
        }
        buf
    }

    #[test]
    fn wav_pcm16_decodes_and_rejects_bad_rate() {
        let wav = make_pcm16_wav(16_000, 1, &[0, 16384, -16384]);
        let pcm = read_wav_16k_mono(&wav).unwrap();
        assert_eq!(pcm.len(), 3);
        assert!((pcm[0] - 0.0).abs() < 1e-6);
        assert!((pcm[1] - 0.5).abs() < 1e-4);
        assert!((pcm[2] + 0.5).abs() < 1e-4);

        let bad_rate = make_pcm16_wav(44_100, 1, &[0]);
        assert!(read_wav_16k_mono(&bad_rate).is_err());
    }

    #[test]
    fn words_join_latin_and_cjk_cleanly() {
        let latin = vec![
            Word { text: "Hello".into(), start: 0.5, end: 0.9, join: false },
            Word { text: "world!".into(), start: 0.95, end: 1.4, join: false },
        ];
        let seg = words_to_segment(latin).unwrap();
        assert_eq!(seg.text, "Hello world!");
        assert_eq!(seg.start_ms, 500);
        assert_eq!(seg.end_ms, 1400);

        let cjk = vec![
            Word { text: "你".into(), start: 1.0, end: 1.2, join: true },
            Word { text: "好".into(), start: 1.2, end: 1.5, join: true },
            Word { text: "！".into(), start: 1.5, end: 1.6, join: true },
        ];
        let seg_zh = words_to_segment(cjk).unwrap();
        assert_eq!(seg_zh.text, "你好！");
        assert_eq!(seg_zh.start_ms, 1000);
        assert_eq!(seg_zh.end_ms, 1600);
    }

    #[test]
    fn json_and_srt_rendering() {
        let seg = Segment {
            start_ms: 1250,
            end_ms: 4500,
            text: "Say \"hi\"".into(),
            words: vec![Word { text: "Say".into(), start: 1.25, end: 1.5, join: false }],
        };
        let json = render_json("en", &[seg.clone()]);
        assert!(json.contains("\\\"hi\\\""));
        assert!(json.contains("\"start_ms\":1250"));
        assert!(json.contains("\"end_ms\":4500"));

        let srt = render_srt(&[seg]);
        assert!(srt.contains("00:00:01,250 --> 00:00:04,500"));
        assert!(srt.contains("Say \"hi\""));
    }
}
