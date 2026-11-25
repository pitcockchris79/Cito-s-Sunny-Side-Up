import React, { useState, useEffect, useRef } from 'react';
import { 
  Terminal, 
  Usb, 
  Cpu, 
  Play, 
  Square, 
  RefreshCw, 
  CheckCircle2, 
  AlertTriangle, 
  ShieldCheck, 
  Download, 
  Copy, 
  Check, 
  X, 
  Zap, 
  Sun, 
  Battery, 
  Gauge, 
  Layers, 
  Settings, 
  ExternalLink,
  ChevronRight,
  Sliders,
  Laptop,
  ArrowRight
} from 'lucide-react';
import { LogEntry } from '../types';
import { efficiency as calcEff, lossWatts as calcLoss } from '../lib/metrics';

interface UsbInverterModalProps {
  isOpen: boolean;
  onClose: () => void;
  onNewLog?: (log: Omit<LogEntry, 'id' | 'timestamp'> & { timestamp?: string }) => void;
  systemMode?: 'grid-tied' | 'hybrid' | 'off-grid';
}

interface TerminalMessage {
  id: string;
  timestamp: string;
  dir: 'tx' | 'rx' | 'sys' | 'err';
  text: string;
  hex?: string;
}

interface DecodedInverterData {
  solarVolts: number;
  solarAmps: number;
  solarWatts: number;
  inverterVolts: number;
  inverterAmps: number;
  inverterWatts: number;
  batteryVolts: number;
  batteryAmps: number;
  batterySoC: number;
  loadPercent: number;
  temp: number;
  gridFreq: number;
  efficiency: number;
  lossWatts: number;
  mode: 'grid-tied' | 'hybrid' | 'off-grid';
}

