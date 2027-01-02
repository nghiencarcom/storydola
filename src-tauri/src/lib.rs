use serde::Serialize;
use std::env;
#[cfg(not(debug_assertions))]
use std::fs;
#[cfg(not(debug_assertions))]
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command};
#[cfg(not(debug_assertions))]
use std::process::Stdio;
use std::sync::Mutex;
#[cfg(not(debug_assertions))]
use std::thread;
#[cfg(not(debug_assertions))]
use std::time::{Duration, Instant};
use tauri::{Manager, RunEvent};

struct ServerProcess(Mutex<Option<Child>>);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DepInfo {
    id: String,
    label: String,
    required: bool,
    ok: bool,
    version: String,
    path: String,
    can_auto_install: bool,
    download_url: String,
}

fn find_bin_on_system(name: &str) -> Option<PathBuf> {
    let exe_name = if cfg!(windows) {
        format!("{name}.exe")
    } else {
        name.to_string()
    };
    let mut dirs = Vec::new();
    if let Ok(path_var) = env::var("PATH") {
        let sep = if cfg!(windows) { ';' } else { ':' };
        dirs.extend(path_var.split(sep).filter(|s| !s.is_empty()).map(PathBuf::from));
    }
    #[cfg(not(windows))]
    {
        if let Ok(home) = env::var("HOME") {
            dirs.push(PathBuf::from(format!("{home}/.local/bin")));
            dirs.push(PathBuf::from(format!("{home}/.volta/bin")));
        }
        dirs.push(PathBuf::from("/opt/homebrew/bin"));
        dirs.push(PathBuf::from("/usr/local/bin"));
        dirs.push(PathBuf::from("/usr/bin"));
    }
    #[cfg(windows)]
    {
        dirs.push(PathBuf::from(r"C:\Program Files\nodejs"));
    }
    dirs.into_iter().map(|d| d.join(&exe_name)).find(|p| p.exists())
}

fn run_first_line(bin: &Path, args: &[&str]) -> String {
    Command::new(bin)
        .args(args)
        .output()
        .ok()
        .filter(|o| o.status.success())
        .and_then(|o| String::from_utf8(o.stdout).ok())
        .and_then(|s| s.lines().next().map(|l| l.trim().chars().take(64).collect()))
        .unwrap_or_default()
}

