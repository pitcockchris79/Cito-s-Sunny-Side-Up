#!/usr/bin/env node
/**
 * PowMr POW-LVM3K-24V-H / SRNE Inverter USB Poller (Node.js ESM)
 * ===============================================================
 * Works with the USB Type-B cable plugged directly into your laptop or PC.
 * Reads verified SRNE Modbus RTU blocks:
 *   - 0x0100 (16 regs): Battery SoC, V, A (signed), BattTemp, PV V/A/W, ChargeState, TotalChargeW
 *   - 0x0210 (16 regs): MachineState, DC Bus, Mains V/A/Hz, AC V/A/Hz, LoadCurrA, LoadW/VA, LineChgCurr, Load%
 *   - 0x0220 (6 regs):  DC-DC Temp, Inv Heatsink Temp, Transformer Temp, Ambient Temp, Ibuck1 (PV Batt A)
 *   - 0x0204 (4 regs):  Active Fault Codes (CurrFcode[0..3])
 *
 * Requirements:
 *   npm install serialport
 *
 * Usage:
 *   node scripts/powmr_usb_bridge.mjs --port COM3
 *   node scripts/powmr_usb_bridge.mjs --port /dev/ttyUSB0
 */

import { SerialPort } from 'serialport';

const args = process.argv.slice(2);
const portIndex = args.indexOf('--port');
const portPath = portIndex !== -1 ? args[portIndex + 1] : (process.platform === 'win32' ? 'COM3' : '/dev/ttyUSB0');
const apiIndex = args.indexOf('--api');
const apiUrl = apiIndex !== -1 ? args[apiIndex + 1] : 'http://localhost:3000/api/logs';
const slaveId = 0x01;
const baudRate = 9600;

const MACHINE_STATES = {
  0: 'POWER-ON DELAY',
  1: 'STANDBY',
  2: 'INITIALIZING',
  3: 'SOFT START',
  4: 'MAINS BYPASS',
  5: 'INVERTER / BATTERY',
  6: 'INV → MAINS',
  7: 'MAINS → INV',
  8: 'BATTERY ACTIVATION',
  9: 'MANUAL SHUTDOWN',
  10: 'FAULT',
};

const CHARGE_STATES = {
  0: 'Charge Off',
  1: 'Quick / Bulk',
  2: 'Boost / Const Voltage',
  4: 'Float',
  6: 'Li Battery Activate',
  8: 'Full',
};

function crc16(buf) {
  let crc = 0xffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j++) {
      crc = (crc & 1) ? ((crc >>> 1) ^ 0xa001) : (crc >>> 1);
    }
  }
  return crc & 0xffff;
}

function buildReadHolding(slave, addr, qty) {
  const frame = Buffer.alloc(8);
  frame[0] = slave;
  frame[1] = 0x03;
  frame.writeUInt16BE(addr, 2);
  frame.writeUInt16BE(qty, 4);
  const crc = crc16(frame.subarray(0, 6));
  frame[6] = crc & 0xff;
  frame[7] = (crc >> 8) & 0xff;
  return frame;
}

function toSigned16(v) {
  return v >= 0x8000 ? v - 0x10000 : v;
}

function decodeOptTemp(raw) {
  if (raw === undefined || raw === 0 || raw === 0xffff) return undefined;
  const c = Number((toSigned16(raw) * 0.1).toFixed(1));
  return c >= -40 && c <= 125 ? c : undefined;
}

console.log(`Connecting to PowMr / SRNE Inverter on ${portPath} @ ${baudRate} BAUD 8N1...`);

const port = new SerialPort({
  path: portPath,
  baudRate,
  dataBits: 8,
  stopBits: 1,
  parity: 'none',
}, (err) => {
  if (err) {
    console.error(`[FAIL] Could not open port ${portPath}:`, err.message);
    process.exit(1);
  }
  console.log('[OK] Serial Port Open! Polling verified SRNE blocks (0x0100, 0x0210, 0x0220, 0x0204) every 3s...');
  pollLoop();
});

