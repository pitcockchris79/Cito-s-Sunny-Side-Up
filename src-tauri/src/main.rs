// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
  // Force GTK dark theme on Linux so WebKitGTK native <select> popups never render white-on-white
  #[cfg(target_os = "linux")]
  {
    std::env::set_var("GTK_THEME", "Adwaita:dark");
  }
  app_lib::run();
}
