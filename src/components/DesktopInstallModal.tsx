import React, { useState } from 'react';
import { usePWAInstall } from './usePWAInstall';
import { Download, Monitor, CheckCircle, Smartphone, Terminal, HelpCircle, X, ExternalLink, ShieldCheck, Zap } from 'lucide-react';

interface DesktopInstallModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const DesktopInstallModal: React.FC<DesktopInstallModalProps> = ({ isOpen, onClose }) => {
  const { isInstallable, isInstalled, isIOS, isMac, isWindows, install } = usePWAInstall();
  const [activeTab, setActiveTab] = useState<'chrome-edge' | 'safari-mac' | 'windows-shortcut' | 'tauri'>(
    isMac ? 'safari-mac' : 'chrome-edge'
  );
  const [installStatus, setInstallStatus] = useState<string | null>(null);

  if (!isOpen) return null;

  const handleInstallClick = async () => {
    try {
      const success = await install();
      if (success) {
        setInstallStatus("Application successfully installed to your desktop!");
      }
    } catch (e) {
      console.error("Installation error:", e);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="bg-[#0F1116] border border-slate-700/80 w-full max-w-2xl max-h-[90vh] overflow-y-auto shadow-2xl shadow-yellow-500/10">
        
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 p-5 bg-[#14161F]">
          <div className="flex items-center gap-3">
            <div className="relative">
              <img src="/pwa-192x192.png" alt="Sunny Side Up Logo" className="w-12 h-12 rounded-xl border border-yellow-500/40 shadow-lg shadow-yellow-500/20" />
              <div className="absolute -bottom-1 -right-1 bg-yellow-500 text-slate-950 p-0.5 rounded-full">
                <Monitor size={12} />
              </div>
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base font-bold text-white font-mono uppercase tracking-wide">
                  Install Desktop Application
                </h2>
                <span className="bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 text-[9px] font-mono px-2 py-0.5 uppercase tracking-wider font-bold">
                  PWA + Standalone
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-0.5">
                Run Sunny Side Up as a native windowed app with your custom desktop icon
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="text-slate-400 hover:text-white p-2 hover:bg-slate-800 transition"
            aria-label="Close"
          >
            <X size={18} />
          </button>
        </div>

        {/* Content Body */}
        <div className="p-6 space-y-6">

          {/* Quick Install Banner (If Chromium browser detects 1-click install) */}
          {isInstallable && !isInstalled && (
            <div className="bg-yellow-500/10 border border-yellow-500/40 p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-yellow-400 font-bold text-xs uppercase font-mono tracking-wider">
                  <Zap size={14} className="fill-yellow-400" />
                  Instant 1-Click Desktop Install Detected
                </div>
                <p className="text-xs text-slate-300">
                  Your browser supports instant direct installation. Click below to place an icon on your desktop and taskbar.
                </p>
              </div>
              <button
                onClick={handleInstallClick}
                className="bg-yellow-500 hover:bg-yellow-400 text-slate-950 font-mono font-bold text-xs px-5 py-2.5 uppercase tracking-wider transition flex items-center gap-2 whitespace-nowrap shadow-lg shadow-yellow-500/30 shrink-0 cursor-pointer"
              >
                <Download size={14} />
                Add To Desktop Now
              </button>
            </div>
          )}

          {isInstalled && (
            <div className="bg-emerald-500/10 border border-emerald-500/40 p-4 flex items-center gap-3">
              <CheckCircle size={20} className="text-emerald-400 shrink-0" />
              <div>
                <p className="text-xs font-bold text-emerald-300 uppercase font-mono">
                  Currently Running as Installed Standalone App
                </p>
                <p className="text-[11px] text-slate-300 mt-0.5">
                  You are already enjoying zero-distraction fullscreen telemetry monitoring with offline caching enabled.
                </p>
              </div>
            </div>
          )}

          {installStatus && (
            <div className="bg-emerald-900/30 border border-emerald-500/50 p-3 text-emerald-300 text-xs font-mono">
              {installStatus}
            </div>
          )}

          {/* Step-by-Step Platform Tabs */}
          <div>
            <div className="text-[11px] font-mono text-slate-400 uppercase tracking-wider font-bold mb-3 flex items-center gap-2">
              <HelpCircle size={13} className="text-yellow-500" />
              Select Your Operating System &amp; Method:
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 bg-[#0A0B0E] p-1 border border-slate-800">
              <button
                onClick={() => setActiveTab('chrome-edge')}
                className={`px-3 py-2 text-xs font-mono font-bold uppercase transition flex items-center justify-center gap-1.5 cursor-pointer ${
                  activeTab === 'chrome-edge'
                    ? 'bg-yellow-500 text-slate-950 shadow-md'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <Monitor size={12} />
                Chrome / Edge
              </button>
              <button
                onClick={() => setActiveTab('safari-mac')}
                className={`px-3 py-2 text-xs font-mono font-bold uppercase transition flex items-center justify-center gap-1.5 cursor-pointer ${
                  activeTab === 'safari-mac'
                    ? 'bg-yellow-500 text-slate-950 shadow-md'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <Monitor size={12} />
                macOS Safari
              </button>
              <button
                onClick={() => setActiveTab('windows-shortcut')}
                className={`px-3 py-2 text-xs font-mono font-bold uppercase transition flex items-center justify-center gap-1.5 cursor-pointer ${
                  activeTab === 'windows-shortcut'
                    ? 'bg-yellow-500 text-slate-950 shadow-md'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <Monitor size={12} />
                Windows Manual
              </button>
              <button
                onClick={() => setActiveTab('tauri')}
                className={`px-3 py-2 text-xs font-mono font-bold uppercase transition flex items-center justify-center gap-1.5 cursor-pointer ${
                  activeTab === 'tauri'
                    ? 'bg-yellow-500 text-slate-950 shadow-md'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <Terminal size={12} />
                Tauri .EXE Build
              </button>
            </div>

            {/* Tab 1: Google Chrome / Microsoft Edge (Windows, Mac, Linux, ChromeOS) */}
            {activeTab === 'chrome-edge' && (
              <div className="mt-4 p-5 bg-[#12141A] border border-slate-800 space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold text-white uppercase font-mono flex items-center gap-2">
                    <span className="text-yellow-400 font-bold">Method 1:</span> Browser Address Bar PWA Install (Fastest)
                  </h3>
                  <span className="text-[10px] text-slate-400 font-mono">Windows / Mac / Linux</span>
                </div>
                
                <ol className="text-xs text-slate-300 space-y-3 pl-4 list-decimal marker:text-yellow-500">
                  <li>
                    Look at the right side of your browser's address (URL) bar at the top of this window.
                  </li>
                  <li>
                    In <strong>Google Chrome</strong>: Click the small <strong className="text-yellow-400 font-mono">Install Icon (⊕ or a computer monitor with down arrow)</strong>.
                    <br />
                    In <strong>Microsoft Edge</strong>: Click the <strong className="text-yellow-400 font-mono">App available icon (squares with a +)</strong> in the URL bar.
                  </li>
                  <li>
                    A dialog will appear: <em>"Install Sunny Side Up?"</em>. Click <strong>Install</strong>.
                  </li>
                  <li>
                    Check the box: <strong>"Create Desktop Shortcut"</strong> and <strong>"Pin to Taskbar / Dock"</strong>.
                  </li>
                </ol>

                <div className="bg-[#0A0B0E] p-3 border border-slate-800/80 flex items-start gap-2.5 text-[11px] text-slate-400">
                  <ShieldCheck size={16} className="text-emerald-400 shrink-0 mt-0.5" />
                  <span>
                    <strong>Result:</strong> A golden "Sunny Side Up" desktop shortcut is created. Clicking it launches the telemetry logger in its own distraction-free native desktop window without browser navigation buttons.
                  </span>
                </div>

                <div className="bg-[#0A0B0E] p-3 border border-yellow-500/20 text-[11px] text-slate-300 space-y-1.5">
                  <div className="font-mono font-bold text-yellow-400 uppercase text-[10px]">
                    Linux Desktop Icon (Auto-Starts Local Server)
                  </div>
                  <p className="text-slate-400">
                    If running locally on Linux (Ubuntu/Debian/Kali XFCE), run <code className="text-yellow-300">bash install.sh</code> once. It installs <code className="text-yellow-300">SunnySideUp.desktop</code> on your Desktop &amp; App Menu, auto-starts the backend server on click, and opens Chrome in standalone app window mode.
                  </p>
                </div>
              </div>
            )}

            {/* Tab 2: macOS Safari (Sonoma & newer) */}
            {activeTab === 'safari-mac' && (
              <div className="mt-4 p-5 bg-[#12141A] border border-slate-800 space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold text-white uppercase font-mono flex items-center gap-2">
                    <span className="text-yellow-400 font-bold">macOS Safari:</span> Add to Dock &amp; Desktop
                  </h3>
                  <span className="text-[10px] text-slate-400 font-mono">macOS Sonoma+</span>
                </div>
                
                <ol className="text-xs text-slate-300 space-y-3 pl-4 list-decimal marker:text-yellow-500">
                  <li>
                    Open this app link in <strong>Safari</strong> on your Mac.
                  </li>
                  <li>
                    Click <strong>File</strong> in the top macOS menu bar, then select <strong className="text-yellow-400 font-mono">Add to Dock...</strong>
                    <br />
                    <em>(Or click the Safari Share button and choose "Add to Dock")</em>.
                  </li>
                  <li>
                    Leave the name as <strong>Sunny Side Up</strong> and click <strong>Add</strong>.
                  </li>
                  <li>
                    The app icon appears in your Mac Dock and Applications folder. You can drag it directly from Applications onto your desktop wallpaper.
                  </li>
                </ol>

                <div className="bg-[#0A0B0E] p-3 border border-slate-800/80 text-[11px] text-slate-400">
                  <strong>Notice:</strong> Safari creates a native macOS <code>.app</code> bundle that runs independently in standalone mode with notification badges.
                </div>
              </div>
            )}

            {/* Tab 3: Windows Manual Desktop Shortcut */}
            {activeTab === 'windows-shortcut' && (
              <div className="mt-4 p-5 bg-[#12141A] border border-slate-800 space-y-4">
                <h3 className="text-xs font-bold text-white uppercase font-mono flex items-center gap-2">
                  <span className="text-yellow-400 font-bold">Windows:</span> Standard Browser Shortcut with App Window
                </h3>

                <ol className="text-xs text-slate-300 space-y-3 pl-4 list-decimal marker:text-yellow-500">
                  <li>
                    In Chrome or Edge, click the three-dots menu (<strong className="text-yellow-400 font-mono">⋮</strong> or <strong className="text-yellow-400 font-mono">…</strong>) in the top-right corner.
                  </li>
                  <li>
                    Navigate to:
                    <br />
                    • In Chrome: <strong>Cast, save, and share</strong> ➔ <strong>Install page as app...</strong> (or <strong>Create shortcut...</strong>).
                    <br />
                    • In Edge: <strong>Apps</strong> ➔ <strong>Install this site as an app</strong>.
                  </li>
                  <li>
                    Ensure <strong>"Open as window"</strong> is checked, then click <strong>Create / Install</strong>.
                  </li>
                  <li>
                    The application icon immediately lands on your Windows Desktop and Start Menu.
                  </li>
                </ol>
              </div>
            )}

            {/* Tab 4: Tauri Native Compilation */}
            {activeTab === 'tauri' && (
              <div className="mt-4 p-5 bg-[#12141A] border border-slate-800 space-y-4">
                <h3 className="text-xs font-bold text-white uppercase font-mono flex items-center gap-2">
                  <span className="text-yellow-400 font-bold">Developer Route:</span> Compile Standalone Tauri .EXE / .DMG
                </h3>
                
                <p className="text-xs text-slate-300 leading-relaxed">
                  The repository includes Tauri CLI configuration (<code>@tauri-apps/cli</code>) in <code>package.json</code>. You can build a 100% native Rust-based executable that runs without any web browser installed:
                </p>

                <div className="bg-[#0A0B0E] p-3 border border-slate-800 text-[11px] font-mono text-yellow-300 space-y-1.5 overflow-x-auto">
                  <div className="text-slate-500"># 1. Install Tauri CLI and Rust toolchain</div>
                  <div>cargo --version || curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh</div>
                  <div className="text-slate-500 mt-2"># 2. Build production desktop binary</div>
                  <div>npm run build</div>
                  <div>npm run tauri build</div>
                  <div className="text-slate-500 mt-2"># 3. Output files located at:</div>
                  <div className="text-slate-400">src-tauri/target/release/bundle/msi/SunnySideUp.msi (Windows)</div>
                  <div className="text-slate-400">src-tauri/target/release/bundle/dmg/SunnySideUp.dmg (macOS)</div>
                </div>

                <p className="text-[11px] text-slate-400">
                  <strong>Advantage of Tauri:</strong> Operates under the <code>tauri://</code> protocol, which allows direct un-sandboxed HTTP requests to your ESP32's local home IP address (e.g. <code>http://192.168.1.145/api/telemetry</code>) without browser CORS or Mixed Content blocks.
                </p>
              </div>
            )}

          </div>

          {/* Offline Capabilities Card */}
          <div className="border border-slate-800 bg-[#12141A] p-4 flex items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="p-2.5 bg-yellow-500/10 text-yellow-500 border border-yellow-500/20">
                <CheckCircle size={18} />
              </div>
              <div>
                <h4 className="text-xs font-bold text-white uppercase font-mono">Offline-Ready Architecture</h4>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Service workers cache all application UI bundles, charts, math engines, and AI models for offline field operations.
                </p>
              </div>
            </div>
            <div className="text-[10px] font-mono text-emerald-400 font-bold bg-emerald-500/10 border border-emerald-500/20 px-2 py-1 uppercase whitespace-nowrap">
              CACHED IN BROWSER
            </div>
          </div>

        </div>

        {/* Footer */}
        <div className="p-4 border-t border-slate-800 bg-[#14161F] flex items-center justify-between">
          <span className="text-[10px] text-slate-500 font-mono uppercase">
            Sunny Side Up · Standalone Desktop Engine v2.4
          </span>
          <button
            onClick={onClose}
            className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-white font-mono text-xs font-bold uppercase transition cursor-pointer"
          >
            Close
          </button>
        </div>

      </div>
    </div>
  );
};
