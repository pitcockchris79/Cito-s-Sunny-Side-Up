import React, { useState } from 'react';
import { 
  Wifi, 
  Cpu, 
  Radio, 
  Layers, 
  Database, 
  Cloud, 
  Terminal, 
  FileText, 
  Sun, 
  Zap, 
  CheckCircle2, 
  ArrowRight, 
  X, 
  ExternalLink,
  ShieldAlert,
  Sliders,
  HardDrive
} from 'lucide-react';

interface ConnectionMethodsModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectMethod?: (methodId: string) => void;
  onOpenUsbModal?: () => void;
}

export const ConnectionMethodsModal: React.FC<ConnectionMethodsModalProps> = ({ 
  isOpen, 
  onClose, 
  onSelectMethod,
  onOpenUsbModal
}) => {
  const [selectedCategory, setSelectedCategory] = useState<'all' | 'hardware' | 'network' | 'cloud' | 'manual'>('all');
  const [selectedMethodId, setSelectedMethodId] = useState<string>('modbus-rs485');

  if (!isOpen) return null;

  const connectionMethods = [
    {
      id: 'powmr-usb',
      name: 'PowMr 24V 3000W USB Direct Link',
      category: 'hardware',
      icon: Terminal,
      badge: 'PowMr 80A MPPT',
      badgeColor: 'text-amber-400 bg-amber-500/10 border-amber-500/30',
      summary: 'Direct USB Virtual COM link for PowMr 24VDC 3000W Inverter (80A MPPT, 120VAC).',
      protocols: 'USB CDC-ACM / Modbus RTU & QPIGS (9600 BAUD, 8N1)',
      physicalPins: 'PowMr USB Type-B Port -> USB Cable with Ferrite Choke -> Host PC / ESP32-S3',
      targetHardware: 'PowMr POW-LVM3K-24V / POW-HVM3.2M-24V (24VDC, 3000W, 80A MPPT, 120VAC)',
      latency: '< 25ms direct USB packet transfer',
      description: 'Zero-transceiver direct connection designed specifically for the PowMr 24V 3000W hybrid inverter. Plug a standard USB Type-B cable directly from the PowMr lower communication bay into your PC, laptop, Raspberry Pi, or ESP32-S3 USB Host. An internal Silicon Labs CP2102 / CH340 bridge exposes a Virtual COM port. Polls native registers for 24V battery voltage (27.2V float), 80A MPPT solar charging amps, 3000W 120VAC pure sine wave output, and heatsink temperature.',
      advantages: [
        'Zero external transceiver modules needed (no MAX485 or soldering required)',
        'Direct connection to Windows PC (COM3), Linux/Pi (/dev/ttyUSB0), or ESP32-S3',
        'Direct access to PowMr 80A MPPT charger and 24V battery SoC telemetry',
        'Reads true 120VAC pure sine wave voltage, frequency (60Hz), and watt loads'
      ],
      safetyNotes: 'Strongly recommend an ADuM3160 USB galvanic isolator ($9) between the inverter USB port and your computer to protect against ground loop voltages from 24V battery banks.'
    },
    {
      id: 'modbus-rs485',
      name: 'Modbus RTU over RS-485',
      category: 'hardware',
      icon: Layers,
      badge: 'Industrial Standard',
      badgeColor: 'text-yellow-400 bg-yellow-500/10 border-yellow-500/30',
      summary: 'Industrial 2-wire differential serial bus for commercial and hybrid inverters.',
      protocols: 'Modbus RTU (8N1, 9600 BAUD)',
      physicalPins: 'MAX485: DI(GPIO17), RO(GPIO16), DE+RE(GPIO4), A(+), B(-)',
      targetHardware: 'EPEver Tracer, Growatt, Victron SmartSolar, Deye, MPP Solar, Sungrow',
      latency: '< 50ms per register poll',
      description: 'The highest precision direct-digital connection method. The ESP32 queries the inverter internal microcontroller holding registers (Input registers 0x03/0x04) directly over balanced twisted-pair RS-485 cables up to 1,200 meters. Provides exact factory calibrated voltages, amperages, temperatures, and fault codes without analog noise.',
      advantages: [
        'Zero calibration required (reads native inverter firmware values)',
        'Immune to high-frequency inverter electrical switching noise',
        'Long transmission distances (up to 1,200m / 4,000 ft with 120Ω termination)',
        'Reads multi-string voltages, heat sinks, and battery SoC directly'
      ],
      safetyNotes: 'Use shielded twisted-pair (STP) cable and tie the drain wire to inverter ground. Ensure MAX485 transceiver DE and RE pins are bridged to GPIO4.'
    },
    {
      id: 'analog-i2c',
      name: 'Direct Analog & Non-Invasive Sensor Sampling',
      category: 'hardware',
      icon: Cpu,
      badge: 'Universal Hardware',
      badgeColor: 'text-blue-400 bg-blue-500/10 border-blue-500/30',
      summary: '16-bit ADS1115 ADC with resistive voltage dividers, ACS758 shunt & CT clamps.',
      protocols: 'I2C High-Speed Bus (400 kHz, Address 0x48)',
      physicalPins: 'SDA (GPIO21), SCL (GPIO22), A0 (PV Div), A1 (ACS758), A2 (ZMPT101B), A3 (SCT-013)',
      targetHardware: 'Any solar array (up to 100V DC) & any 120V/240V AC inverter or breaker panel',
      latency: '< 10ms sampling rate (860 samples/sec)',
      description: 'A completely universal, non-invasive sensing architecture suitable for older, DIY, or proprietary inverters that lack a digital serial port. An external 16-bit Texas Instruments ADS1115 ADC samples DC array voltage through a precision 100kΩ/3.3kΩ voltage divider, DC amps via an ACS758 isolated Hall sensor, and AC mains via a clip-on split-core current transformer.',
      advantages: [
        'Works with 100% of solar systems regardless of brand or age',
        'Galvanically isolated current sensors (no cutting into AC lines with CT clamps)',
        'Extremely fast dynamic responsiveness (captures cloud edge surges)',
        'Customizable gain stages via ADS1115 programmable gain amplifier'
      ],
      safetyNotes: 'Mandatory 1A fast-acting fuse on PV positive wire. Resistors must be 1% metal-film to prevent thermal drift.'
    },
    {
      id: 'wifi-sta',
      name: 'Wi-Fi Station (STA) Mode (Home LAN)',
      category: 'network',
      icon: Wifi,
      badge: 'Local Network',
      badgeColor: 'text-emerald-400 bg-emerald-500/10 border-emerald-500/30',
      summary: 'ESP32 connects to local 2.4GHz Wi-Fi router and serves REST JSON telemetry.',
      protocols: 'HTTP 1.1 REST JSON on Port 80 (CORS Enabled)',
      physicalPins: 'Integrated ESP32 PCB Antenna (2.4 GHz 802.11 b/g/n)',
      targetHardware: 'Standard home or workshop Wi-Fi routers (DHCP or static IP assignment)',
      latency: '~15ms over local LAN',
      description: 'The ESP32 joins your existing local network as an IP device (e.g. 192.168.1.145). It runs an ultra-lightweight asynchronous C++ HTTP server that responds to GET /api/telemetry with JSON data. Any computer, tablet, or phone on the same Wi-Fi network can view or poll live energy stats.',
      advantages: [
        'No cables needed between your solar breaker box and computer',
        'Standard JSON payload makes it trivial to integrate with Home Assistant or Grafana',
        'Supports mDNS discovery (access via http://sunnysideup.local/)',
        'Auto-reconnect routines survive router reboots'
      ],
      safetyNotes: 'Ensure your Wi-Fi password is securely flashed. Use static DHCP reservation in your router for consistent IP targeting.'
    },
    {
      id: 'wifi-softap',
      name: 'Wi-Fi SoftAP Mode (Standalone Off-Grid Hotspot)',
      category: 'network',
      icon: Radio,
      badge: 'Isolated Off-Grid',
      badgeColor: 'text-amber-400 bg-amber-500/10 border-amber-500/30',
      summary: 'Microcontroller broadcasts its own private Wi-Fi hotspot without an external router.',
      protocols: 'WPA2 SoftAP with integrated DHCP server (192.168.4.1)',
      physicalPins: 'Internal ESP32 RF subsystem',
      targetHardware: 'Off-grid cabins, mobile RVs, overland rigs, sailboats, remote water pumps',
      latency: '< 5ms direct peer connection',
      description: 'Specially engineered for completely isolated off-grid deployments where no internet, cell tower, or Wi-Fi router exists. The ESP32 spins up its own Wi-Fi network (SSID: Sunny-Side-Up-Core-Gateway). You connect your laptop or smartphone directly to the gateway and open http://192.168.4.1.',
      advantages: [
        'Zero dependency on internet service providers or cell coverage',
        '100% immune to external outages, cyber threats, or cloud downtime',
        'Instant out-of-the-box field deployment anywhere on earth',
        'Built-in captive portal capability'
      ],
      safetyNotes: 'Keep the default Wi-Fi password strong to prevent unauthorized nearby access.'
    },
    {
      id: 'firebase-cloud',
      name: 'Firebase Cloud Inversion (Global Real-time Sync)',
      category: 'cloud',
      icon: Cloud,
      badge: 'Global Remote Access',
      badgeColor: 'text-cyan-400 bg-cyan-500/10 border-cyan-500/30',
      summary: 'Gateway pushes telemetry to Cloud Firestore; client listens via realtime WebSockets.',
      protocols: 'HTTPS / TLS 1.3 Firestore REST / gRPC WebSocket',
      physicalPins: 'ESP32 Wi-Fi + Internet uplink (Broadband / Starlink / 4G LTE)',
      targetHardware: 'Google Cloud Firestore + Firebase Authentication (ai-studio database)',
      latency: '150 - 300ms global synchronization',
      description: 'The premier enterprise architecture for remote solar monitoring. Rather than the web browser polling a local IP (which causes HTTPS mixed-content blocks), the ESP32 gateway pushes readings directly to Google Cloud Firestore every 5 seconds. The Sunny Side Up web app listens to Firestore snapshot changes over secure WebSockets, letting you monitor your solar panels from anywhere in the world on your phone or laptop.',
      advantages: [
        'Completely resolves browser HTTPS Mixed Content security blocks',
        'No router port-forwarding, Dynamic DNS, or static public IPs required',
        'Historical long-term logging with automatic database backup',
        'Secure multi-user authentication with row-level security rules'
      ],
      safetyNotes: 'Secure API tokens in firmware. Firestore rules validate data types, voltages, and user ownership.'
    },
    {
      id: 'tauri-desktop',
      name: 'Tauri Native Desktop IPC Protocol',
      category: 'network',
      icon: Layers,
      badge: 'Zero-Sandbox Desktop',
      badgeColor: 'text-purple-400 bg-purple-500/10 border-purple-500/30',
      summary: 'Native C/Rust desktop shell bypassing browser network security boundaries.',
      protocols: 'tauri:// IPC Bridge with native Rust HTTP client',
      physicalPins: 'Host PC Ethernet or Wi-Fi Network Interface',
      targetHardware: 'Windows 10/11 (.exe / .msi), macOS (.app / .dmg), Linux (.deb / AppImage)',
      latency: '< 2ms internal IPC',
      description: 'When running Sunny Side Up as a compiled native desktop executable using Tauri, the application runs under the tauri:// custom protocol. This grants native operating system networking capabilities, allowing the application to directly send HTTP GET requests to local devices (like http://192.168.1.145) without being blocked by Chrome or Firefox sandboxing.',
      advantages: [
        'Zero browser sandbox restrictions (direct local HTTP access)',
        'Extremely tiny binary (< 15MB compared to 200MB+ for Electron)',
        'Instant desktop icon creation and native OS window borders',
        'Native system tray integration and background monitoring'
      ],
      safetyNotes: 'Run npm run tauri build to compile standalone installer packages.'
    },
    {
      id: 'manual-entry',
      name: 'Digital Operator Entry Form',
      category: 'manual',
      icon: Sliders,
      badge: 'Manual Operator',
      badgeColor: 'text-slate-400 bg-slate-500/10 border-slate-500/30',
      summary: 'Interactive digital meter recording with instant efficiency and loss calculation.',
      protocols: 'Client-side React state + LocalStorage + Firestore Sync',
      physicalPins: 'Handheld multimeter / Inverter front LCD panel readout',
      targetHardware: 'Any solar array, charge controller, or inverter with a physical screen',
      latency: 'Instantaneous UI calculation',
      description: 'Designed for field technicians, periodic maintenance audits, or manual loggers. Enter current DC voltage, DC amperage, AC output voltage, AC output amperage, cell temperature, battery SoC, and environmental conditions. The engine immediately computes DC power, AC power, conversion efficiency percentage, and thermal loss in watts.',
      advantages: [
        'No hardware microcontroller or sensors needed to get started',
        'Permits manual audit verification against automated sensor streams',
        'Supports operator field notes (e.g., "cleaned panels", "grid brownout")',
        'Immediately populates analytics charts and AI diagnostic engine'
      ],
      safetyNotes: 'Always use CAT-III or CAT-IV rated multimeters when measuring high-voltage solar strings.'
    },
    {
      id: 'csv-data',
      name: 'CSV Bulk Telemetry Import & Export',
      category: 'manual',
      icon: FileText,
      badge: 'Data Interchange',
      badgeColor: 'text-blue-400 bg-blue-500/10 border-blue-500/30',
      summary: 'Standard comma-delimited data transfer for SD card loggers and Excel/Python.',
      protocols: 'RFC 4180 CSV standard file format',
      physicalPins: 'MicroSD card breakout on ESP32 SPI bus or USB flash drive',
      targetHardware: 'Desktop files, SD card loggers, Python pandas, Microsoft Excel',
      latency: 'Batch file read/write',
      description: 'Bidirectional CSV telemetry interchange. Export your complete historical generation records to CSV with one click, or import telemetry logs collected from field SD card recorders or third-party solar logging systems.',
      advantages: [
        'Complete data ownership and portability',
        'Seamless integration with scientific data analysis tools',
        'Enables physical offline data logging when no wireless connectivity is available',
        'One-click instant backup and restore'
      ],
      safetyNotes: 'Ensure date stamps follow ISO 8601 formatting for automated sorting.'
    },
    {
      id: 'virtual-diurnal',
      name: 'Simulated Diurnal Telemetry Engine',
      category: 'manual',
      icon: Sun,
      badge: 'Virtual Simulator',
      badgeColor: 'text-yellow-400 bg-yellow-500/10 border-yellow-500/30',
      summary: 'Diurnal solar radiation modeling with atmospheric attenuation & battery dynamics.',
      protocols: 'Internal mathematical physics engine',
      physicalPins: 'Virtual model simulation',
      targetHardware: 'Grid-Tied, Hybrid, and Off-Grid virtual test systems',
      latency: '< 1ms calculation cycle',
      description: 'A sophisticated mathematical simulation engine that generates realistic diurnal solar generation curves. It simulates solar noon peak angles, atmospheric cloud passing attenuation, thermal efficiency derating coefficients, battery state-of-charge curves, and utility grid frequency variations for testing and performance benchmarking.',
      advantages: [
        'Instant test data generation (seed 48 hours of historical curves in 1 click)',
        'Test AI diagnostics and thermal degradation warnings without live hardware',
        'Compare actual physical solar production against mathematical ideal curves',
        'Switch between Grid-Tied, Hybrid, and Off-Grid system models on the fly'
      ],
      safetyNotes: 'Used for benchmarking and verification testing.'
    }
  ];

  const filteredMethods = selectedCategory === 'all' 
    ? connectionMethods 
    : connectionMethods.filter(m => m.category === selectedCategory);

  const selectedMethod = connectionMethods.find(m => m.id === selectedMethodId) || connectionMethods[0];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="bg-[#0F1116] border border-slate-700/80 w-full max-w-5xl max-h-[92vh] flex flex-col shadow-2xl shadow-yellow-500/10">
        
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 p-5 bg-[#14161F] shrink-0">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-yellow-500/10 text-yellow-500 border border-yellow-500/30">
              <Zap size={20} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base font-bold text-white font-mono uppercase tracking-wide">
                  Supported Connection Methods &amp; Topologies
                </h2>
                <span className="bg-yellow-500/10 text-yellow-400 border border-yellow-500/30 text-[9px] font-mono px-2 py-0.5 uppercase tracking-wider font-bold">
                  {connectionMethods.length} Methods Available
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-0.5">
                Physical buses, wireless protocols, cloud telemetry links, and data interchange routes
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="text-slate-400 hover:text-white p-2 hover:bg-slate-800 transition cursor-pointer"
            aria-label="Close"
          >
            <X size={18} />
          </button>
        </div>

        {/* Category Filters */}
        <div className="bg-[#0A0B0E] border-b border-slate-800 px-6 py-2.5 flex items-center gap-2 overflow-x-auto shrink-0">
          <span className="text-[10px] font-mono text-slate-500 uppercase font-bold mr-2">Filter:</span>
          {[
            { id: 'all', label: 'All Methods' },
            { id: 'hardware', label: 'Hardware & Serial (RS-485 / I2C)' },
            { id: 'network', label: 'Wi-Fi & LAN (STA / SoftAP)' },
            { id: 'cloud', label: 'Cloud & Desktop (Firestore / Tauri)' },
            { id: 'manual', label: 'Manual & Files (Form / CSV / Virtual)' }
          ].map(cat => (
            <button
              key={cat.id}
              onClick={() => setSelectedCategory(cat.id as any)}
              className={`px-3 py-1 text-xs font-mono font-bold uppercase transition whitespace-nowrap cursor-pointer ${
                selectedCategory === cat.id
                  ? 'bg-yellow-500 text-slate-950'
                  : 'text-slate-400 hover:text-white hover:bg-slate-800/60'
              }`}
            >
              {cat.label}
            </button>
          ))}
        </div>

        {/* Master / Detail Split View */}
        <div className="flex-1 overflow-hidden grid grid-cols-1 md:grid-cols-12">
          
          {/* Method List Column */}
          <div className="md:col-span-5 border-r border-slate-800 overflow-y-auto p-4 space-y-2 bg-[#0C0E12]">
            {filteredMethods.map((method) => {
              const Icon = method.icon;
              const isSelected = method.id === selectedMethodId;
              return (
                <button
                  key={method.id}
                  onClick={() => setSelectedMethodId(method.id)}
                  className={`w-full text-left p-3.5 border transition cursor-pointer flex items-start gap-3 ${
                    isSelected
                      ? 'bg-[#181B24] border-yellow-500 shadow-md shadow-yellow-500/10'
                      : 'bg-[#12141A] border-slate-800/80 hover:border-slate-700 hover:bg-[#151720]'
                  }`}
                >
                  <div className={`p-2 shrink-0 ${isSelected ? 'bg-yellow-500 text-slate-950' : 'bg-slate-800 text-slate-400'}`}>
                    <Icon size={16} />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-1">
                      <h4 className={`text-xs font-bold font-mono truncate ${isSelected ? 'text-white' : 'text-slate-300'}`}>
                        {method.name}
                      </h4>
                      <span className={`text-[8px] font-mono px-1.5 py-0.5 uppercase tracking-wider font-bold border shrink-0 ${method.badgeColor}`}>
                        {method.badge}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-400 mt-1 line-clamp-2 leading-tight">
                      {method.summary}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Detailed Inspector Column */}
          <div className="md:col-span-7 overflow-y-auto p-6 bg-[#0F1116] space-y-5">
            {selectedMethod && (
              <>
                {/* Method Title Block */}
                <div className="border-b border-slate-800 pb-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className={`text-[10px] font-mono px-2 py-0.5 uppercase tracking-wider font-bold border ${selectedMethod.badgeColor}`}>
                      {selectedMethod.badge}
                    </span>
                    <span className="text-[10px] font-mono text-slate-400">
                      LATENCY: <strong className="text-emerald-400">{selectedMethod.latency}</strong>
                    </span>
                  </div>
                  <h3 className="text-lg font-bold text-white font-mono mt-2 uppercase tracking-wide">
                    {selectedMethod.name}
                  </h3>
                  <p className="text-xs text-slate-300 mt-2 leading-relaxed">
                    {selectedMethod.description}
                  </p>
                </div>

                {/* Key Specifications Grid */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs font-mono">
                  <div className="bg-[#14161F] p-3 border border-slate-800">
                    <span className="text-[10px] text-slate-500 uppercase font-bold block">Protocol / Framing:</span>
                    <span className="text-yellow-400 font-bold mt-1 block">{selectedMethod.protocols}</span>
                  </div>
                  <div className="bg-[#14161F] p-3 border border-slate-800">
                    <span className="text-[10px] text-slate-500 uppercase font-bold block">Physical Hardware Pins:</span>
                    <span className="text-slate-200 mt-1 block truncate" title={selectedMethod.physicalPins}>
                      {selectedMethod.physicalPins}
                    </span>
                  </div>
                  <div className="bg-[#14161F] p-3 border border-slate-800 sm:col-span-2">
                    <span className="text-[10px] text-slate-500 uppercase font-bold block">Compatible Solar / Inverter Target:</span>
                    <span className="text-emerald-400 font-bold mt-1 block">{selectedMethod.targetHardware}</span>
                  </div>
                </div>

                {/* Key Advantages */}
                <div className="space-y-2">
                  <h4 className="text-xs font-bold text-white uppercase font-mono tracking-wider flex items-center gap-2">
                    <CheckCircle2 size={13} className="text-emerald-400" />
                    Key Architectural Strengths:
                  </h4>
                  <ul className="space-y-1.5 pl-2">
                    {selectedMethod.advantages.map((adv, idx) => (
                      <li key={idx} className="text-xs text-slate-300 flex items-start gap-2">
                        <span className="text-yellow-500 font-bold">›</span>
                        <span>{adv}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                {/* Safety & Deployment Advice */}
                <div className="bg-amber-950/20 border border-amber-500/40 p-4 space-y-1 text-xs">
                  <div className="flex items-center gap-2 text-amber-400 font-bold uppercase font-mono">
                    <ShieldAlert size={14} />
                    Deployment &amp; Safety Note
                  </div>
                  <p className="text-slate-300 text-[11px] leading-relaxed">
                    {selectedMethod.safetyNotes}
                  </p>
                </div>

                {/* Action button if method can be selected/viewed */}
                <div className="pt-2 flex flex-wrap justify-end gap-2">
                  {selectedMethod.id === 'powmr-usb' && onOpenUsbModal && (
                    <button
                      onClick={() => {
                        onClose();
                        onOpenUsbModal();
                      }}
                      className="bg-yellow-500 hover:bg-yellow-400 text-slate-950 font-mono font-bold text-xs px-4 py-2 uppercase tracking-wider flex items-center gap-2 cursor-pointer transition shadow-md shadow-yellow-500/20"
                    >
                      <Zap size={13} className="fill-current" />
                      Launch Web Serial Console
                    </button>
                  )}
                  {selectedMethod.category === 'hardware' && (
                    <button
                      onClick={() => {
                        onClose();
                        if (onSelectMethod) onSelectMethod(selectedMethod.id);
                        const el = document.getElementById('hardware-section');
                        if (el) el.scrollIntoView({ behavior: 'smooth' });
                      }}
                      className="bg-[#1A1C20] hover:bg-slate-800 text-slate-200 border border-slate-700 font-mono font-bold text-xs px-4 py-2 uppercase tracking-wider flex items-center gap-2 cursor-pointer transition"
                    >
                      View Pinout Diagram &amp; Firmware
                      <ArrowRight size={13} />
                    </button>
                  )}
                </div>
              </>
            )}
          </div>

        </div>

        {/* Footer */}
        <div className="p-4 border-t border-slate-800 bg-[#14161F] flex items-center justify-between shrink-0">
          <span className="text-[10px] text-slate-500 font-mono uppercase">
            Sunny Side Up · Industrial Telemetry Protocol Engine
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
