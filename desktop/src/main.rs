//! Shapes as a desktop app: one window (WebView2, which Windows already has) around the local viewer server.
//!
//! Layout of the app folder (made by desktop/build.ps1):
//!   Shapes.exe            this program
//!   runtime/node.exe      runs the server
//!   app/                  viewer, lib, library, node_modules and projects/ (the user's work)
//!   data/                 claude/ (the app's own Claude login), webview/, window.txt, server.log
//!
//! The server only listens on 127.0.0.1. It is tied to this process twice: it ends when its stdin closes, and it sits in
//! a job object, so nothing it started (Claude, the slicer) outlives the window, even if this program crashes.
#![windows_subsystem = "windows"]

use std::{
    collections::VecDeque,
    fs,
    io::{BufRead, BufReader, Write},
    net::TcpListener,
    os::windows::{io::AsRawHandle, process::CommandExt},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tao::{
    dpi::{LogicalSize, PhysicalPosition, PhysicalSize},
    event::{Event, WindowEvent},
    event_loop::{ControlFlow, EventLoopBuilder, EventLoopProxy},
    window::{Icon, WindowBuilder},
};
use windows_sys::Win32::{
    Foundation::{GetLastError, ERROR_ALREADY_EXISTS},
    System::{JobObjects::*, Threading::{CreateMutexW, CREATE_NO_WINDOW}},
    UI::{
        Shell::ShellExecuteW,
        WindowsAndMessaging::{FindWindowW, IsIconic, SetForegroundWindow, ShowWindow, SW_RESTORE, SW_SHOWNORMAL},
    },
};
use wry::{
    MemoryUsageLevel, NewWindowResponse, WebContext, WebViewBuilder, WebViewBuilderExtWindows, WebViewExtWindows,
};

const TITLE: &str = "Shapes Desktop";
// The page keeps its layout per address, so the port should stay the same from run to run: the first free one of these.
const PORTS: std::ops::Range<u16> = 3121..3141;

enum Msg {
    Ready,
    Ended(String),
}

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(Some(0)).collect()
}
fn escape(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;")
}

/// Web pages and mail links open in the user's own browser; nothing else is handed to Windows.
fn open_outside(url: &str) {
    if !["https://", "http://", "mailto:"].iter().any(|p| url.starts_with(p)) {
        return;
    }
    let (op, u) = (wide("open"), wide(url));
    unsafe {
        ShellExecuteW(std::ptr::null_mut(), op.as_ptr(), u.as_ptr(), std::ptr::null(), std::ptr::null(), SW_SHOWNORMAL);
    }
}

/// A second start brings the first window forward instead.
fn already_running(data: &Path) -> bool {
    // one per app folder, so a test copy can run beside the real one
    use std::hash::{DefaultHasher, Hash, Hasher};
    let mut h = DefaultHasher::new();
    data.to_string_lossy().to_lowercase().hash(&mut h);
    let id = h.finish();
    unsafe {
        CreateMutexW(std::ptr::null(), 0, wide(&format!("Local\\ShapesDesktop-{id:x}")).as_ptr());
        if GetLastError() != ERROR_ALREADY_EXISTS {
            return false;
        }
        let w = FindWindowW(std::ptr::null(), wide(TITLE).as_ptr());
        if !w.is_null() {
            if IsIconic(w) != 0 {
                ShowWindow(w, SW_RESTORE);
            }
            SetForegroundWindow(w);
        }
        true
    }
}

/// Everything put in this job ends with this process (Windows closes the handle whatever happens to us).
fn tie_to_us(child: &Child) {
    unsafe {
        let job = CreateJobObjectW(std::ptr::null(), std::ptr::null());
        if job.is_null() {
            return;
        }
        let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
        // Bambu Studio opened from the page may outlive us: programs may leave the job when they ask to
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE | JOB_OBJECT_LIMIT_BREAKAWAY_OK;
        SetInformationJobObject(
            job,
            JobObjectExtendedLimitInformation,
            &info as *const _ as *const _,
            std::mem::size_of_val(&info) as u32,
        );
        AssignProcessToJobObject(job, child.as_raw_handle() as _);
    }
}