#[tauri::command]
fn check_system_dependencies() -> Vec<DepInfo> {
    let has_brew = !cfg!(windows) && find_bin_on_system("brew").is_some();
    let has_winget = cfg!(windows) && find_bin_on_system("winget").is_some();
    let can_pkg = has_brew || has_winget;

    let node = find_bin_on_system("node");
    let ffmpeg = find_bin_on_system("ffmpeg");
    let ffprobe = find_bin_on_system("ffprobe");

    let mut blender = find_bin_on_system("blender");
    if blender.is_none() && cfg!(target_os = "macos") {
        let p = PathBuf::from("/Applications/Blender.app/Contents/MacOS/Blender");
        if p.exists() {
            blender = Some(p);
        }
    }

    let mut chrome = find_bin_on_system("google-chrome");
    if chrome.is_none() && cfg!(target_os = "macos") {
        let p = PathBuf::from("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome");
        if p.exists() {
            chrome = Some(p);
        }
    }

    let rust_audio = env::current_exe().ok().and_then(|p| {
        let name = if cfg!(windows) { "storyai-audio.exe" } else { "storyai-audio" };
        p.parent().map(|dir| dir.join(name)).filter(|c| c.exists())
    });

    vec![
        DepInfo {
            id: "nodejs".into(),
            label: "Node.js".into(),
            required: true,
            ok: node.is_some(),
            version: node.as_deref().map(|p| run_first_line(p, &["-v"])).unwrap_or_default(),
            path: node.map(|p| p.to_string_lossy().to_string()).unwrap_or_default(),
            can_auto_install: can_pkg,
            download_url: "https://nodejs.org/".into(),
        },
        DepInfo {
            id: "ffmpeg".into(),
            label: "FFmpeg".into(),
            required: true,
            ok: ffmpeg.is_some(),
            version: ffmpeg.as_deref().map(|p| run_first_line(p, &["-version"])).unwrap_or_default(),
            path: ffmpeg.map(|p| p.to_string_lossy().to_string()).unwrap_or_default(),
            can_auto_install: can_pkg,
            download_url: "https://ffmpeg.org/download.html".into(),
        },
        DepInfo {
            id: "ffprobe".into(),
            label: "FFprobe".into(),
            required: true,
            ok: ffprobe.is_some(),
            version: ffprobe.as_deref().map(|p| run_first_line(p, &["-version"])).unwrap_or_default(),
            path: ffprobe.map(|p| p.to_string_lossy().to_string()).unwrap_or_default(),
            can_auto_install: can_pkg,
            download_url: "https://ffmpeg.org/download.html".into(),
        },
        DepInfo {
            id: "blender".into(),
            label: "Blender 3D".into(),
            required: false,
            ok: blender.is_some(),
            version: blender.as_deref().map(|p| run_first_line(p, &["--version"])).unwrap_or_default(),
            path: blender.map(|p| p.to_string_lossy().to_string()).unwrap_or_default(),
            can_auto_install: cfg!(target_os = "macos") || has_winget,
            download_url: "https://www.blender.org/download/".into(),
        },
        DepInfo {
            id: "chrome".into(),
            label: "Chrome / Chromium".into(),
            required: true,
            ok: chrome.is_some(),
            version: if chrome.is_some() { "OK".into() } else { "".into() },
            path: chrome.map(|p| p.to_string_lossy().to_string()).unwrap_or_default(),
            can_auto_install: true,
            download_url: "https://www.google.com/chrome/".into(),
        },
        DepInfo {
            id: "rust_audio".into(),
            label: "Rust Audio Engine".into(),
            required: false,
            ok: rust_audio.is_some(),
            version: if rust_audio.is_some() { "storyai-audio".into() } else { "".into() },
            path: rust_audio.map(|p| p.to_string_lossy().to_string()).unwrap_or_default(),
            can_auto_install: false,
            download_url: "https://rustup.rs/".into(),
        },
    ]
}

#[cfg(not(debug_assertions))]
fn pick_server_port() -> u16 {
    // Prefer fixed port 3012 so Codex / Claude / Antigravity MCP configs connect directly to the app.
    if TcpListener::bind("127.0.0.1:3012").is_ok() {
        return 3012;
    }
    TcpListener::bind("127.0.0.1:0")
        .and_then(|l| l.local_addr())
        .map(|a| a.port())
        .unwrap_or(3012)
}

#[cfg(not(debug_assertions))]
fn find_existing(candidates: &[PathBuf]) -> Option<PathBuf> {
    candidates.iter().find(|p| p.exists()).cloned()
}

#[cfg(not(debug_assertions))]
fn bin_name(base: &str) -> String {
    if cfg!(windows) {
        format!("{base}.exe")
    } else {
        base.to_string()
    }
}

#[cfg(not(debug_assertions))]
fn resolve_server_root(resource_dir: &Path) -> PathBuf {
    let candidates = [
        resource_dir.join("resources").join("server"),
        resource_dir.join("server"),
    ];
    find_existing(&candidates).unwrap_or_else(|| resource_dir.join("resources").join("server"))
}

#[cfg(not(debug_assertions))]
fn resolve_bin_dir(resource_dir: &Path) -> PathBuf {
    let candidates = [
        resource_dir.join("resources").join("bin"),
        resource_dir.join("bin"),
    ];
    find_existing(&candidates).unwrap_or_else(|| resource_dir.join("resources").join("bin"))
}

#[cfg(not(debug_assertions))]
fn wait_for_port(port: u16, timeout: Duration) -> bool {
    let start = Instant::now();
    let addr = format!("127.0.0.1:{port}");
    while start.elapsed() < timeout {
        if TcpStream::connect(&addr).is_ok() {
            return true;
        }
        thread::sleep(Duration::from_millis(120));
    }
    false
}

