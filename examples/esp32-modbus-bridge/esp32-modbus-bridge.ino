/*
 * Sunny Side Up — ESP32 Modbus RTU → HTTP Bridge
 *
 * Reads Modbus RTU registers from a string inverter (or charge controller)
 * over RS-485 and exposes them as JSON on a tiny HTTP endpoint. The
 * `InverterPoller` on the Sunny Side Up server polls this endpoint via
 * `POLLER_URL=http://<esp32-ip>/api/telemetry` (typically every 2 s).
 *
 * Field shape (the poller accepts many aliases — these are the canonical
 * keys from `normalizeHttpReading`):
 *   {
 *     "solarVolts":    320.4,   // DC voltage at the array
 *     "solarAmps":       6.2,   // DC current at the array
 *     "inverterVolts": 240.1,   // AC output voltage (110 / 120 / 220 / 240)
 *     "inverterAmps":    8.3,   // AC output current
 *     "gridFreq":      60.02,   // Hz
 *     "panelTemp":        38,   // °C, optional
 *     "batterySoC":      72,    // %, optional
 *     "timestamp":   "2026-07-18T14:23:01.500Z"  // ISO 8601, optional
 *   }
 *
 * Watts are derived server-side as `solarVolts * solarAmps` /
 * `inverterVolts * inverterAmps` — DO NOT send `solarWatts` /
 * `inverterWatts`; the poller ignores those and recomputes from raw V/A
 * to keep a single source of truth for the dashboard.
 *
 * ────────────────────────────────────────────────────────────────────────
 * HARDWARE
 *   ESP32 (any dev board with USB-serial)
 *   MAX3485 / MAX485 TTL → RS-485 transceiver
 *     ESP32 TXD2 (GPIO17) → DI
 *     ESP32 RXD2 (GPIO16) → RO
 *     ESP32 GPIO4          → DE + RE (tie together for auto-direction)
 *   Inverter / MPPT controller's RS-485 bus (A+, B-, GND)
 *   120 Ω termination resistor across A/B at the bus end (NOT both ends)
 *   Fused 5 V or 12 V supply for the transceiver (per its datasheet)
 *
 *   ⚠️  HIGH VOLTAGE — see HARDWARE_INTEGRATION_GUIDE.md §1 before wiring.
 *   ⚠️  Galvanically isolate the ESP32 from any conductor that can carry
 *       PV or grid voltage. The MAX3485 reference ground should connect
 *       to the inverter's RS-485 GND ONLY — not to a mains earth.
 *
 * ────────────────────────────────────────────────────────────────────────
 * LIBRARIES
 *   ModbusMaster (by Doc Walker) — register parsing
 *   ArduinoJson (by Benoit Blanchon) — JSON serialization
 *
 * ────────────────────────────────────────────────────────────────────────
 * MODBUS REGISTER MAP
 *   This template assumes an EPEver / generic-compatible Tracer register
 *   map. Edit the addresses + scaling for your specific inverter.
 *   Reference: https://github.com/yaacov/ArduinoModbusSlave/blob/master/doc/Modbus_Application_Protocol_V1_1b3.pdf
 */

#include <WiFi.h>
#include <WebServer.h>
#include <ModbusMaster.h>
#include <ArduinoJson.h>

// ─── CONFIG ──────────────────────────────────────────────────────────────
const char* WIFI_SSID     = "your-ssid";
const char* WIFI_PASSWORD = "your-password";

// Modbus RTU over SoftwareSerial on the pins above. If your board has a
// second hardware UART free (GPIO17/16 on most ESP32s), you can drop the
// ModbusMaster-SoftSerial path and use Serial2 directly.
#define RXD2 16
#define TXD2 17
#define RS485_DE 4

// Slave ID 1 is the default for EPEver Tracer units; Victron SmartSolar is
// typically 0x01 too. Change if your hardware uses something different.
#define MODBUS_SLAVE_ID 0x01

// Register addresses (function 0x04 = read input registers). These are
// EPEver Tracer defaults; cross-check your inverter's manual.
#define REG_PV_VOLTAGE     0x3100   // V, scale ×0.01
#define REG_PV_CURRENT     0x3101   // A, scale ×0.01
#define REG_PV_POWER_LO    0x3102   // W low 16
#define REG_PV_POWER_HI    0x3103   // W high 16
// Inverter-side registers vary wildly between brands. If yours doesn't
// expose AC voltage/frequency over Modbus, you'll need a ZMPT101B voltage
// transformer on an ADC pin (Scenario B in the integration guide).
#define REG_INV_VOLTAGE    0x3110   // V, scale ×0.01
#define REG_INV_CURRENT    0x3111   // A, scale ×0.01
#define REG_INV_FREQ       0x3113   // Hz, scale ×0.01
#define REG_BAT_SOC        0x311A   // %, raw integer
#define REG_DEV_TEMP       0x311B   // °C, signed, raw