fn start_server(root: &Path, data: &Path, port: u16, proxy: EventLoopProxy<Msg>) -> std::io::Result<Child> {
    let node = root.join("runtime").join("node.exe");
    let mut cmd = Command::new(&node);
    // This machine may have its own Claude login, keys and Shapes settings in the environment: none of them are ours.
    for (k, _) in std::env::vars_os() {
        let n = k.to_string_lossy().to_uppercase();
        let ours = ["CLAUDE", "ANTHROPIC_", "GOOGLE_CLIENT", "GEMINI_", "BAMBU_", "SHAPES_", "USER_", "MCP_", "NTFY_", "SMTP_"].iter().any(|p| n.starts_with(p));
        if (ours && n != "BAMBU_STUDIO") || ["NODE_OPTIONS", "APP_PASSWORD", "PUBLIC_URL", "ADMIN_EMAILS", "PORT"].contains(&n.as_str()) {
            cmd.env_remove(k);
        }
    }
    // the chat's `node ...` commands use the same node
    let path = std::env::var_os("PATH").unwrap_or_default();
    let dirs = std::iter::once(root.join("runtime")).chain(std::env::split_paths(&path));
    let claude = data.join("claude");
    fs::create_dir_all(&claude)?;
    cmd.env("PATH", std::env::join_paths(dirs).unwrap_or(path.clone()))
        .env("SHAPES_DESKTOP", "1")
        .env("PORT", port.to_string())
        .env("CLAUDE_CONFIG_DIR", &claude)
        .env("NODE_ENV", "production")
        .args(["--max-semi-space-size=4", "viewer/server.js"])
        .current_dir(root.join("app"))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .creation_flags(CREATE_NO_WINDOW);
    let mut child = cmd.spawn()?;
    tie_to_us(&child);

    let log = Arc::new(Mutex::new(fs::File::create(data.join("server.log"))?));
    let last = Arc::new(Mutex::new(VecDeque::<String>::new()));
    let err = child.stderr.take().unwrap();
    let (l2, t2) = (log.clone(), last.clone());
    let errs = std::thread::spawn(move || pump(err, &l2, &t2, |_| ()));
    let out = child.stdout.take().unwrap();
    std::thread::spawn(move || {
        pump(out, &log, &last, |line| {
            if line.starts_with("viewer at ") {
                let _ = proxy.send_event(Msg::Ready);
            }
        });
        let _ = errs.join();
        let tail = last.lock().unwrap().iter().cloned().collect::<Vec<_>>().join("\n");
        let _ = proxy.send_event(Msg::Ended(tail));
    });
    Ok(child)
}

fn pump(from: impl std::io::Read, log: &Mutex<fs::File>, last: &Mutex<VecDeque<String>>, mut each: impl FnMut(&str)) {
    let mut from = BufReader::new(from);
    let mut raw = Vec::new();
    while matches!(from.read_until(b'\n', &mut raw), Ok(n) if n > 0) {
        let line = String::from_utf8_lossy(&raw).trim_end().to_string();
        raw.clear();
        let _ = writeln!(log.lock().unwrap(), "{line}");
        each(&line);
        let mut t = last.lock().unwrap();
        t.push_back(line);
        if t.len() > 25 {
            t.pop_front();
        }
    }
}

fn page(title: &str, body: &str) -> String {
    format!("<!doctype html><meta charset=utf-8><style>body{{background:#14171b;color:#cfd6df;font:15px system-ui;display:grid;place-content:center;height:100vh;margin:0;text-align:center}}pre{{text-align:left;font:12px Consolas;color:#8f99a6;white-space:pre-wrap;max-width:80vw}}</style><h2>{title}</h2>{body}")
}

/// window.txt: "x y width height maximized", in physical pixels
fn saved_window(f: &Path) -> Option<(i32, i32, u32, u32, bool)> {
    let v: Vec<i64> = fs::read_to_string(f).ok()?.split_whitespace().filter_map(|n| n.parse().ok()).collect();
    (v.len() == 5 && v[2] >= 400 && v[3] >= 300).then(|| (v[0] as i32, v[1] as i32, v[2] as u32, v[3] as u32, v[4] == 1))
}

