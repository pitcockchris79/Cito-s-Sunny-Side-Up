use std::net::{SocketAddr, TcpStream};
use std::path::PathBuf;
use std::fs::OpenOptions;
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::Duration;
use tauri::Manager;

struct ServerChild(Mutex<Option<Child>>);

fn port_is_open(port: u16) -> bool {
  let addr = SocketAddr::from(([127, 0, 0, 1], port));
  TcpStream::connect_timeout(&addr, Duration::from_millis(200)).is_ok()
}

fn find_server_script(app: &tauri::App) -> Option<PathBuf> {
  if let Ok(res_dir) = app.path().resource_dir() {
    let candidates = [
      res_dir.join("server.cjs"),
      res_dir.join("dist").join("server.cjs"),
      res_dir.join("_up_").join("dist").join("server.cjs"),
    ];
    for c in candidates {
      if c.exists() {
        return Some(c);
      }
    }
  }
  if let Ok(cwd) = std::env::current_dir() {
    let candidates = [
      cwd.join("dist").join("server.cjs"),
      cwd.join("..").join("dist").join("server.cjs"),
    ];
    for c in candidates {
      if c.exists() {
        return Some(c);
      }
    }
  }
  None
}

/// Desktop launchers (GNOME/KDE menu, AppImage) start apps with a minimal PATH, so a Node installed via
/// nvm / Homebrew / ~/.local is invisible to `Command::new("node")`. Probe the usual places.
fn find_node() -> Option<PathBuf> {
  if let Some(p) = std::env::var_os("SUNNY_NODE") {
    let p = PathBuf::from(p);
    if p.exists() { return Some(p); }
  }
  let mut cands: Vec<PathBuf> = Vec::new();
  if let Some(path) = std::env::var_os("PATH") {
    for dir in std::env::split_paths(&path) { cands.push(dir.join("node")); }
  }
  for fixed in ["/usr/local/bin/node", "/usr/bin/node", "/home/linuxbrew/.linuxbrew/bin/node", "/opt/homebrew/bin/node", "/snap/bin/node"] {
    cands.push(PathBuf::from(fixed));
  }
  if let Some(home) = std::env::var_os("HOME").map(PathBuf::from) {
    cands.push(home.join(".local/bin/node"));
    cands.push(home.join(".volta/bin/node"));
    if let Ok(rd) = std::fs::read_dir(home.join(".nvm/versions/node")) {
      let mut vers: Vec<PathBuf> = rd.flatten().map(|e| e.path().join("bin/node")).collect();
      vers.sort();
      vers.reverse(); // newest-looking directory name first
      cands.extend(vers);
    }
  }
  cands.into_iter().find(|p| p.is_file())
}

const ERROR_PAGE_JS: &str = "document.open();document.write('<body style=\"background:#0a0b0d;color:#e2e8f0;font-family:monospace;padding:32px;line-height:1.6\"><h2 style=\"color:#eab308\">Sunny Side Up could not start its local server</h2><p>The desktop app runs a small Node.js server on port 3100. Needs <b>Node.js</b> (22+ recommended; 18/20 fall back to a slower JSON store).</p><ul><li>Check: <code>node -v</code> (v22+ recommended; v24 is what we test)</li><li>Make sure nothing else is using port 3100: <code>ss -ltnp | grep 3100</code></li><li>Log file: <code>~/.local/share/dev.pitcockchris79.citos-sunny-side-up/server.log</code></li><li>Override the Node binary: launch with <code>SUNNY_NODE=/path/to/node</code></li></ul><p>Then quit and relaunch the app.</p></body>');document.close();";

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  let app = tauri::Builder::default()
    .manage(ServerChild(Mutex::new(None)))
    .setup(|app| {
      if cfg!(debug_assertions) {
        app.handle().plugin(
          tauri_plugin_log::Builder::default()
            .level(log::LevelFilter::Info)
            .build(),
        )?;
      }

      // Auto-start bundled Node backend if port 3100 is not already serving
      if !port_is_open(3100) {
        if let Some(script_path) = find_server_script(app) {
          let work_dir = app
            .path()
            .app_data_dir()
            .unwrap_or_else(|_| script_path.parent().unwrap().to_path_buf());
          let _ = std::fs::create_dir_all(work_dir.join("data"));

          let log_file = OpenOptions::new()
            .create(true)
            .append(true)
            .open(work_dir.join("server.log"))
            .ok();
          let (out, err) = match log_file.and_then(|f| f.try_clone().ok().map(|c| (f, c))) {
            Some((a, b)) => (Stdio::from(a), Stdio::from(b)),
            None => (Stdio::null(), Stdio::null()),
          };

          let node_bin = find_node().unwrap_or_else(|| PathBuf::from("node"));
          let mut cmd = Command::new(node_bin);
          cmd.arg(&script_path)
            .current_dir(&work_dir)
            .env("NODE_ENV", "production")
            .env("STORAGE_MODE", "local")
            .env("PORT", "3100")
            .env("HOST", "0.0.0.0")
            .env("SQLITE_PATH", work_dir.join("data").join("sunny.db"))
            .stdout(out)
            .stderr(err);

          if let Ok(child) = cmd.spawn() {
            if let Ok(mut guard) = app.state::<ServerChild>().0.lock() {
              *guard = Some(child);
            }
            for _ in 0..25 {
              if port_is_open(3100) {
                break;
              }
              std::thread::sleep(Duration::from_millis(200));
            }
          }
        }
      }
      if !port_is_open(3100) {
        // Server never came up (Node missing/too old, port clash, ...): show a readable page instead of
        // WebKit's blank "could not connect" screen.
        if let Some(win) = app.get_webview_window("main") {
          let _ = win.eval(ERROR_PAGE_JS);
        }
      }
      Ok(())
    })
    .build(tauri::generate_context!())
    .expect("error while building tauri application");

  app.run(|app_handle, event| {
    if let tauri::RunEvent::Exit = event {
      if let Ok(mut guard) = app_handle.state::<ServerChild>().0.lock() {
        if let Some(mut child) = guard.take() {
          let _ = child.kill();
          let _ = child.wait();
        }
      }
    }
  });
}
