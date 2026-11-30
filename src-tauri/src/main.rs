// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
  // Linux WebKitGTK fixes:
  // 1. Force dark GTK theme so native <select> popups never render white-on-white.
  // 2. Disable DMA-BUF renderer to prevent Mesa 25/26 libgallium/EGL teardown crashes & blank windows.
  #[cfg(target_os = "linux")]
  {
    std::env::set_var("GTK_THEME", "Adwaita:dark");
    if std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none() {
      std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");
    }
  }
  app_lib::run();
}
