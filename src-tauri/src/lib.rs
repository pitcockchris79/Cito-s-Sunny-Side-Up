use std::net::{SocketAddr, TcpStream};
use std::path::PathBuf;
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

          let mut cmd = Command::new("node");
          cmd.arg(&script_path)
            .current_dir(&work_dir)
            .env("NODE_ENV", "production")
            .env("STORAGE_MODE", "local")
            .env("PORT", "3100")
            .env("HOST", "0.0.0.0")
            .env("SQLITE_PATH", work_dir.join("data").join("sunny.db"))
            .stdout(Stdio::null())
            .stderr(Stdio::null());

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