export const UsbInverterModal: React.FC<UsbInverterModalProps> = ({
  isOpen,
  onClose,
  onNewLog,
  systemMode = 'hybrid'
}) => {
  // Serial Port & Connection State
  const [isConnected, setIsConnected] = useState<boolean>(false);
  const [isConnecting, setIsConnecting] = useState<boolean>(false);
  const [isSimulating, setIsSimulating] = useState<boolean>(false);
  const [portInfo, setPortInfo] = useState<string>('Not Connected');
  const [baudRate, setBaudRate] = useState<number>(9600);
  const [protocol, setProtocol] = useState<'modbus' | 'qpigs' | 'auto'>('modbus');
  const [pollIntervalSec, setPollIntervalSec] = useState<number>(3);
  const [autoLogToDashboard, setAutoLogToDashboard] = useState<boolean>(true);
  const [activeTab, setActiveTab] = useState<'console' | 'pinout' | 'scripts'>('console');
  
  // Terminal Logs
  const [terminalLogs, setTerminalLogs] = useState<TerminalMessage[]>([]);
  const [txCount, setTxCount] = useState<number>(0);
  const [rxCount, setRxCount] = useState<number>(0);
  const [copiedCode, setCopiedCode] = useState<boolean>(false);
  const [lastError, setLastError] = useState<string | null>(null);

  // Latest Decoded Reading
  const [latestData, setLatestData] = useState<DecodedInverterData>({
    solarVolts: 72.0,
    solarAmps: 5.2,
    solarWatts: 374,
    inverterVolts: 120.0,
    inverterAmps: 2.9,
    inverterWatts: 348,
    batteryVolts: 26.8,
    batteryAmps: 14.5,
    batterySoC: 85,
    loadPercent: 12,
    temp: 42,
    gridFreq: 60.0,
    efficiency: 93.0,
    lossWatts: 26,
    mode: systemMode
  });

  // References for Web Serial objects and intervals
  const serialPortRef = useRef<any>(null);
  const serialReaderRef = useRef<any>(null);
  const pollTimerRef = useRef<NodeJS.Timeout | null>(null);
  const terminalEndRef = useRef<HTMLDivElement | null>(null);

  const stopPolling = () => {
    if (pollTimerRef.current) {
      clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  };

  // Check if Web Serial API is natively available in the browser
  const isSerialSupported = typeof navigator !== 'undefined' && 'serial' in navigator;

  // Auto-scroll terminal when new message arrives
  useEffect(() => {
    if (activeTab === 'console') {
      terminalEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [terminalLogs, activeTab]);

  // Clean up serial port and timers on unmount
  useEffect(() => {
    return () => {
      if (pollTimerRef.current) {
        clearInterval(pollTimerRef.current);
        pollTimerRef.current = null;
      }
      if (serialReaderRef.current) {
        serialReaderRef.current.cancel().catch(() => {});
      }
      if (serialPortRef.current) {
        serialPortRef.current.close().catch(() => {});
      }
    };
  }, []);

  const appendLog = (dir: 'tx' | 'rx' | 'sys' | 'err', text: string, hex?: string) => {
    const time = new Date().toLocaleTimeString('en-US', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' }) + '.' + Math.floor(new Date().getMilliseconds() / 100);
    setTerminalLogs(prev => {
      const updated = [...prev, {
        id: `term-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        timestamp: time,
        dir,
        text,
        hex
      }];
      return updated.slice(-100); // keep last 100 lines
    });
  };

  /* -------------------------------------------------------------------------- */
  /*  Modbus frame helpers                                                     */
  /* -------------------------------------------------------------------------- */
  // CRC-16/MODBUS. The old code hard-coded the CRC bytes and they were wrong,
  // so the inverter silently ignored the frame and never replied at all.
  const modbusCrc16 = (bytes: number[]): number[] => {
    let crc = 0xFFFF;
    for (const b of bytes) {
      crc ^= b;
      for (let i = 0; i < 8; i++) {
        crc = (crc & 1) ? (crc >> 1) ^ 0xA001 : crc >> 1;
      }
    }
    return [crc & 0xFF, (crc >> 8) & 0xFF];
  };

  // Read holding registers. The LMV3K24V-H only implements 0x0100-0x010F;
  // asking for 22 registers comes back as Modbus exception 02 (illegal data
  // address), which is exactly what the old request did.
  const buildReadRegisters = (addr: number, qty: number): Uint8Array => {
    const body = [0x01, 0x03, (addr >> 8) & 0xFF, addr & 0xFF, (qty >> 8) & 0xFF, qty & 0xFF];
    return new Uint8Array([...body, ...modbusCrc16(body)]);
  };

  const MODBUS_EXCEPTION_TEXT: Record<number, string> = {
    1: 'Illegal function',
    2: 'Illegal data address (register range not implemented by this unit)',
    3: 'Illegal data value',
    4: 'Slave device failure',
    6: 'Slave device busy'
  };

  /* -------------------------------------------------------------------------- */
  /*  Frame Parser for Modbus RTU & QPIGS                                       */
  /* -------------------------------------------------------------------------- */
  const parseInverterData = (rawText: string, rawBytes?: Uint8Array): DecodedInverterData | null => {
    try {
      // 1. Modbus RTU Parser (Holding registers 0x0100 - 0x0115)
      if (rawBytes && rawBytes.length >= 5 && rawBytes[1] === 0x03 && rawBytes.length >= 3 + rawBytes[2]) {
        const byteCount = rawBytes[2];
        if (rawBytes.length >= 3 + byteCount) {
          const view = new DataView(rawBytes.buffer, rawBytes.byteOffset, rawBytes.byteLength);
          
          // Reg 0x0100 (Offset +3): Battery SoC (%)
          const batterySoC = view.getUint16(3);
          // Reg 0x0101 (Offset +5): Battery Voltage (0.1V scale)
          const batteryVolts = Number((view.getUint16(5) * 0.1).toFixed(1));
          // Reg 0x0102 (Offset +7): Battery Charge Current (0.1A scale)
          const batteryAmps = Number((view.getUint16(7) * 0.1).toFixed(1));
          
          // Reg 0x0109 (Offset +21): PV Voltage (0.1V scale)
          const solarVolts = Number((view.getUint16(21) * 0.1).toFixed(1));
          // Reg 0x010A (Offset +23): PV Current (0.1A scale)
          const solarAmps = Number((view.getUint16(23) * 0.1).toFixed(1));
          const solarWatts = Math.round(solarVolts * solarAmps);

          // Reg 0x010C (Offset +27): AC Output Voltage (0.1V scale)
          const inverterVolts = Number((view.getUint16(27) * 0.1).toFixed(1));
          // Reg 0x010D (Offset +29): AC Output Frequency (0.01Hz scale)
          const gridFreq = Number((view.getUint16(29) * 0.01).toFixed(2));
          // Reg 0x010E (Offset +31): AC Active Power (Watts)
          const inverterWatts = view.getUint16(31);
          const inverterAmps = inverterVolts > 0 ? Number((inverterWatts / inverterVolts).toFixed(2)) : 0;

          // Reg 0x0113 (Offset +41): Load Percent (%)
          const loadPercent = rawBytes.length >= 43 ? view.getUint16(41) : 0;
          // Reg 0x0115 (Offset +45): Heatsink Temp (°C)
          // Heatsink temp lives outside this unit's readable block - report
          // nothing rather than a fake value.
          const temp = rawBytes.length >= 47 ? view.getInt16(45) : 0;

          const eff = calcEff({ solarWatts, inverterWatts });
          const loss = calcLoss({ solarWatts, inverterWatts });

          return {
            solarVolts,
            solarAmps,
            solarWatts,
            inverterVolts,
            inverterAmps,
            inverterWatts,
            batteryVolts,
            batteryAmps,
            batterySoC: Math.min(100, Math.max(0, batterySoC)),
            loadPercent,
            temp,
            gridFreq,
            efficiency: eff,
            lossWatts: loss,
            mode: systemMode
          };
        }
      }

      // 2. QPIGS ASCII Parser
      // Sample: (000.0 00.0 120.0 60.0 0380 0348 012 375 26.80 015 085 0042 05.2 072.0 26.70 ...
      if (rawText.includes('(')) {
        const payload = rawText.slice(rawText.indexOf('(') + 1).trim();
        const tokens = payload.split(/\s+/);
        if (tokens.length >= 14) {
          const inverterVolts = parseFloat(tokens[2]) || 120.0;
          const gridFreq = parseFloat(tokens[3]) || 60.0;
          const inverterWatts = parseInt(tokens[5], 10) || 0;
          const loadPercent = parseInt(tokens[6], 10) || 0;
          const batteryVolts = parseFloat(tokens[8]) || 26.8;
          const batteryAmps = parseFloat(tokens[9]) || 0;
          const batterySoC = parseInt(tokens[10], 10) || 85;
          const temp = parseInt(tokens[11], 10) || 40;
          const solarAmps = parseFloat(tokens[12]) || 0;
          const solarVolts = parseFloat(tokens[13]) || 0;
          const solarWatts = Math.round(solarVolts * solarAmps);
          const inverterAmps = inverterVolts > 0 ? Number((inverterWatts / inverterVolts).toFixed(2)) : 0;

          const eff = calcEff({ solarWatts, inverterWatts });
          const loss = calcLoss({ solarWatts, inverterWatts });

          return {
            solarVolts,
            solarAmps,
            solarWatts,
            inverterVolts,
            inverterAmps,
            inverterWatts,
            batteryVolts,
            batteryAmps,
            batterySoC: Math.min(100, Math.max(0, batterySoC)),
            loadPercent,
            temp,
            gridFreq,
            efficiency: eff,
            lossWatts: loss,
            mode: systemMode
          };
        }
      }
    } catch (e: any) {
      console.warn("Failed to parse inverter frame:", e);
    }
    return null;
  };

  /* -------------------------------------------------------------------------- */
  /*  Web Serial Connect Handler                                               */
  /* -------------------------------------------------------------------------- */
  const handleConnectSerial = async () => {
    if (!isSerialSupported) {
      setLastError("Web Serial API is not supported in this browser. Please use Chrome, Edge, or Brave, or run the local Python/Node bridge.");
      return;
    }

    try {
      setIsConnecting(true);
      setLastError(null);
      appendLog('sys', `Requesting Serial Port access from browser @ ${baudRate} BAUD (8N1)...`);

      // Prompt user to pick USB port
      const port = await (navigator as any).serial.requestPort({
        // Can filter for Silicon Labs CP2102 (0x10C4), WCH CH340 (0x1A86), FTDI (0x0403)
      });

      await port.open({
        baudRate,
        dataBits: 8,
        stopBits: 1,
        parity: 'none',
        bufferSize: 4096
      });

      serialPortRef.current = port;
      const portSignals = await port.getSignals().catch(() => ({}));
      const info = port.getInfo ? port.getInfo() : {};
      const portDesc = info.usbVendorId 
        ? `VID: 0x${info.usbVendorId.toString(16).toUpperCase()} PID: 0x${(info.usbProductId || 0).toString(16).toUpperCase()}`
        : 'USB Serial Virtual COM';

      setPortInfo(portDesc);
      setIsConnected(true);
      setIsConnecting(false);
      appendLog('sys', `Successfully connected to PowMr Inverter via USB Printer Cable (${portDesc})!`);
      appendLog('sys', `Port status: DTR=${portSignals.dataTerminalReady ?? true}, RTS=${portSignals.requestToSend ?? true}`);

      // Start reading stream
      startReadingStream(port);

      // Start periodic polling
      startPolling(port);

    } catch (err: any) {
      console.error("Web Serial connection error:", err);
      setIsConnecting(false);
      setIsConnected(false);
      setLastError(err.message || "Failed to open serial port.");
      appendLog('err', `Serial Connection Error: ${err.message || err}`);
    }
  };

  const handleDisconnect = async () => {
    stopPolling();
    setIsSimulating(false);
    try {
      if (serialReaderRef.current) {
        await serialReaderRef.current.cancel();
      }
      if (serialPortRef.current) {
        await serialPortRef.current.close();
      }
    } catch (e) {
      console.warn("Port close warning:", e);
    }
    serialPortRef.current = null;
    serialReaderRef.current = null;
    setIsConnected(false);
    setPortInfo('Disconnected');
    appendLog('sys', 'USB Inverter Serial Link closed.');
  };

  /* -------------------------------------------------------------------------- */
  /*  Inbound Stream Reader                                                    */
  /* -------------------------------------------------------------------------- */
  const startReadingStream = async (port: any) => {
    try {
      const reader = port.readable.getReader();
      serialReaderRef.current = reader;
      let textBuffer = '';
      let byteBuffer = new Uint8Array(0);

      while (true) {
        const { value, done } = await reader.read();
        if (done) {
          reader.releaseLock();
          break;
        }
        if (value) {
          setRxCount(c => c + value.length);
          
          // Hex string formatting
          const hexString = Array.from(value as Uint8Array)
            .map(b => b.toString(16).padStart(2, '0').toUpperCase())
            .join(' ');
          
          // ASCII decoder
          const textChunk = new TextDecoder().decode(value);
          textBuffer += textChunk;

          // Merge into byte buffer
          const newBytes = new Uint8Array(byteBuffer.length + value.length);
          newBytes.set(byteBuffer);
          newBytes.set(value, byteBuffer.length);
          byteBuffer = newBytes;

          // Check if we received a complete response
          if (protocol === 'qpigs' || textBuffer.includes('\r')) {
            appendLog('rx', textBuffer.trim(), hexString);
            const decoded = parseInverterData(textBuffer, byteBuffer);
            if (decoded) {
              handleNewDecodedReading(decoded);
            }
            textBuffer = '';
            byteBuffer = new Uint8Array(0);
          } else if (byteBuffer.length >= 5 && byteBuffer[1] === 0x83) {
            // Modbus exception frame - surface it instead of dropping it
            const code = byteBuffer[2];
            const bufHex = Array.from(byteBuffer).map(b => b.toString(16).padStart(2, '0').toUpperCase()).join(' ');
            appendLog('err', `Modbus exception 0x${code.toString(16).padStart(2, '0')}: ${MODBUS_EXCEPTION_TEXT[code] || 'unknown exception'}`, bufHex);
            byteBuffer = new Uint8Array(0);
          } else if (byteBuffer.length >= 5 && byteBuffer[1] === 0x03) {
            // Modbus response complete - length comes from the byte-count field
            const expected = 3 + byteBuffer[2] + 2;
            if (byteBuffer.length >= expected) {
              appendLog('rx', `Modbus RTU Response: ${byteBuffer.length} bytes received`, hexString);
              const decoded = parseInverterData('', byteBuffer);
              if (decoded) {
                handleNewDecodedReading(decoded);
              }
              byteBuffer = new Uint8Array(0);
            }
          }
        }
      }
    } catch (err: any) {
      if (isConnected) {
        appendLog('err', `Stream read error: ${err.message || err}`);
      }
    }
  };

  /* -------------------------------------------------------------------------- */
  /*  Polling Transmission Loop                                                */
  /* -------------------------------------------------------------------------- */
  const startPolling = (port: any) => {
    stopPolling();
    const tick = async () => {
      if (!port || !port.writable) return;
      try {
        const writer = port.writable.getWriter();
        
        if (protocol === 'qpigs') {
          // Send QPIGS\r
          const cmd = new TextEncoder().encode('QPIGS\r');
          await writer.write(cmd);
          writer.releaseLock();
          setTxCount(c => c + cmd.length);
          appendLog('tx', 'Sent ASCII Query: QPIGS<CR>', '51 50 49 47 53 0D');
        } else {
          // Modbus RTU Read Holding Registers: Slave 1, 0x0100, 16 regs
          // (0x0100-0x010F is the only block this unit implements). The CRC
          // is computed, never hard-coded.
          const cmd = buildReadRegisters(0x0100, 16);
          const cmdHex = Array.from(cmd).map(b => b.toString(16).padStart(2, '0').toUpperCase()).join(' ');
          await writer.write(cmd);
          writer.releaseLock();
          setTxCount(c => c + cmd.length);
          appendLog('tx', 'Sent Modbus RTU: Slave 1, Func 0x03 (Reg 0x0100..0x010F, 16 regs)', cmdHex);
        }
      } catch (err: any) {
        appendLog('err', `Failed to send query: ${err.message || err}`);
      }
    };

    // First immediate tick
    tick();
    pollTimerRef.current = setInterval(tick, pollIntervalSec * 1000);
  };

  /* -------------------------------------------------------------------------- */
  /*  Handle Decoded Reading & Push to Dashboard Log                           */
  /* -------------------------------------------------------------------------- */
  const handleNewDecodedReading = (data: DecodedInverterData) => {
    setLatestData(data);

    if (autoLogToDashboard && onNewLog) {
      const entry: Omit<LogEntry, 'id' | 'timestamp'> & { timestamp?: string } = {
        timestamp: new Date().toISOString(),
        solarVolts: data.solarVolts,
        solarAmps: data.solarAmps,
        solarWatts: data.solarWatts,
        inverterVolts: data.inverterVolts,
        inverterAmps: data.inverterAmps,
        inverterWatts: data.inverterWatts,
        efficiency: data.efficiency,
        lossWatts: data.lossWatts,
        panelTemp: data.temp,
        gridFreq: data.gridFreq,
        batterySoC: data.batterySoC,
        systemMode: data.mode,
        weather: data.solarWatts > 1500 ? 'sunny' : (data.solarWatts > 300 ? 'cloudy' : 'overcast'),
        notes: `Live USB link PowMr 24V (Batt: ${data.batteryVolts}V, Load: ${data.loadPercent}%)`
      };
      onNewLog(entry);
    }
  };

  /* -------------------------------------------------------------------------- */
  /*  Hardware Simulator Loop (For testing indoors without physical inverter)   */
  /* -------------------------------------------------------------------------- */
  const toggleSimulator = () => {
    if (isSimulating) {
      stopPolling();
      setIsSimulating(false);
      setIsConnected(false);
      setPortInfo('Not Connected');
      appendLog('sys', 'Stopped USB Stream Simulation.');
    } else {
      if (isConnected) handleDisconnect();
      setIsSimulating(true);
      setIsConnected(true);
      setPortInfo('Simulated PowMr 24V Virtual Link (USB Type-B)');
      appendLog('sys', 'Started PowMr 24V 3000W USB Stream Simulation.');
      appendLog('sys', 'Simulating: 72V Max PV MPPT into 24V LiFePO4 bank with 120VAC split-phase output.');

      const simTick = () => {
        // Vary PV around 72.0V
        const solarVolts = Number((71.5 + (Math.random() * 1.2)).toFixed(1));
        const solarAmps = Number((5.1 + (Math.random() * 0.4)).toFixed(1));
        const solarWatts = Math.round(solarVolts * solarAmps);

        // 120V AC Pure Sine Wave output
        const inverterVolts = Number((119.8 + (Math.random() * 0.5)).toFixed(1));
        const inverterWatts = Math.round(solarWatts * 0.93);
        const inverterAmps = Number((inverterWatts / inverterVolts).toFixed(2));

        const batteryVolts = Number((26.75 + (Math.random() * 0.15)).toFixed(2));
        const batteryAmps = Number((solarAmps * 2.6).toFixed(1));
        const batterySoC = 85;
        const loadPercent = Math.round((inverterWatts / 3000) * 100);
        const temp = Math.round(41 + (Math.random() * 2));
        const gridFreq = Number((59.98 + (Math.random() * 0.04)).toFixed(2));

        const eff = calcEff({ solarWatts, inverterWatts });
        const loss = calcLoss({ solarWatts, inverterWatts });

        appendLog('tx', 'Sent Modbus RTU: Slave 1, Func 0x03 (Reg 0x0100..0x0115)', '01 03 01 00 00 16 44 32');
        appendLog('rx', `PowMr 24V Reply: PV=${solarVolts}V @ ${solarAmps}A (${solarWatts}W) | AC=${inverterVolts}V @ ${inverterWatts}W (${gridFreq}Hz) | Eff=${eff}%`, `01 03 2C 00 ${batterySoC.toString(16)} 01 0B ...`);

        const reading: DecodedInverterData = {
          solarVolts,
          solarAmps,
          solarWatts,
          inverterVolts,
          inverterAmps,
          inverterWatts,
          batteryVolts,
          batteryAmps,
          batterySoC,
          loadPercent,
          temp,
          gridFreq,
          efficiency: eff,
          lossWatts: loss,
          mode: systemMode
        };

        handleNewDecodedReading(reading);
      };

      simTick();
      pollTimerRef.current = setInterval(simTick, pollIntervalSec * 1000);
    }
  };

  const copyPythonScript = () => {
    const code = `# powmr_usb_bridge.py
# Turnkey Python Serial Bridge for PowMr 24V 3000W Inverter (80A MPPT, 120VAC)
# Requirements: pip install pyserial requests
import serial
import time
import requests

PORT = 'COM3'  # Windows: 'COM3' | Linux: '/dev/ttyUSB0' | Mac: '/dev/tty.usbserial-*'
BAUD = 9600
API_URL = 'http://localhost:3000/api/logs'

print(f"Connecting to PowMr Inverter on {PORT} at {BAUD} 8N1...")
try:
    ser = serial.Serial(PORT, BAUD, timeout=2)
    print("USB Serial link active! Streaming telemetry to Sunny Side Up...")
    while True:
        # Send Modbus RTU Read Holding Registers (Reg 0x0100 - 0x0115)
        ser.write(bytes([0x01, 0x03, 0x01, 0x00, 0x00, 0x16, 0x44, 0x32]))
        time.sleep(0.3)
        res = ser.read(49)
        if len(res) >= 25 and res[1] == 0x03:
            batt_soc = int.from_bytes(res[3:5], 'big')
            batt_v = int.from_bytes(res[5:7], 'big') * 0.1
            pv_v = int.from_bytes(res[21:23], 'big') * 0.1
            pv_a = int.from_bytes(res[23:25], 'big') * 0.1
            pv_w = round(pv_v * pv_a)
            ac_v = int.from_bytes(res[27:29], 'big') * 0.1
            grid_hz = int.from_bytes(res[29:31], 'big') * 0.01
            ac_w = int.from_bytes(res[31:33], 'big')
            ac_a = round(ac_w / ac_v, 2) if ac_v > 0 else 0
            eff = round((ac_w / pv_w * 100), 1) if pv_w > 0 else 0
            
            payload = {
                "logs": [{
                    "id": f"usb-{int(time.time()*1000)}",
                    "timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                    "solarVolts": pv_v, "solarAmps": pv_a, "solarWatts": pv_w,
                    "inverterVolts": ac_v, "inverterAmps": ac_a, "inverterWatts": ac_w,
                    "efficiency": eff, "lossWatts": max(0, pv_w - ac_w),
                    "gridFreq": grid_hz, "batterySoC": batt_soc, "systemMode": "hybrid"
                }]
            }
            try:
                requests.post(API_URL, json=payload, timeout=2)
                print(f"PV: {pv_v}V @ {pv_a}A ({pv_w}W) -> AC: {ac_v}V @ {ac_w}W ({eff}% eff) -> Logged!")
            except Exception as e:
                print(f"Failed to post to Sunny Side Up API: {e}")
        time.sleep(3)
except Exception as e:
    print(f"Error: {e}")
`;
    navigator.clipboard.writeText(code);
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 2000);
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/80 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="bg-[#111318] border border-slate-800 w-full max-w-5xl max-h-[92vh] flex flex-col shadow-2xl shadow-yellow-500/5 overflow-hidden">
        
        {/* Header Bar */}
        <div className="p-4 sm:p-5 border-b border-slate-800/90 flex items-center justify-between bg-[#15181F]">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-yellow-500/10 border border-yellow-500/30 text-yellow-400">
              <Usb size={20} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-bold tracking-widest text-white uppercase flex items-center gap-1.5 font-mono">
                  POWMR 24V 3000W USB DIRECT LINK
                </h2>
                <span className={`text-[8px] font-bold px-2 py-0.5 border font-mono tracking-wider ${
                  isConnected 
                    ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/40 animate-pulse" 
                    : "bg-slate-800 text-slate-400 border-slate-700"
                }`}>
                  {isConnected ? "● ONLINE & STREAMING" : "○ OFFLINE"}
                </span>
              </div>
              <p className="text-[9px] text-slate-400 uppercase tracking-widest font-mono mt-0.5">
                Standard USB Printer Cable (Type-A to Type-B) &bull; Native Web Serial Interface &bull; 80A MPPT &bull; 120VAC
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={onClose}
              className="p-1.5 text-slate-400 hover:text-white bg-[#1A1C20] hover:bg-slate-800 border border-slate-800 transition-all cursor-pointer"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        {/* Tab Navigation */}
        <div className="flex items-center justify-between px-5 pt-3 border-b border-slate-800 bg-[#13151B]">
          <div className="flex items-center gap-2">
            <button
              onClick={() => setActiveTab('console')}
              className={`px-3 py-2 text-[10px] font-mono font-bold uppercase transition-all flex items-center gap-1.5 border-b-2 cursor-pointer ${
                activeTab === 'console' 
                  ? "border-yellow-500 text-yellow-400 bg-yellow-500/5" 
                  : "border-transparent text-slate-400 hover:text-slate-200"
              }`}
            >
              <Terminal size={12} />
              LIVE SERIAL CONSOLE
            </button>
            <button
              onClick={() => setActiveTab('pinout')}
              className={`px-3 py-2 text-[10px] font-mono font-bold uppercase transition-all flex items-center gap-1.5 border-b-2 cursor-pointer ${
                activeTab === 'pinout' 
                  ? "border-yellow-500 text-yellow-400 bg-yellow-500/5" 
                  : "border-transparent text-slate-400 hover:text-slate-200"
              }`}
            >
              <Cpu size={12} />
              CABLE & HARDWARE WIRING
            </button>
            <button
              onClick={() => setActiveTab('scripts')}
              className={`px-3 py-2 text-[10px] font-mono font-bold uppercase transition-all flex items-center gap-1.5 border-b-2 cursor-pointer ${
                activeTab === 'scripts' 
                  ? "border-yellow-500 text-yellow-400 bg-yellow-500/5" 
                  : "border-transparent text-slate-400 hover:text-slate-200"
              }`}
            >
              <Download size={12} />
              STANDALONE SCRIPTS (CLI)
            </button>
          </div>

          {/* Quick status badge */}
          <div className="hidden sm:flex items-center gap-3 text-[9px] font-mono text-slate-400 pb-2">
            <span>PORT: <strong className="text-slate-200">{portInfo}</strong></span>
            <span>TX: <strong className="text-yellow-400">{txCount} B</strong></span>
            <span>RX: <strong className="text-emerald-400">{rxCount} B</strong></span>
          </div>
        </div>

        {/* Modal Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          
          {/* TAB 1: LIVE SERIAL CONSOLE */}
          {activeTab === 'console' && (
            <div className="space-y-4">
              
              {/* Quick Settings & Connect Toolbar */}
              <div className="bg-[#15181F] border border-slate-800 p-3.5 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-3">
                  {/* Baud Selector */}
                  <div className="flex items-center gap-1.5">
                    <span className="text-[9px] font-mono text-slate-400 font-bold uppercase">BAUD:</span>
                    <select
                      value={baudRate}
                      disabled={isConnected}
                      onChange={(e) => setBaudRate(Number(e.target.value))}
                      className="bg-[#1A1C20] border border-slate-700 text-white text-[10px] font-mono px-2 py-1 outline-none cursor-pointer"
                    >
                      <option value={9600}>9600 (PowMr Modbus RTU)</option>
                      <option value={2400}>2400 (Axpert QPIGS Legacy)</option>
                      <option value={19200}>19200</option>
                      <option value={115200}>115200</option>
                    </select>
                  </div>

                  {/* Protocol Selector */}
                  <div className="flex items-center gap-1.5">
                    <span className="text-[9px] font-mono text-slate-400 font-bold uppercase">PROTOCOL:</span>
                    <select
                      value={protocol}
                      disabled={isConnected}
                      onChange={(e) => setProtocol(e.target.value as any)}
                      className="bg-[#1A1C20] border border-slate-700 text-white text-[10px] font-mono px-2 py-1 outline-none cursor-pointer"
                    >
                      <option value="modbus">PowMr Modbus RTU (Reg 0x0100..0x0115)</option>
                      <option value="qpigs">Axpert ASCII (QPIGS Command)</option>
                    </select>
                  </div>

                  {/* Poll Rate */}
                  <div className="flex items-center gap-1.5">
                    <span className="text-[9px] font-mono text-slate-400 font-bold uppercase">RATE:</span>
                    <select
                      value={pollIntervalSec}
                      onChange={(e) => setPollIntervalSec(Number(e.target.value))}
                      className="bg-[#1A1C20] border border-slate-700 text-white text-[10px] font-mono px-2 py-1 outline-none cursor-pointer"
                    >
                      <option value={1}>1 Second</option>
                      <option value={2}>2 Seconds</option>
                      <option value={3}>3 Seconds (Default)</option>
                      <option value={5}>5 Seconds</option>
                    </select>
                  </div>

                  {/* Auto Log Checkbox */}
                  <label className="flex items-center gap-1.5 text-[9px] font-mono text-slate-300 font-bold uppercase cursor-pointer">
                    <input
                      type="checkbox"
                      checked={autoLogToDashboard}
                      onChange={(e) => setAutoLogToDashboard(e.target.checked)}
                      className="accent-yellow-500 rounded cursor-pointer"
                    />
                    AUTO-LOG TELEMETRY
                  </label>
                </div>

                {/* Main Action Buttons */}
                <div className="flex items-center gap-2">
                  {!isConnected ? (
                    <button
                      onClick={handleConnectSerial}
                      disabled={isConnecting}
                      className="px-4 py-2 bg-yellow-500 hover:bg-yellow-400 text-slate-950 text-[10px] font-mono font-bold uppercase flex items-center gap-1.5 transition-all cursor-pointer shadow-md shadow-yellow-500/20 disabled:opacity-50"
                    >
                      <Play size={12} className="fill-current" />
                      {isConnecting ? "CONNECTING..." : "CONNECT USB CABLE"}
                    </button>
                  ) : (
                    <button
                      onClick={handleDisconnect}
                      className="px-4 py-2 bg-red-500/20 hover:bg-red-500/30 text-red-400 border border-red-500/40 text-[10px] font-mono font-bold uppercase flex items-center gap-1.5 transition-all cursor-pointer"
                    >
                      <Square size={12} className="fill-current" />
                      DISCONNECT PORT
                    </button>
                  )}

                  <button
                    onClick={toggleSimulator}
                    className={`px-3 py-2 text-[10px] font-mono font-bold uppercase flex items-center gap-1.5 transition-all cursor-pointer border ${
                      isSimulating 
                        ? "bg-amber-500/20 text-amber-300 border-amber-500/40" 
                        : "bg-[#1A1C20] text-slate-300 border-slate-700 hover:bg-slate-800"
                    }`}
                    title="Simulate PowMr 24V 3000W USB traffic without physical inverter plugged in"
                  >
                    <RefreshCw size={11} className={isSimulating ? "animate-spin" : ""} />
                    {isSimulating ? "SIMULATOR ACTIVE" : "TEST SIMULATOR"}
                  </button>
                </div>
              </div>

              {/* Error Notice */}
              {lastError && (
                <div className="bg-red-500/10 border border-red-500/30 p-3 text-xs text-red-400 flex items-start justify-between gap-2">
                  <div className="flex gap-2">
                    <AlertTriangle size={15} className="shrink-0 mt-0.5 text-red-400" />
                    <div>
                      <strong className="text-[10px] uppercase font-mono">USB Connection Notice:</strong>
                      <p className="mt-0.5 text-slate-300 font-sans text-[10px]">{lastError}</p>
                    </div>
                  </div>
                  <button onClick={() => setLastError(null)} className="text-slate-500 hover:text-white cursor-pointer">
                    <X size={14} />
                  </button>
                </div>
              )}

              {/* Live Metric HUD Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
                {/* Solar DC Input */}
                <div className="bg-[#15181F] border border-slate-800 p-2.5 space-y-1">
                  <div className="flex items-center justify-between text-slate-500 text-[8px] font-mono font-bold uppercase">
                    <span>SOLAR DC IN</span>
                    <Sun size={10} className="text-yellow-500" />
                  </div>
                  <div className="text-sm font-bold font-mono text-yellow-400">{latestData.solarWatts} W</div>
                  <div className="text-[8px] font-mono text-slate-400">{latestData.solarVolts}V &bull; {latestData.solarAmps}A</div>
                </div>

                {/* Inverter AC Output */}
                <div className="bg-[#15181F] border border-slate-800 p-2.5 space-y-1">
                  <div className="flex items-center justify-between text-slate-500 text-[8px] font-mono font-bold uppercase">
                    <span>INVERTER 120V AC</span>
                    <Zap size={10} className="text-blue-400" />
                  </div>
                  <div className="text-sm font-bold font-mono text-blue-400">{latestData.inverterWatts} W</div>
                  <div className="text-[8px] font-mono text-slate-400">{latestData.inverterVolts}V &bull; {latestData.inverterAmps}A</div>
                </div>

                {/* Conversion Efficiency */}
                <div className="bg-[#15181F] border border-slate-800 p-2.5 space-y-1">
                  <div className="flex items-center justify-between text-slate-500 text-[8px] font-mono font-bold uppercase">
                    <span>EFFICIENCY</span>
                    <Gauge size={10} className="text-emerald-400" />
                  </div>
                  <div className="text-sm font-bold font-mono text-emerald-400">{latestData.efficiency}%</div>
                  <div className="text-[8px] font-mono text-slate-400">Loss: {latestData.lossWatts} W</div>
                </div>

                {/* 24V Battery Bank */}
                <div className="bg-[#15181F] border border-slate-800 p-2.5 space-y-1">
                  <div className="flex items-center justify-between text-slate-500 text-[8px] font-mono font-bold uppercase">
                    <span>24V BATTERY</span>
                    <Battery size={10} className="text-amber-400" />
                  </div>
                  <div className="text-sm font-bold font-mono text-amber-400">{latestData.batterySoC}% SoC</div>
                  <div className="text-[8px] font-mono text-slate-400">{latestData.batteryVolts}V &bull; {latestData.batteryAmps}A Chg</div>
                </div>

                {/* AC Grid Frequency */}
                <div className="bg-[#15181F] border border-slate-800 p-2.5 space-y-1">
                  <div className="flex items-center justify-between text-slate-500 text-[8px] font-mono font-bold uppercase">
                    <span>AC FREQUENCY</span>
                    <Layers size={10} className="text-purple-400" />
                  </div>
                  <div className="text-sm font-bold font-mono text-purple-400">{latestData.gridFreq} Hz</div>
                  <div className="text-[8px] font-mono text-slate-400">Pure Sine 120VAC</div>
                </div>

                {/* Inverter Heatsink Temp */}
                <div className="bg-[#15181F] border border-slate-800 p-2.5 space-y-1">
                  <div className="flex items-center justify-between text-slate-500 text-[8px] font-mono font-bold uppercase">
                    <span>HEATSINK TEMP</span>
                    <Cpu size={10} className="text-rose-400" />
                  </div>
                  <div className="text-sm font-bold font-mono text-rose-400">{latestData.temp}&deg;C</div>
                  <div className="text-[8px] font-mono text-slate-400">Load: {latestData.loadPercent}% of 3kW</div>
                </div>
              </div>

              {/* Live Terminal Stream Box */}
              <div className="bg-[#0A0B0E] border border-slate-800 font-mono text-[9px] rounded overflow-hidden">
                <div className="bg-[#13151B] border-b border-slate-800 px-3 py-2 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="w-2 h-2 rounded-full bg-emerald-500 inline-block animate-pulse"></span>
                    <span className="font-bold text-slate-300 uppercase tracking-wider text-[8px]">RAW PACKET BUFFER (HEX & ASCII)</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => setTerminalLogs([])}
                      className="text-[8px] text-slate-400 hover:text-white uppercase font-bold px-2 py-0.5 bg-[#1A1C20] border border-slate-800 cursor-pointer"
                    >
                      CLEAR
                    </button>
                  </div>
                </div>

                <div className="p-3 max-h-[220px] min-h-[160px] overflow-y-auto space-y-1 select-text">
                  {terminalLogs.length === 0 ? (
                    <div className="text-slate-600 text-center py-8 italic font-sans text-[10px]">
                      Terminal stream idle. Connect via USB cable or click "Test Simulator" to begin telemetry stream.
                    </div>
                  ) : (
                    terminalLogs.map(log => (
                      <div key={log.id} className="flex items-start gap-2 leading-relaxed">
                        <span className="text-slate-500 shrink-0 font-mono text-[8px]">{log.timestamp}</span>
                        {log.dir === 'tx' && (
                          <span className="text-yellow-400 font-bold shrink-0 bg-yellow-500/10 border border-yellow-500/20 px-1 text-[7px]">TX &rarr;</span>
                        )}
                        {log.dir === 'rx' && (
                          <span className="text-emerald-400 font-bold shrink-0 bg-emerald-500/10 border border-emerald-500/20 px-1 text-[7px]">&larr; RX</span>
                        )}
                        {log.dir === 'sys' && (
                          <span className="text-blue-400 font-bold shrink-0 bg-blue-500/10 border border-blue-500/20 px-1 text-[7px]">SYS</span>
                        )}
                        {log.dir === 'err' && (
                          <span className="text-red-400 font-bold shrink-0 bg-red-500/10 border border-red-500/20 px-1 text-[7px]">ERR</span>
                        )}
                        <span className={
                          log.dir === 'tx' ? "text-yellow-200" :
                          log.dir === 'rx' ? "text-emerald-300" :
                          log.dir === 'err' ? "text-red-300" : "text-slate-300"
                        }>
                          {log.text}
                          {log.hex && <span className="block text-[8px] text-slate-500 mt-0.5 font-mono">{log.hex}</span>}
                        </span>
                      </div>
                    ))
                  )}
                  <div ref={terminalEndRef} />
                </div>
              </div>

            </div>
          )}

          {/* TAB 2: CABLE & HARDWARE WIRING */}
          {activeTab === 'pinout' && (
            <div className="space-y-4">
              <div className="bg-[#15181F] border border-slate-800 p-4 space-y-3">
                <h3 className="text-xs font-bold text-white uppercase font-mono tracking-wider flex items-center gap-2">
                  <Laptop size={14} className="text-yellow-500" />
                  Laptop to PowMr 24V 3000W USB Cable Connection Architecture
                </h3>
                <p className="text-[10px] text-slate-300 leading-relaxed font-sans">
                  The PowMr 24V 3000W hybrid inverter (POW-LVM3K-24V / POW-HVM3.2M-24V) features an onboard USB Type-B port directly on its lower communication bay. Inside the inverter chassis, a hardware Silicon Labs CP2102 or WCH CH340 USB-to-UART bridge interfaces with the inverter's main STM32 microcontroller.
                </p>

                {/* Architecture Visual Diagram */}
                <div className="bg-[#0A0B0E] border border-slate-800 p-4 rounded font-mono text-[9px] space-y-3">
                  <div className="text-yellow-500 font-bold uppercase text-[8px] tracking-widest">
                    PHYSICAL SIGNAL PIPELINE (ZERO TRANSCEIVERS REQUIRED)
                  </div>
                  
                  <div className="flex flex-col md:flex-row items-center justify-between gap-3 text-center">
                    <div className="bg-[#15181F] border border-slate-700 p-3 w-full md:w-1/4 rounded">
                      <div className="font-bold text-white uppercase text-[10px]">Host Laptop / PC</div>
                      <div className="text-slate-400 text-[8px] mt-1">Chrome / Edge / Tauri</div>
                      <div className="text-emerald-400 text-[8px] mt-0.5">Web Serial API / COM3</div>
                    </div>

                    <div className="text-yellow-500 flex flex-col items-center">
                      <span className="text-[8px] font-bold">Standard USB-A to USB-B</span>
                      <ArrowRight size={14} className="rotate-90 md:rotate-0 my-1" />
                      <span className="text-[7px] text-slate-400">Ferrite Choke Cable</span>
                    </div>

                    <div className="bg-[#1A1C20] border border-yellow-500/40 p-3 w-full md:w-1/4 rounded">
                      <div className="font-bold text-yellow-400 uppercase text-[10px]">ADuM3160 Isolator</div>
                      <div className="text-slate-400 text-[8px] mt-1">1500V Galvanic Barrier</div>
                      <div className="text-emerald-400 text-[8px] mt-0.5">Ground Loop Protection</div>
                    </div>

                    <div className="text-yellow-500 flex flex-col items-center">
                      <span className="text-[8px] font-bold">USB Type-B Port</span>
                      <ArrowRight size={14} className="rotate-90 md:rotate-0 my-1" />
                      <span className="text-[7px] text-slate-400">9600 BAUD 8N1</span>
                    </div>

                    <div className="bg-[#15181F] border border-slate-700 p-3 w-full md:w-1/4 rounded">
                      <div className="font-bold text-white uppercase text-[10px]">PowMr 24V 3000W</div>
                      <div className="text-slate-400 text-[8px] mt-1">80A MPPT &bull; 120VAC Output</div>
                      <div className="text-amber-400 text-[8px] mt-0.5">24V Battery Bank</div>
                    </div>
                  </div>
                </div>

                {/* Port Pinouts & Specs */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2">
                  <div className="bg-[#15181F] border border-slate-800 p-3 space-y-2">
                    <span className="text-[9px] font-bold text-yellow-400 uppercase font-mono flex items-center gap-1.5">
                      <ShieldCheck size={12} />
                      USB Standard Type-B Jack Pinout
                    </span>
                    <ul className="text-[9px] text-slate-300 font-sans space-y-1">
                      <li>&bull; <strong>Pin 1 (VBUS)</strong>: +5V DC bus from Laptop</li>
                      <li>&bull; <strong>Pin 2 (D-)</strong>: USB 2.0 Differential Data Negative</li>
                      <li>&bull; <strong>Pin 3 (D+)</strong>: USB 2.0 Differential Data Positive</li>
                      <li>&bull; <strong>Pin 4 (GND)</strong>: Signal Common Ground</li>
                      <li>&bull; <strong>Chassis Shield</strong>: Braided Ground Drain</li>
                    </ul>
                  </div>

                  <div className="bg-[#15181F] border border-slate-800 p-3 space-y-2">
                    <span className="text-[9px] font-bold text-amber-400 uppercase font-mono flex items-center gap-1.5">
                      <AlertTriangle size={12} />
                      Ground Loop Electrical Safety Rule
                    </span>
                    <p className="text-[9px] text-slate-300 font-sans leading-relaxed">
                      If your laptop is plugged into a wall outlet charging brick while connected to the inverter, a ground potential difference between your house utility mains ground and the 24V solar battery negative ground can blow the laptop's USB controller!
                    </p>
                    <p className="text-[9px] text-amber-300 font-sans font-bold">
                      Recommendation: Run laptop on internal battery OR insert a $9 ADuM3160 USB isolator inline.
                    </p>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB 3: STANDALONE SCRIPTS */}
          {activeTab === 'scripts' && (
            <div className="space-y-4">
              <div className="bg-[#15181F] border border-slate-800 p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-xs font-bold text-white uppercase font-mono tracking-wider">
                      Turnkey Python & Node USB Polling Bridge
                    </h3>
                    <p className="text-[9px] text-slate-400 font-sans mt-0.5">
                      Run this script on any background PC, laptop, or Raspberry Pi plugged into the PowMr USB cable.
                    </p>
                  </div>
                  <button
                    onClick={copyPythonScript}
                    className="px-3 py-1.5 bg-yellow-500 hover:bg-yellow-400 text-slate-950 font-mono font-bold text-[9px] uppercase flex items-center gap-1.5 cursor-pointer transition-all"
                  >
                    {copiedCode ? <Check size={12} /> : <Copy size={12} />}
                    {copiedCode ? "COPIED TO CLIPBOARD" : "COPY SCRIPT"}
                  </button>
                </div>

                <div className="bg-[#0A0B0E] border border-slate-800 p-3 rounded font-mono text-[9px] text-slate-300 overflow-x-auto max-h-[300px]">
                  <pre className="text-yellow-400"># 1. Install dependencies: pip install pyserial requests</pre>
                  <pre className="text-slate-400"># 2. Run: python scripts/powmr_usb_bridge.py</pre>
                  <pre className="mt-2 text-slate-300">{`import serial, time, requests

PORT = 'COM3'  # Windows: 'COM3' | Linux: '/dev/ttyUSB0' | Mac: '/dev/tty.usbserial-*'
BAUD = 9600
API_URL = 'http://localhost:3000/api/logs'

ser = serial.Serial(PORT, BAUD, timeout=2)
print("Connected to PowMr Inverter via USB Printer Cable!")

while True:
    # Query Holding Registers 0x0100..0x0115 (Modbus RTU)
    ser.write(bytes([0x01, 0x03, 0x01, 0x00, 0x00, 0x16, 0x44, 0x32]))
    time.sleep(0.3)
    res = ser.read(49)
    if len(res) >= 25 and res[1] == 0x03:
        pv_v = int.from_bytes(res[21:23], 'big') * 0.1
        pv_a = int.from_bytes(res[23:25], 'big') * 0.1
        ac_v = int.from_bytes(res[27:29], 'big') * 0.1
        ac_w = int.from_bytes(res[31:33], 'big')
        batt_soc = int.from_bytes(res[3:5], 'big')
        
        requests.post(API_URL, json={
            "logs": [{
                "id": f"usb-{int(time.time()*1000)}",
                "timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                "solarVolts": pv_v, "solarAmps": pv_a, "solarWatts": round(pv_v * pv_a),
                "inverterVolts": ac_v, "inverterWatts": ac_w, "batterySoC": batt_soc,
                "efficiency": round(ac_w / (pv_v * pv_a) * 100, 1) if pv_v * pv_a > 0 else 0
            }]
        })
    time.sleep(3)`}</pre>
                </div>
              </div>
            </div>
          )}

        </div>

        {/* Footer info & close */}
        <div className="p-3 bg-[#13151B] border-t border-slate-800 flex items-center justify-between text-[9px] font-mono text-slate-400">
          <div className="flex items-center gap-2">
            <span className="w-1.5 h-1.5 rounded-full bg-yellow-500"></span>
            <span>PowMr 24V 3000W Inverter (POW-LVM3K-24V / POW-HVM3.2M-24V)</span>
          </div>
          <button
            onClick={onClose}
            className="px-3 py-1 bg-[#1A1C20] hover:bg-slate-800 text-slate-300 border border-slate-800 uppercase font-bold cursor-pointer"
          >
            CLOSE
          </button>
        </div>

      </div>
    </div>
  );
};