#[cfg(not(debug_assertions))]
fn resolve_node_bin(exe_dir: &Path) -> Option<PathBuf> {
    let exe_candidates = [
        exe_dir.join(bin_name("storyai-node")),
        exe_dir.join(bin_name("node")),
    ];
    if let Some(found) = find_existing(&exe_candidates) {
        return Some(found);
    }

    let node_file = bin_name("node");
    if let Ok(path_var) = env::var("PATH") {
        let sep = if cfg!(windows) { ';' } else { ':' };
        for dir in path_var.split(sep).filter(|s| !s.is_empty()) {
            let cand = Path::new(dir).join(&node_file);
            if cand.exists() {
                return Some(cand);
            }
        }
    }

    #[cfg(windows)]
    {
        let mut win_candidates = vec![PathBuf::from(r"C:\Program Files\nodejs\node.exe")];
        if let Ok(local) = env::var("LOCALAPPDATA") {
            win_candidates.push(Path::new(&local).join("Programs").join("nodejs").join("node.exe"));
        }
        if let Ok(profile) = env::var("USERPROFILE") {
            win_candidates.push(Path::new(&profile).join(".volta").join("bin").join("node.exe"));
        }
        if let Some(found) = find_existing(&win_candidates) {
            return Some(found);
        }
    }

    #[cfg(not(windows))]
    {
        let mut unix_candidates = vec![
            PathBuf::from("/opt/homebrew/bin/node"),
            PathBuf::from("/usr/local/bin/node"),
            PathBuf::from("/usr/bin/node"),
        ];
        if let Ok(home) = env::var("HOME") {
            let home_path = Path::new(&home);
            unix_candidates.push(home_path.join(".local").join("bin").join("node"));
            unix_candidates.push(home_path.join(".volta").join("bin").join("node"));
            unix_candidates.push(home_path.join(".asdf").join("shims").join("node"));
            let nvm_dir = home_path.join(".nvm").join("versions").join("node");
            if let Ok(entries) = fs::read_dir(nvm_dir) {
                let mut versions: Vec<PathBuf> = entries
                    .filter_map(|e| e.ok().map(|entry| entry.path().join("bin").join("node")))
                    .filter(|p| p.exists())
                    .collect();
                versions.sort();
                if let Some(latest) = versions.pop() {
                    unix_candidates.insert(0, latest);
                }
            }
        }
        if let Some(found) = find_existing(&unix_candidates) {
            return Some(found);
        }
    }

    None
}

#[cfg(not(debug_assertions))]
fn ensure_desktop_env(app_data_root: &Path, server_root: &Path, node_bin: &Path) {
    let env_path = app_data_root.join(".env");
    let has_existing = env_path.exists();
    let existing = fs::read_to_string(&env_path)
        .or_else(|_| fs::read_to_string(server_root.join(".env.example")))
        .unwrap_or_default();

    let has_valid_key = existing.lines().any(|raw_line| {
        let trimmed = raw_line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            return false;
        }
        let line = trimmed.strip_prefix("export ").map(str::trim).unwrap_or(trimmed);
        let Some((k, v)) = line.split_once('=') else {
            return false;
        };
        let key = k.trim();
        if key != "SEEDANCE_CREDENTIALS_ENCRYPTION_KEY" && key != "STORYAI_CREDENTIALS_ENCRYPTION_KEY" {
            return false;
        }
        let mut val = v.trim();
        if val.len() >= 2
            && ((val.starts_with('"') && val.ends_with('"'))
                || (val.starts_with('\'') && val.ends_with('\'')))
        {
            val = &val[1..val.len() - 1];
        }
        val.len() >= 32 && val != "GENERATE_ON_FIRST_START"
    });

    if has_existing && has_valid_key {
        return;
    }

    let mut key_cmd = Command::new(node_bin);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        key_cmd.creation_flags(0x0800_0000);
    }
    let generated_key = key_cmd
        .args(["-e", "process.stdout.write(require('node:crypto').randomBytes(32).toString('hex'))"])
        .output()
        .ok()
        .filter(|o| o.status.success())
        .and_then(|o| String::from_utf8(o.stdout).ok())
        .map(|s| s.trim().to_string())
        .filter(|s| s.len() == 64);

    let Some(key) = generated_key else {
        return;
    };

    let mut lines: Vec<String> = existing.lines().map(|l| l.to_string()).collect();
    let mut replaced = false;
    for line in &mut lines {
        let trimmed = line.trim();
        if trimmed.starts_with("SEEDANCE_CREDENTIALS_ENCRYPTION_KEY=") {
            *line = format!("SEEDANCE_CREDENTIALS_ENCRYPTION_KEY={key}");
            replaced = true;
            break;
        }
    }
    if !replaced {
        lines.push(format!("SEEDANCE_CREDENTIALS_ENCRYPTION_KEY={key}"));
    }
    let nl = if cfg!(windows) { "\r\n" } else { "\n" };
    let _ = fs::create_dir_all(app_data_root);
    let _ = fs::write(&env_path, format!("{}{nl}", lines.join(nl)));
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if let Ok(meta) = fs::metadata(&env_path) {
            let mut perms = meta.permissions();
            perms.set_mode(0o600);
            let _ = fs::set_permissions(&env_path, perms);
        }
    }
}

