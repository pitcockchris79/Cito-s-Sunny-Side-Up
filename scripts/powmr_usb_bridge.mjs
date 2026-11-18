#!/usr/bin/env node
/**
 * PowMr 24V 3000W Inverter USB Poller (Node.js ESM)
 * ==================================================
 * Works with the USB printer cable plugged directly into your laptop or PC.
 *
 * Requirements:
 *   npm install serialport @serialport/parser-readline
 *
 * Usage:
 *   node scripts/powmr_usb_bridge.mjs --port COM3
 *   node scripts/powmr_usb_bridge.mjs --port /dev/ttyUSB0
 */

import { SerialPort } from 'serialport';

const args = process.argv.slice(2);
const portIndex = args.indexOf('--port');
const portPath = portIndex !== -1 ? args[portIndex + 1] : (process.platform === 'win32' ? 'COM3' : '/dev/ttyUSB0');
const baudRate = 9600;
const apiUrl = 'http://localhost:3000/api/logs';

console.log(`Connecting to PowMr 24V Inverter on ${portPath} @ ${baudRate} BAUD 8N1...`);

const port = new SerialPort({
  path: portPath,
  baudRate,
  dataBits: 8,
  stopBits: 1,
  parity: 'none'
}, (err) => {
  if (err) {
    console.error(`[FAIL] Could not open port ${portPath}:`, err.message);
    process.exit(1);
  }
  console.log(`[OK] Serial Port Open! Polling PowMr 24V registers every 3s...`);
});

let buffer = Buffer.alloc(0);

port.on('data', async (chunk) => {
  buffer = Buffer.concat([buffer, chunk]);
  if (buffer.length >= 25 && buffer[1] === 0x03) {
    const batt_soc = buffer.readUInt16BE(3);
    const batt_v = Number((buffer.readUInt16BE(5) * 0.1).toFixed(1));
    const pv_v = Number((buffer.readUInt16BE(21) * 0.1).toFixed(1));
    const pv_a = Number((buffer.readUInt16BE(23) * 0.1).toFixed(1));
    const pv_w = Math.round(pv_v * pv_a);
    const ac_v = Number((buffer.readUInt16BE(27) * 0.1).toFixed(1));
    const grid_hz = Number((buffer.readUInt16BE(29) * 0.01).toFixed(2));
    const ac_w = buffer.readUInt16BE(31);
    const ac_a = ac_v > 0 ? Number((ac_w / ac_v).toFixed(2)) : 0;
    const eff = pv_w > 0 ? Number(((ac_w / pv_w) * 100).toFixed(1)) : 0;

    const logEntry = {
      id: `usb-${Date.now()}`,
      timestamp: new Date().toISOString(),
      solarVolts: pv_v,
      solarAmps: pv_a,
      solarWatts: pv_w,
      inverterVolts: ac_v,
      inverterAmps: ac_a,
      inverterWatts: ac_w,
      efficiency: eff,
      lossWatts: Math.max(0, pv_w - ac_w),
      gridFreq: grid_hz,
      batterySoC: Math.min(100, Math.max(0, batt_soc)),
      systemMode: 'hybrid',
      notes: `PowMr USB Node bridge: PV=${pv_v}V, Batt=${batt_v}V (${batt_soc}%), AC=${ac_w}W`
    };

    try {
      const res = await fetch(apiUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ logs: [logEntry] })
      });
      console.log(`[${new Date().toLocaleTimeString()}] PV: ${pv_v}V @ ${pv_a}A (${pv_w}W) -> AC: ${ac_v}V @ ${ac_w}W (${eff}% eff) -> Sent to API (${res.status})`);
    } catch (e) {
      console.warn(`[WARN] API post failed:`, e.message);
    }

    buffer = Buffer.alloc(0);
  }
});

// Periodic polling query: Read Holding Registers 0x0100..0x0115 (22 registers)
setInterval(() => {
  if (port.isOpen) {
    port.write(Buffer.from([0x01, 0x03, 0x01, 0x00, 0x00, 0x16, 0x44, 0x32]));
  }
}, 3000);