// How often the local Modbus poll runs. Doesn't need to be sub-second;
// the server poller smooths readings anyway. 1 s is a good cadence.
#define LOCAL_POLL_MS 1000
// ─────────────────────────────────────────────────────────────────────────

ModbusMaster node;
WebServer server(80);

uint16_t regs[8];   // scratch buffer for Modbus reads

// Manual DE/RE control on a single pin (HIGH = transmit, LOW = receive).
inline void rs485TxEnable()  { digitalWrite(RS485_DE, HIGH); }
inline void rs485RxEnable()  { digitalWrite(RS485_DE, LOW); }

// Pre/post-transmission callbacks for ModbusMaster's RS-485 helper.
void preTransmission()  { rs485TxEnable(); }
void postTransmission() { rs485RxEnable(); }

bool readInverterRegisters() {
  // Read 8 contiguous input registers starting at PV_VOLTAGE.
  uint8_t result = node.readInputRegisters(REG_PV_VOLTAGE, 8);
  if (result != node.ku8MBSuccess) {
    Serial.printf("[modbus] read failed: 0x%02X\n", result);
    return false;
  }
  for (uint8_t i = 0; i < 8; i++) {
    regs[i] = node.getResponseBuffer(i);
  }
  return true;
}

// Compute a signed 32-bit value from two 16-bit Modbus registers.
int32_t combinePower(int16_t lo, int16_t hi) {
  // The EPEver convention is "lo" register is signed low word, "hi" is
  // signed high word. Some inverters are unsigned — adjust if you get
  // negative numbers on a sunny day.
  return (int32_t)((uint16_t)hi << 16 | (uint16_t)lo);
}

String isoNow() {
  // ESP32 doesn't have an RTC by default; rely on NTP. Configure via:
  //   configTime(0, 0, "pool.ntp.org");
  // before WiFi connects. Fallback to uptime-derived timestamp if NTP
  // hasn't synced.
  struct tm timeinfo;
  if (getLocalTime(&timeinfo, 100)) {
    char buf[32];
    strftime(buf, sizeof(buf), "%Y-%m-%dT%H:%M:%S", &timeinfo);
    return String(buf);
  }
  return "";
}

void handleTelemetry() {
  StaticJsonDocument<256> doc;

  if (readInverterRegisters()) {
    // Modbus registers arrive scaled by ×0.01 for V/A/Hz — divide to get
    // engineering units. Power is already in watts.
    doc["solarVolts"]    = regs[0] / 100.0;
    doc["solarAmps"]     = regs[1] / 100.0;
    doc["inverterVolts"] = regs[4] / 100.0;
    doc["inverterAmps"]  = regs[5] / 100.0;
    doc["gridFreq"]      = regs[6] / 100.0;
    doc["batterySoC"]    = (int)regs[7];     // raw %
    // Optional: panel temp if your inverter exposes it on a different
    // register; otherwise drop a DS18B20 on OneWire and read it here.
    // doc["panelTemp"]   = ds18b20.readTempC();
  } else {
    // On read failure, return zeros with an explicit `notes` flag so the
    // dashboard can show "poller offline" instead of silently going stale.
    doc["notes"] = "modbus read failed";
  }

  String ts = isoNow();
  if (ts.length()) doc["timestamp"] = ts;

  String body;
  serializeJson(doc, body);
  server.send(200, "application/json", body);
}

void setup() {
  Serial.begin(115200);
  Serial2.begin(9600, SERIAL_8N1, RXD2, TXD2);   // RS-485 baud: 9600 8N1 is universal
  pinMode(RS485_DE, OUTPUT);
  rs485RxEnable();

  node.begin(MODBUS_SLAVE_ID, Serial2);
  node.preTransmission(preTransmission);
  node.postTransmission(postTransmission);

  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  Serial.print("[wifi] connecting");
  while (WiFi.status() != WL_CONNECTED) {
    delay(500);
    Serial.print(".");
  }
  Serial.printf("\n[wifi] %s\n", WiFi.localIP().toString().c_str());

  configTime(0, 0, "pool.ntp.org", "time.nist.gov");

  server.on("/api/telemetry", HTTP_GET, handleTelemetry);
  server.on("/api/health", HTTP_GET, []() {
    server.send(200, "text/plain", "ok");
  });
  server.begin();
}

unsigned long lastPoll = 0;

void loop() {
  server.handleClient();
  // (Read is on demand — server.handleClient above triggers the JSON
  // response, which performs a fresh Modbus read each time. No need for
  // a timer here; the server poller decides cadence.)
}