#[cfg(not(debug_assertions))]
fn load_dotenv_into_cmd(env_path: &Path, cmd: &mut Command) {
    let Ok(content) = fs::read_to_string(env_path) else {
        return;
    };
    const MANAGED_KEYS: &[&str] = &[
        "PORT",
        "HOSTNAME",
        "NODE_ENV",
        "STORYAI_DATA_DIR",
        "STORYAI_PROJECT_ROOT",
        "STORYAI_AUDIO_BIN",
        "PATH",
        "FONTCONFIG_FILE",
    ];
    for raw_line in content.lines() {
        let trimmed = raw_line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        let line = trimmed.strip_prefix("export ").map(str::trim).unwrap_or(trimmed);
        let Some((raw_key, raw_val)) = line.split_once('=') else {
            continue;
        };
        let key = raw_key.trim();
        if key.is_empty()
            || MANAGED_KEYS.contains(&key)
            || !key.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
        {
            continue;
        }
        let mut val = raw_val.trim();
        if val.len() >= 2
            && ((val.starts_with('"') && val.ends_with('"'))
                || (val.starts_with('\'') && val.ends_with('\'')))
        {
            val = &val[1..val.len() - 1];
        }
        cmd.env(key, val);
    }
}

#[cfg(not(debug_assertions))]
fn normalize_path(p: PathBuf) -> PathBuf {
    #[cfg(windows)]
    {
        let s = p.to_string_lossy();
        if let Some(rest) = s.strip_prefix(r"\\?\UNC\") {
            return PathBuf::from(format!(r"\\{rest}"));
        }
        if let Some(rest) = s.strip_prefix(r"\\?\") {
            return PathBuf::from(rest);
        }
    }
    p
}

#[cfg(not(debug_assertions))]
fn render_error_html(title: &str, body: &str) -> String {
    let safe_title = title
        .replace('\\', "\\\\")
        .replace('\'', "\\'")
        .replace('\n', " ");
    let safe_body = body
        .replace('\\', "\\\\")
        .replace('\'', "\\'")
        .replace('\r', "")
        .replace('\n', "\\n");
    format!(
        "document.body.innerHTML='<main style=\"min-height:100vh;display:grid;place-items:center;padding:24px;background:#f4f6fa;color:#0f172a;font-family:system-ui,-apple-system,sans-serif\"><section style=\"max-width:560px;width:100%;padding:28px;border-radius:16px;background:#fff;border:1px solid rgba(15,23,42,.12);box-shadow:0 12px 32px rgba(15,23,42,.08)\"><h1 style=\"margin:0 0 10px;font-size:19px;font-weight:700\">{safe_title}</h1><p style=\"margin:0 0 18px;font-size:13.5px;line-height:1.55;color:#475569;white-space:pre-wrap;word-break:break-word\">{safe_body}</p><div style=\"display:flex;gap:10px;flex-wrap:wrap\"><a href=\"https://nodejs.org/\" target=\"_blank\" style=\"padding:9px 16px;border-radius:9px;background:#4f46e5;color:#fff;font-size:13.5px;font-weight:600;text-decoration:none\">Tải Node.js</a><button onclick=\"location.reload()\" style=\"padding:9px 16px;border-radius:9px;border:1px solid rgba(15,23,42,.18);background:#fff;color:#0f172a;font-size:13.5px;font-weight:600;cursor:pointer\">Thử lại</button></div></section></main>';",
    )
}