fn main() {
    let root: PathBuf = std::env::current_exe().ok().and_then(|p| p.parent().map(Path::to_path_buf)).expect("own folder");
    let data = root.join("data");
    let _ = fs::create_dir_all(&data);
    if already_running(&data) {
        return;
    }
    let port = PORTS.clone().find(|p| TcpListener::bind(("127.0.0.1", *p)).is_ok()).unwrap_or(PORTS.start);
    let origin = format!("http://127.0.0.1:{port}");

    let events = EventLoopBuilder::<Msg>::with_user_event().build();
    let icon = Icon::from_rgba(include_bytes!("../icon-64.rgba").to_vec(), 64, 64).ok();
    let place = data.join("window.txt");
    let mut wb = WindowBuilder::new()
        .with_title(TITLE)
        .with_window_icon(icon)
        .with_background_color((20, 23, 27, 255))
        .with_min_inner_size(LogicalSize::new(480.0, 400.0))
        .with_inner_size(LogicalSize::new(1400.0, 900.0));
    let mut normal = None;
    if let Some((x, y, w, h, max)) = saved_window(&place) {
        // only where a screen still is
        let on_screen = events.available_monitors().any(|m| {
            let (p, s) = (m.position(), m.size());
            x + 100 < p.x + s.width as i32 && x + w as i32 > p.x + 100 && y >= p.y - 20 && y + 60 < p.y + s.height as i32
        });
        if on_screen {
            wb = wb.with_position(PhysicalPosition::new(x, y)).with_inner_size(PhysicalSize::new(w, h)).with_maximized(max);
            normal = Some((x, y, w, h));
        }
    }
    let window = wb.build(&events).expect("window");

    let own = format!("{origin}/");
    let own2 = own.clone();
    let mut web = WebContext::new(Some(data.join("webview")));
    let view = WebViewBuilder::new_with_web_context(&mut web)
        .with_background_color((20, 23, 27, 255))
        .with_html(page("Starting Shapes…", ""))
        // no Edge extras running beside the page; no cache of a server on this same disk
        .with_additional_browser_args("--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,Translate,OptimizationHints,MediaRouter,SpareRendererForSitePerProcess --disable-background-networking --disable-component-update --disable-sync --disable-extensions --disk-cache-size=1048576")
        .with_navigation_handler(move |url| {
            // our page, the start page, and the link that opens a project in Bambu Studio
            if url.starts_with(&own) || url.starts_with("about:") || url.starts_with("data:") || url.starts_with("blob:") || url.starts_with("bambustudio:") {
                return true;
            }
            open_outside(&url);
            false
        })
        .with_new_window_req_handler(move |url, _| {
            if url.starts_with(&own2) || url.starts_with("blob:") || url.starts_with("about:") {
                return NewWindowResponse::Allow; // the camera and timelapse pop-outs
            }
            open_outside(&url);
            NewWindowResponse::Deny
        })
        .build(&window);
    let view = match view {
        Ok(v) => v,
        Err(e) => {
            let _ = fs::write(data.join("server.log"), format!("WebView2 did not start: {e}\n"));
            open_outside("https://developer.microsoft.com/microsoft-edge/webview2/");
            return;
        }
    };

    let mut server = match start_server(&root, &data, port, events.create_proxy()) {
        Ok(c) => Some(c),
        Err(e) => {
            let _ = view.load_html(&page("Shapes could not start", &format!("<pre>{}\n{}</pre>", escape(&root.join("runtime\\node.exe").display().to_string()), escape(&e.to_string()))));
            None
        }
    };

    let mut asleep = false;
    events.run(move |event, _, flow| {
        *flow = ControlFlow::Wait;
        let _keep = &web;
        match event {
            Event::UserEvent(Msg::Ready) => {
                let _ = view.load_url(&format!("{origin}/"));
            }
            Event::UserEvent(Msg::Ended(tail)) => {
                let _ = view.load_html(&page("Shapes has stopped", &format!("<p>Close the window and start it again.</p><pre>{}</pre>", escape(&tail))));
            }
            Event::WindowEvent { event: WindowEvent::Resized(_) | WindowEvent::Moved(_), .. } => {
                // minimized: the page stops drawing and WebView2 gives back what memory it can
                let min = window.is_minimized();
                if min != asleep {
                    asleep = min;
                    let _ = view.set_visible(!min);
                    let _ = view.set_memory_usage_level(if min { MemoryUsageLevel::Low } else { MemoryUsageLevel::Normal });
                }
                if !min && !window.is_maximized() {
                    if let Ok(p) = window.outer_position() {
                        let s = window.inner_size();
                        normal = Some((p.x, p.y, s.width, s.height));
                    }
                }
            }
            Event::WindowEvent { event: WindowEvent::CloseRequested, .. } => {
                if let Some((x, y, w, h)) = normal {
                    let _ = fs::write(&place, format!("{x} {y} {w} {h} {}\n", window.is_maximized() as u8));
                }
                window.set_visible(false);
                if let Some(mut c) = server.take() {
                    drop(c.stdin.take()); // the server saves and ends; the job takes whatever is left
                    let t = Instant::now();
                    while t.elapsed() < Duration::from_secs(3) && matches!(c.try_wait(), Ok(None)) {
                        std::thread::sleep(Duration::from_millis(30));
                    }
                }
                *flow = ControlFlow::Exit;
            }
            _ => {}
        }
    });
}