let rxBuf = Buffer.alloc(0);
port.on('data', (chunk) => {
  rxBuf = Buffer.concat([rxBuf, chunk]);
});

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function readBlock(addr, qty, timeoutMs = 800) {
  rxBuf = Buffer.alloc(0);
  const expectedLen = 3 + qty * 2 + 2;
  port.write(buildReadHolding(slaveId, addr, qty));
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await sleep(20);
    if (rxBuf.length >= 5 && rxBuf[0] === slaveId && rxBuf[1] === 0x83) {
      return null; // Modbus exception
    }
    if (rxBuf.length >= expectedLen && rxBuf[0] === slaveId && rxBuf[1] === 0x03 && rxBuf[2] === qty * 2) {
      const frame = rxBuf.subarray(0, expectedLen);
      const calc = crc16(frame.subarray(0, expectedLen - 2));
      const wire = frame[expectedLen - 2] | (frame[expectedLen - 1] << 8);
      if (calc === wire) {
        const regs = [];
        for (let i = 0; i < qty; i++) {
          regs.push(frame.readUInt16BE(3 + i * 2));
        }
        return regs;
      }
      return null;
    }
  }
  return null;
}

async function pollOnce() {
  const b0 = await readBlock(0x0100, 16);
  if (!b0) return;
  await sleep(60);
  const b1 = await readBlock(0x0210, 16);
  await sleep(60);
  const b2 = await readBlock(0x0220, 6);
  await sleep(50);
  const bFault = await readBlock(0x0204, 4);

  const batterySoC = Math.min(100, Math.max(0, b0[0]));
  const batteryVolts = Number((b0[1] * 0.1).toFixed(1));
  const batteryAmps = Number((toSigned16(b0[2]) * 0.1).toFixed(1));
  const batteryTempC = decodeOptTemp(b0[3]);
  const solarVolts = Number((b0[7] * 0.1).toFixed(1));
  const solarAmps = Number((b0[8] * 0.1).toFixed(1));
  const solarWatts = Math.max(b0[9], b0[10]);
  const chargeState = b0[11];
  const chargeStateLabel = CHARGE_STATES[chargeState] ?? `Stage ${chargeState}`;
  const totalChargeWatts = b0[14];

  const machineState = b1 ? b1[0] : 5;
  const mainsBypass = machineState === 4;
  const dcBusVolts = b1 ? Number((b1[2] * 0.1).toFixed(1)) : 0;
  const mainsVolts = b1 ? Number((b1[3] * 0.1).toFixed(1)) : 0;
  const mainsAmps = b1 ? Number((b1[4] * 0.1).toFixed(2)) : 0;
  const mainsFreq = b1 ? Number((b1[5] * 0.01).toFixed(2)) : 0;
  const inverterVolts = b1 ? Number((b1[6] * 0.1).toFixed(1)) : 0;
  const inverterInductiveAmps = b1 ? Number((b1[7] * 0.1).toFixed(2)) : 0;
  const acFreq = b1 ? Number((b1[8] * 0.01).toFixed(2)) : 0;
  const loadAmps = b1 ? Number((b1[9] * 0.1).toFixed(2)) : 0;
  const inverterAmps = loadAmps > 0 ? loadAmps : inverterInductiveAmps;
  const inverterWatts = b1 ? b1[11] : 0;
  const apparentVA = b1 ? b1[12] : 0;
  const acChargeAmps = b1 && (mainsAmps >= 0.1 || mainsVolts >= 50) ? Number((b1[14] * 0.1).toFixed(2)) : 0;
  const acChargeWatts = acChargeAmps > 0.2 && batteryVolts > 5 ? Math.round(acChargeAmps * batteryVolts) : 0;
  const loadPct = b1 ? b1[15] : 0;

  const dcdcTempC = b2 ? Number((toSigned16(b2[0]) * 0.1).toFixed(1)) : undefined;
  const heatsinkTempC = b2 ? Number((toSigned16(b2[1]) * 0.1).toFixed(1)) : undefined;
  const transformerTempC = b2 ? decodeOptTemp(b2[2]) : undefined;
  const ambientTempC = b2 ? decodeOptTemp(b2[3]) : undefined;
  const pvBattChargeAmps = b2 ? Number((b2[4] * 0.1).toFixed(1)) : undefined;

  const faults = bFault ? bFault.filter((c) => c > 0 && c < 256) : [];
  const mainsWatts = mainsBypass ? Math.round(inverterWatts + acChargeWatts) : Math.round(acChargeWatts);

  const logEntry = {
    id: `usb-${Date.now()}`,
    timestamp: new Date().toISOString(),
    solarVolts,
    solarAmps,
    solarWatts,
    inverterVolts,
    inverterAmps,
    inverterWatts,
    efficiency: !mainsBypass && solarWatts > 0 ? Number(Math.min(94.5, (inverterWatts / solarWatts) * 100).toFixed(1)) : 0,
    lossWatts: !mainsBypass ? Math.max(0, solarWatts - inverterWatts) : 0,
    gridFreq: mainsFreq || acFreq,
    batterySoC,
    batteryVolts,
    batteryAmps,
    ...(heatsinkTempC !== undefined ? { panelTemp: heatsinkTempC } : {}),
    systemMode: 'hybrid',
    notes: `PowMr USB Node bridge: PV=${solarVolts}V/${solarWatts}W, Batt=${batteryVolts}V (${batterySoC}%), AC=${inverterWatts}W`,
    extra: {
      protocol: 'powmr_srne',
      machineState,
      mode: MACHINE_STATES[machineState] ?? `STATE ${machineState}`,
      mainsBypass,
      inverterOn: machineState === 3 || machineState === 5 || machineState === 6,
      chargeState,
      chargeStateLabel,
      totalChargeWatts,
      dcBusVolts,
      busVolts: dcBusVolts,
      mainsVolts,
      mainsAmps,
      mainsFreq,
      mainsWatts,
      mainsVA: Math.round(mainsVolts * mainsAmps),
      acFreq,
      inverterInductiveAmps,
      loadAmps,
      apparentVA,
      loadPct,
      acChargeAmps,
      acChargeWatts,
      ...(batteryTempC !== undefined ? { batteryTempC } : {}),
      ...(dcdcTempC !== undefined ? { dcdcTempC, mpptHeatsinkC: dcdcTempC } : {}),
      ...(heatsinkTempC !== undefined ? { heatsinkTempC, inverterHeatsinkC: heatsinkTempC } : {}),
      ...(transformerTempC !== undefined ? { transformerTempC } : {}),
      ...(ambientTempC !== undefined ? { ambientTempC } : {}),
      ...(pvBattChargeAmps !== undefined ? { pvBattChargeAmps } : {}),
      ...(bFault ? { faultCodes: faults.join(','), faultCodeCount: faults.length } : {}),
    },
  };

  try {
    const res = await fetch(apiUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ logs: [logEntry] }),
    });
    console.log(
      `[${new Date().toLocaleTimeString()}] ${logEntry.extra.mode} | PV: ${solarVolts}V/${solarWatts}W (${chargeStateLabel}) | Batt: ${batteryVolts}V ${batteryAmps}A (${batterySoC}%) | AC: ${inverterVolts}V ${inverterWatts}W | Faults: ${faults.length ? faults.join(',') : 'None'} -> HTTP ${res.status}`
    );
  } catch (e) {
    console.warn('[WARN] API post failed:', e.message);
  }
}

async function pollLoop() {
  while (true) {
    if (port.isOpen) {
      try {
        await pollOnce();
      } catch (e) {
        console.warn('[WARN] Poll cycle failed:', e.message);
      }
    }
    await sleep(3000);
  }
}