#[cfg(not(debug_assertions))]
fn spawn_local_server(app: &tauri::App) -> Result<(u16, Child, PathBuf), String> {
    let exe_dir = normalize_path(
        env::current_exe()
            .map_err(|e| format!("current_exe failed: {e}"))?
            .parent()
            .ok_or("Missing executable parent dir")?
            .to_path_buf(),
    );

    let resource_dir = normalize_path(
        app.path()
            .resource_dir()
            .map_err(|e| format!("resource_dir failed: {e}"))?,
    );

    let server_root = normalize_path(resolve_server_root(&resource_dir));
    let server_js = normalize_path(server_root.join("server.js"));
    if !server_js.exists() {
        return Err(format!("Bundled server not found at {}", server_js.display()));
    }

    let node_bin = normalize_path(resolve_node_bin(&exe_dir).ok_or_else(|| "NODE_NOT_FOUND".to_string())?);

    let audio_bin = find_existing(&[exe_dir.join(bin_name("storyai-audio"))]).map(normalize_path);
    let bundled_bin_dir = normalize_path(resolve_bin_dir(&resource_dir));

    // Persistent data dir outside app bundle so DMG/EXE updates never delete user projects/keys
    let app_data_root = normalize_path(
        app.path()
            .app_data_dir()
            .map_err(|e| format!("app_data_dir failed: {e}"))?,
    );
    let data_dir = normalize_path(app_data_root.join("data"));
    fs::create_dir_all(&data_dir).map_err(|e| format!("create data dir failed: {e}"))?;
    let server_log_path = app_data_root.join("server.log");

    let port = pick_server_port();
    let mut path_entries = Vec::new();
    if bundled_bin_dir.exists() {
        path_entries.push(bundled_bin_dir.to_string_lossy().to_string());
    }
    #[cfg(not(windows))]
    {
        if let Ok(home) = env::var("HOME") {
            path_entries.push(format!("{home}/.local/bin"));
            path_entries.push(format!("{home}/.volta/bin"));
        }
        path_entries.push("/opt/homebrew/bin".to_string());
        path_entries.push("/usr/local/bin".to_string());
    }
    if let Some(node_dir) = node_bin.parent() {
        path_entries.push(node_dir.to_string_lossy().to_string());
    }
    if let Ok(existing_path) = env::var("PATH") {
        path_entries.push(existing_path);
    }
    let sep = if cfg!(windows) { ";" } else { ":" };
    let merged_path = path_entries.join(sep);

    let (stdout_cfg, stderr_cfg) = match fs::File::create(&server_log_path) {
        Ok(file) => {
            let err_file = file.try_clone().map(Stdio::from).unwrap_or_else(|_| Stdio::null());
            (Stdio::from(file), err_file)
        }
        Err(_) => (Stdio::null(), Stdio::null()),
    };

    let mut cmd = Command::new(&node_bin);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    // Ensure fresh desktop installs have a per-machine encryption key in app_data_root/.env.
    ensure_desktop_env(&app_data_root, &server_root, &node_bin);
    // Load migrated/generated user .env (encryption keys, API keys) first so Tauri-managed vars always win.
    load_dotenv_into_cmd(&app_data_root.join(".env"), &mut cmd);
    cmd.arg(&server_js)
        .current_dir(&server_root)
        .env("PORT", port.to_string())
        .env("HOSTNAME", "127.0.0.1")
        .env("NODE_ENV", "production")
        .env("STORYAI_DATA_DIR", &data_dir)
        .env("STORYAI_PROJECT_ROOT", &server_root)
        .env("PATH", merged_path)
        .stdin(Stdio::null())
        .stdout(stdout_cfg)
        .stderr(stderr_cfg);

    if let Some(ab) = audio_bin {
        cmd.env("STORYAI_AUDIO_BIN", ab);
    }
    let font_conf = server_root.join("assets").join("fonts").join("fonts.conf");
    if !cfg!(windows) && font_conf.exists() {
        cmd.env("FONTCONFIG_FILE", font_conf);
    }

    let child = cmd
        .spawn()
        .map_err(|e| format!("Failed to spawn local server ({}): {e}", node_bin.display()))?;

    Ok((port, child, server_log_path))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .manage(ServerProcess(Mutex::new(None)))
        .invoke_handler(tauri::generate_handler![check_system_dependencies])
        .setup(|app| {
            // In debug builds (`tauri dev`), connect directly to devUrl (http://localhost:3012)
            // so UI changes hot-reload without spawning a second bundled server.
            #[cfg(not(debug_assertions))]
            {
                let mut started_port = 3012u16;
                match spawn_local_server(app) {
                    Ok((port, child, server_log_path)) => {
                        started_port = port;
                        if let Ok(mut guard) = app.state::<ServerProcess>().0.lock() {
                            *guard = Some(child);
                        }
                        let handle = app.handle().clone();
                        thread::spawn(move || {
                            if wait_for_port(started_port, Duration::from_secs(30)) {
                                if let Some(win) = handle.get_webview_window("main") {
                                    let url = format!("http://127.0.0.1:{started_port}/");
                                    let _ = win.navigate(url.parse().unwrap());
                                }
                            } else {
                                eprintln!("[StoryAI] Local server did not bind on port {started_port} in time.");
                                let log_tail = fs::read_to_string(&server_log_path)
                                    .ok()
                                    .map(|s| {
                                        let trimmed = s.trim();
                                        let chars: Vec<char> = trimmed.chars().collect();
                                        if chars.len() > 600 {
                                            chars[chars.len() - 600..].iter().collect::<String>()
                                        } else {
                                            trimmed.to_string()
                                        }
                                    })
                                    .filter(|s| !s.is_empty())
                                    .unwrap_or_else(|| format!("Không phản hồi trên cổng {started_port}. Log: {}", server_log_path.display()));
                                if let Some(win) = handle.get_webview_window("main") {
                                    let js = render_error_html("Không khởi động được Mai Video Tool", &log_tail);
                                    let _ = win.eval(&js);
                                }
                            }
                        });
                    }
                    Err(err) => {
                        eprintln!("[StoryAI] Server startup error: {err}");
                        let _ = started_port;
                        let is_missing_node = err.contains("NODE_NOT_FOUND");
                        let title = if is_missing_node {
                            "Cần cài Node.js 22+ LTS"
                        } else {
                            "Không khởi động được Mai Video Tool"
                        };
                        let body = if is_missing_node {
                            "Phiên bản siêu gọn này dùng Node.js cài sẵn trên máy. Vui lòng cài Node.js 22+ LTS từ nodejs.org rồi bấm Thử lại."
                        } else {
                            &err
                        };
                        let js = render_error_html(title, body);
                        let handle = app.handle().clone();
                        thread::spawn(move || {
                            thread::sleep(Duration::from_millis(500));
                            if let Some(win) = handle.get_webview_window("main") {
                                let _ = win.eval(&js);
                            }
                        });
                    }
                }
            }
            #[cfg(debug_assertions)]
            {
                let _ = app;
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building StoryAI desktop app");

    app.run(|app_handle, event| {
        if let RunEvent::Exit = event {
            if let Ok(mut guard) = app_handle.state::<ServerProcess>().0.lock() {
                if let Some(mut child) = guard.take() {
                    let _ = child.kill();
                    let _ = child.wait();
                }
            }
        }
    });
}
