# PlatformIO pre-build hook: a fresh clone has no include/secrets.h (it is gitignored because it holds
# credentials). Create it from the template so the first build compiles, and tell the user to edit it.
Import("env")  # noqa: F821
import os, shutil

proj = env.subst("$PROJECT_DIR")  # noqa: F821
dst = os.path.join(proj, "include", "secrets.h")
src = os.path.join(proj, "include", "secrets.h.example")
if not os.path.exists(dst) and os.path.exists(src):
    shutil.copyfile(src, dst)
    print("*** Created include/secrets.h from secrets.h.example -- edit WIFI_SSID/WIFI_PASS (and API_TOKEN) before flashing,")
    print("*** or leave them and configure Wi-Fi later at http://192.168.4.1/setup (stored in NVS, survives reflash of same layout).")
