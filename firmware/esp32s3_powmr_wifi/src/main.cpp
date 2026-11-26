/*
 * Sunny Side Up — ESP32-S3-N16R8 PowMr LMV3K24V-H Wi-Fi + USB-OTG Logger
 * =======================================================================
 * - Native ESP32-S3 USB-OTG Host driver for CH340/CH341 (1a86:7523 / 1a86:5523)
 *   at 9600 8N1 (plug PowMr USB Type-B cable into ESP32-S3 USB-OTG port!).
 *   Automatically falls back to UART2 (TX=GPIO17, RX=GPIO18) if no USB device.
 * - Polls PowMr LMV3K24V-H (SRNE Modbus RTU, 9600 8N1, Slave 1):
 *     * 0x0100..0x010F (Battery SoC, Volts, Amps, PV Volts/Amps/Watts, Mode)
 *     * 0x0210..0x021F (Machine State, DC Bus, Mains V/A/Hz, AC V/A/Hz/W, Load%)
 *     * 0x0220..0x0225 (DC-DC/MPPT Temp, Inverter Heatsink Temp)
 * - Persistent kWh counters saved to LittleFS (/kwh.json)
 * - Offline LittleFS buffer (/pending.jsonl) when laptop/server is offline;
 *   automatically replays & syncs to Sunny Side Up on reconnection.
 * - Dual Wi-Fi STA + AP mode:
 *     * STA connects to TP-LINK_5F97
 *     * AP "SunnySideUp-ESP32" (pass: sunnysideup) at http://192.168.4.1/
 */

#include <Arduino.h>
#include <WiFi.h>
#include <WebServer.h>
#include <HTTPClient.h>
#include <LittleFS.h>
#include <ArduinoJson.h>
#include <time.h>
#include "usb/usb_host.h"

// ===================== CONFIGURATION =====================
#include "secrets.h"

static const uint8_t MODBUS_SLAVE = 1;
static const int UART_RX_PIN      = 18;
static const int UART_TX_PIN      = 17;
static const uint32_t POLL_MS     = 5000;

static const char* KWH_FILE       = "/kwh.json";
static const char* SPOOL_FILE     = "/pending.jsonl";
static const char* CFG_FILE       = "/config.json";
static const size_t MAX_SPOOL_BYTES = 2 * 1024 * 1024;

// Runtime-configurable Wi-Fi & server settings (persisted in LittleFS /config.json)
struct RuntimeConfig {
  String wifiSsid = WIFI_SSID;
  String wifiPass = WIFI_PASS;
  String serverUrl = SERVER_URL;
  String apiToken = API_TOKEN;
} cfg;

void loadConfig() {
  if (!LittleFS.exists(CFG_FILE)) return;
  File f = LittleFS.open(CFG_FILE, "r");
  if (!f) return;
  JsonDocument doc;
  if (!deserializeJson(doc, f)) {
    if (doc["wifiSsid"].is<const char*>()) cfg.wifiSsid = doc["wifiSsid"].as<String>();
    if (doc["wifiPass"].is<const char*>()) cfg.wifiPass = doc["wifiPass"].as<String>();
    if (doc["serverUrl"].is<const char*>()) cfg.serverUrl = doc["serverUrl"].as<String>();
    if (doc["apiToken"].is<const char*>()) cfg.apiToken = doc["apiToken"].as<String>();
  }
  f.close();
}

void saveConfig() {
  File f = LittleFS.open(CFG_FILE, "w");
  if (!f) return;
  JsonDocument doc;
  doc["wifiSsid"] = cfg.wifiSsid;
  doc["wifiPass"] = cfg.wifiPass;
  doc["serverUrl"] = cfg.serverUrl;
  doc["apiToken"] = cfg.apiToken;
  serializeJson(doc, f);
  f.close();
}

// ===================== STATE =====================
WebServer web(80);
HardwareSerial InvSerial(2);

struct KwhState {
  double pvKwh = 0.0;
  double acTotalKwh = 0.0;
  double acMainsKwh = 0.0;
  double batteryUsedKwh = 0.0;
  uint32_t lastMs = 0;
  uint32_t lastSaveMs = 0;
} kwh;

String latestJson = "{}";
uint32_t lastPollMs = 0;
uint32_t bufferedCount = 0;
bool inverterOnline = false;

// ===================== USB-OTG HOST CH340 DRIVER =====================
static usb_host_client_handle_t usbClient = nullptr;
static usb_device_handle_t usbDev = nullptr;
static uint8_t epIn = 0x82;
static uint8_t epOut = 0x02;
static uint16_t epInMps = 32;
static volatile bool usbReady = false;
static usb_transfer_t* rxXfer = nullptr;
static usb_transfer_t* txXfer = nullptr;
static volatile bool txBusy = false;

// Simple RX ring buffer for USB-OTG bulk IN
static uint8_t usbRxRing[256];
static volatile size_t usbRxHead = 0;
static volatile size_t usbRxTail = 0;

static void usbRxPush(const uint8_t* data, size_t len) {
  for (size_t i = 0; i < len; i++) {
    size_t next = (usbRxHead + 1) % sizeof(usbRxRing);
    if (next != usbRxTail) {
      usbRxRing[usbRxHead] = data[i];
      usbRxHead = next;
    }
  }
}

static void usbRxClear() {
  usbRxTail = usbRxHead;
}

static int usbRxAvailable() {
  return (usbRxHead + sizeof(usbRxRing) - usbRxTail) % sizeof(usbRxRing);
}

static int usbRxRead() {
  if (usbRxTail == usbRxHead) return -1;
  uint8_t b = usbRxRing[usbRxTail];
  usbRxTail = (usbRxTail + 1) % sizeof(usbRxRing);
  return b;
}

static void usbRxCb(usb_transfer_t* xfer) {
  if (xfer->status == USB_TRANSFER_STATUS_COMPLETED && xfer->actual_num_bytes > 0) {
    usbRxPush(xfer->data_buffer, xfer->actual_num_bytes);
  }
  if (usbReady && usbDev) {
    usb_host_transfer_submit(xfer);
  }
}

static void usbTxCb(usb_transfer_t* xfer) {
  txBusy = false;
}

static void usbCtrlCb(usb_transfer_t* xfer) {
  SemaphoreHandle_t sem = (SemaphoreHandle_t)xfer->context;
  if (sem) xSemaphoreGive(sem);
}

static bool ch340CtrlOut(uint8_t req, uint16_t val, uint16_t idx) {
  if (!usbDev) return false;
  usb_transfer_t* xfer = nullptr;
  if (usb_host_transfer_alloc(8, 0, &xfer) != ESP_OK) return false;
  SemaphoreHandle_t sem = xSemaphoreCreateBinary();
  usb_setup_packet_t* setup = (usb_setup_packet_t*)xfer->data_buffer;
  setup->bmRequestType = 0x40; // Vendor | Device | OUT
  setup->bRequest = req;
  setup->wValue = val;
  setup->wIndex = idx;
  setup->wLength = 0;
  xfer->device_handle = usbDev;
  xfer->bEndpointAddress = 0;
  xfer->num_bytes = 8;
  xfer->callback = usbCtrlCb;
  xfer->context = sem;
  bool ok = false;
  if (usb_host_transfer_submit_control(usbClient, xfer) == ESP_OK) {
    ok = (xSemaphoreTake(sem, pdMS_TO_TICKS(500)) == pdTRUE);
  }
  vSemaphoreDelete(sem);
  usb_host_transfer_free(xfer);
  return ok;
}

static void ch340Configure9600() {
  // Standard CH340/CH341 init sequence for 9600 8N1
  ch340CtrlOut(0xA1, 0x0000, 0x0000); // init
  ch340CtrlOut(0x9A, 0x1312, 0xB282); // 9600 baud divisor/prescaler
  ch340CtrlOut(0x9A, 0x0F2C, 0x0008); // baud offset
  ch340CtrlOut(0x9A, 0x2518, 0x00C3); // LCR: 8N1, enable RX/TX
  ch340CtrlOut(0xA4, 0x0000, 0x0000); // modem control
}

static void usbClientEventCb(const usb_host_client_event_msg_t* event, void* arg) {
  if (event->event == USB_HOST_CLIENT_EVENT_NEW_DEV) {
    if (usb_host_device_open(usbClient, event->new_dev.address, &usbDev) == ESP_OK) {
      const usb_device_desc_t* desc = nullptr;
      if (usb_host_get_device_descriptor(usbDev, &desc) == ESP_OK && desc) {
        Serial.printf("[USB-OTG] Device attached VID=%04X PID=%04X\n", desc->idVendor, desc->idProduct);
      }
      if (usb_host_interface_claim(usbClient, usbDev, 0, 0) == ESP_OK) {
        const usb_config_desc_t* cfg = nullptr;
        if (usb_host_get_active_config_descriptor(usbDev, &cfg) == ESP_OK && cfg) {
          int off = 0;
          const usb_standard_desc_t* d = (const usb_standard_desc_t*)cfg;
          while (off < cfg->wTotalLength) {
            if (d->bDescriptorType == USB_B_DESCRIPTOR_TYPE_ENDPOINT) {
              const usb_ep_desc_t* ep = (const usb_ep_desc_t*)d;
              if ((ep->bmAttributes & 0x03) == USB_BM_ATTRIBUTES_XFER_BULK) {
                if (ep->bEndpointAddress & 0x80) {
                  epIn = ep->bEndpointAddress;
                  epInMps = ep->wMaxPacketSize;
                } else {
                  epOut = ep->bEndpointAddress;
                }
              }
            }
            off += d->bLength;
            d = (const usb_standard_desc_t*)((const uint8_t*)cfg + off);
          }
        }
        ch340Configure9600();
        if (!rxXfer) usb_host_transfer_alloc(epInMps, 0, &rxXfer);
        if (!txXfer) usb_host_transfer_alloc(64, 0, &txXfer);
        if (rxXfer) {
          rxXfer->device_handle = usbDev;
          rxXfer->bEndpointAddress = epIn;
          rxXfer->num_bytes = epInMps;
          rxXfer->callback = usbRxCb;
          usbReady = true;
          usb_host_transfer_submit(rxXfer);
          Serial.printf("[USB-OTG] CH340 ready (IN=0x%02X OUT=0x%02X)\n", epIn, epOut);
        }
      }
    }
  } else if (event->event == USB_HOST_CLIENT_EVENT_DEV_GONE) {
    Serial.println("[USB-OTG] Device disconnected");
    usbReady = false;
    if (usbDev) {
      usb_host_interface_release(usbClient, usbDev, 0);
      usb_host_device_close(usbClient, usbDev);
      usbDev = nullptr;
    }
  }
}

static void usbLibTask(void* arg) {
  while (true) {
    uint32_t flags = 0;
    usb_host_lib_handle_events(portMAX_DELAY, &flags);
  }
}

static void usbClientTask(void* arg) {
  while (true) {
    if (usbClient) usb_host_client_handle_events(usbClient, portMAX_DELAY);
    else vTaskDelay(pdMS_TO_TICKS(50));
  }
}

static void initUsbHost() {
  usb_host_config_t cfg = {
    .skip_phy_setup = false,
    .intr_flags = ESP_INTR_FLAG_LEVEL1,
  };
  if (usb_host_install(&cfg) != ESP_OK) {
    Serial.println("[USB-OTG] usb_host_install failed (using UART2 fallback)");
    return;
  }
  xTaskCreatePinnedToCore(usbLibTask, "usb_lib", 4096, nullptr, 5, nullptr, 0);
  usb_host_client_config_t ccfg = {
    .is_synchronous = false,
    .max_num_event_msg = 5,
    .async = {
      .client_event_callback = usbClientEventCb,
      .callback_arg = nullptr,
    },
  };
  if (usb_host_client_register(&ccfg, &usbClient) == ESP_OK) {
    xTaskCreatePinnedToCore(usbClientTask, "usb_cli", 4096, nullptr, 5, nullptr, 0);
    Serial.println("[USB-OTG] Host initialized — waiting for PowMr CH340...");
  }
}

static bool usbWrite(const uint8_t* data, size_t len) {
  if (!usbReady || !usbDev || !txXfer || len > 64) return false;
  uint32_t wait = millis() + 200;
  while (txBusy && millis() < wait) delay(1);
  memcpy(txXfer->data_buffer, data, len);
  txXfer->device_handle = usbDev;
  txXfer->bEndpointAddress = epOut;
  txXfer->num_bytes = len;
  txXfer->callback = usbTxCb;
  txBusy = true;
  return usb_host_transfer_submit(txXfer) == ESP_OK;
}

// ===================== MODBUS RTU =====================
uint16_t modbusCrc16(const uint8_t* data, size_t len) {
  uint16_t crc = 0xFFFF;
  for (size_t i = 0; i < len; i++) {
    crc ^= data[i];
    for (int b = 0; b < 8; b++) {
      if (crc & 1) crc = (crc >> 1) ^ 0xA001;
      else crc >>= 1;
    }
  }
  return crc;
}

bool modbusReadHolding(uint16_t addr, uint16_t qty, uint16_t* outRegs) {
  uint8_t req[8];
  req[0] = MODBUS_SLAVE;
  req[1] = 0x03;
  req[2] = (addr >> 8) & 0xFF;
  req[3] = addr & 0xFF;
  req[4] = (qty >> 8) & 0xFF;
  req[5] = qty & 0xFF;
  uint16_t crc = modbusCrc16(req, 6);
  req[6] = crc & 0xFF;
  req[7] = (crc >> 8) & 0xFF;

  bool useUsb = usbReady;
  if (useUsb) {
    usbRxClear();
    if (!usbWrite(req, 8)) return false;
  } else {
    while (InvSerial.available()) InvSerial.read();
    InvSerial.write(req, 8);
    InvSerial.flush();
  }

  size_t expectLen = 3 + qty * 2 + 2;
  uint8_t buf[128];
  size_t got = 0;
  uint32_t deadline = millis() + 500;

  while (millis() < deadline && got < expectLen && got < sizeof(buf)) {
    int c = useUsb ? usbRxRead() : (InvSerial.available() ? InvSerial.read() : -1);
    if (c >= 0) {
      buf[got++] = (uint8_t)c;
    } else {
      delay(2);
    }
  }

  if (got < expectLen || buf[0] != MODBUS_SLAVE || buf[1] != 0x03 || buf[2] != qty * 2) {
    return false;
  }
  uint16_t calc = modbusCrc16(buf, expectLen - 2);
  uint16_t wire = buf[expectLen - 2] | (buf[expectLen - 1] << 8);
  if (calc != wire) return false;

  for (uint16_t i = 0; i < qty; i++) {
    outRegs[i] = ((uint16_t)buf[3 + i * 2] << 8) | buf[4 + i * 2];
  }
  return true;
}

bool modbusWriteSingle(uint16_t addr, uint16_t value) {
  uint8_t req[8];
  req[0] = MODBUS_SLAVE;
  req[1] = 0x06;
  req[2] = (addr >> 8) & 0xFF;
  req[3] = addr & 0xFF;
  req[4] = (value >> 8) & 0xFF;
  req[5] = value & 0xFF;
  uint16_t crc = modbusCrc16(req, 6);
  req[6] = crc & 0xFF;
  req[7] = (crc >> 8) & 0xFF;

  bool useUsb = usbReady;
  if (useUsb) {
    usbRxClear();
    if (!usbWrite(req, 8)) return false;
  } else {
    while (InvSerial.available()) InvSerial.read();
    InvSerial.write(req, 8);
    InvSerial.flush();
  }

  uint8_t buf[16];
  size_t got = 0;
  uint32_t deadline = millis() + 500;
  while (millis() < deadline && got < 8) {
    int c = useUsb ? usbRxRead() : (InvSerial.available() ? InvSerial.read() : -1);
    if (c >= 0) buf[got++] = (uint8_t)c;
    else delay(2);
  }
  return (got >= 8 && buf[0] == MODBUS_SLAVE && buf[1] == 0x06);
}

void processPendingCommands() {
  if (WiFi.status() != WL_CONNECTED || !inverterOnline) return;
  HTTPClient http;
  http.begin(CMD_URL);
  http.setTimeout(2500);
  if (strlen(API_TOKEN) > 0) {
    http.addHeader("Authorization", String("Bearer ") + API_TOKEN);
  }
  int code = http.GET();
  if (code != 200) {
    http.end();
    return;
  }
  String body = http.getString();
  http.end();

  JsonDocument doc;
  if (deserializeJson(doc, body)) return;
  JsonArray cmds = doc["commands"].as<JsonArray>();
  if (cmds.isNull() || cmds.size() == 0) return;

  JsonDocument ackDoc;
  JsonArray results = ackDoc["results"].to<JsonArray>();
  for (JsonObject cmd : cmds) {
    uint16_t addr = cmd["addr"] | 0;
    uint16_t val  = cmd["value"] | 0;
    const char* id = cmd["id"] | "";
    bool ok = modbusWriteSingle(addr, val);
    Serial.printf("[CMD] Write 0x%04X = %u -> %s\n", addr, val, ok ? "OK" : "FAIL");
    JsonObject r = results.add<JsonObject>();
    r["id"] = id;
    r["addr"] = addr;
    r["value"] = val;
    r["ok"] = ok;
    delay(120);
  }

  String ackPayload;
  serializeJson(ackDoc, ackPayload);
  HTTPClient ackHttp;
  ackHttp.begin(CMD_ACK_URL);
  ackHttp.setTimeout(2500);
  ackHttp.addHeader("Content-Type", "application/json");
  if (strlen(API_TOKEN) > 0) {
    ackHttp.addHeader("Authorization", String("Bearer ") + API_TOKEN);
  }
  ackHttp.POST(ackPayload);
  ackHttp.end();
}

// ===================== PERSISTENCE =====================
void loadKwh() {
  if (!LittleFS.exists(KWH_FILE)) return;
  File f = LittleFS.open(KWH_FILE, "r");
  if (!f) return;
  JsonDocument doc;
  if (!deserializeJson(doc, f)) {
    kwh.pvKwh = doc["pvKwh"] | 0.0;
    kwh.acTotalKwh = doc["acTotalKwh"] | 0.0;
    kwh.acMainsKwh = doc["acMainsKwh"] | 0.0;
    kwh.batteryUsedKwh = doc["batteryUsedKwh"] | 0.0;
  }
  f.close();
}

void saveKwh() {
  File f = LittleFS.open(KWH_FILE, "w");
  if (!f) return;
  JsonDocument doc;
  doc["pvKwh"] = kwh.pvKwh;
  doc["acTotalKwh"] = kwh.acTotalKwh;
  doc["acMainsKwh"] = kwh.acMainsKwh;
  doc["batteryUsedKwh"] = kwh.batteryUsedKwh;
  serializeJson(doc, f);
  f.close();
  kwh.lastSaveMs = millis();
}

void updateKwh(float solarW, float acW, float mainsW, float battV, float battA) {
  uint32_t now = millis();
  if (kwh.lastMs == 0) {
    kwh.lastMs = now;
    return;
  }
  double dtSec = (now - kwh.lastMs) / 1000.0;
  kwh.lastMs = now;
  if (dtSec <= 0 || dtSec > 60.0) return;
  double hrs = dtSec / 3600.0;
  if (solarW > 0) kwh.pvKwh += (solarW * hrs) / 1000.0;
  if (acW > 0) kwh.acTotalKwh += (acW * hrs) / 1000.0;
  if (mainsW > 0) kwh.acMainsKwh += (mainsW * hrs) / 1000.0;
  if (battV > 0 && battA > 0) kwh.batteryUsedKwh += (battV * battA * hrs) / 1000.0;
  if (now - kwh.lastSaveMs > 30000) saveKwh();
}

void spoolAppend(const String& line) {
  if (LittleFS.exists(SPOOL_FILE)) {
    File chk = LittleFS.open(SPOOL_FILE, "r");
    size_t sz = chk ? chk.size() : 0;
    if (chk) chk.close();
    if (sz >= MAX_SPOOL_BYTES) return;
  }
  File f = LittleFS.open(SPOOL_FILE, "a");
  if (f) {
    f.println(line);
    f.close();
    bufferedCount++;
  }
}

bool postBatch(const String& jsonArrayBody) {
  if (WiFi.status() != WL_CONNECTED || cfg.serverUrl.isEmpty()) return false;
  HTTPClient http;
  http.begin(cfg.serverUrl);
  http.setTimeout(3500);
  http.addHeader("Content-Type", "application/json");
  if (cfg.apiToken.length() > 0) {
    http.addHeader("Authorization", String("Bearer ") + cfg.apiToken);
  }
  String payload = "{\"logs\":[" + jsonArrayBody + "]}";
  int code = http.POST(payload);
  http.end();
  return (code >= 200 && code < 300);
}

void flushSpool() {
  if (WiFi.status() != WL_CONNECTED || !LittleFS.exists(SPOOL_FILE)) return;
  File f = LittleFS.open(SPOOL_FILE, "r");
  if (!f) return;

  String batch = "";
  int count = 0;
  String remaining = "";
  while (f.available()) {
    String line = f.readStringUntil('\n');
    line.trim();
    if (line.isEmpty()) continue;
    if (count < 25) {
      if (count > 0) batch += ",";
      batch += line;
      count++;
    } else {
      remaining += line + "\n";
    }
  }
  f.close();

  if (count == 0) {
    LittleFS.remove(SPOOL_FILE);
    bufferedCount = 0;
    return;
  }

  if (postBatch(batch)) {
    if (remaining.length() > 0) {
      File wf = LittleFS.open(SPOOL_FILE, "w");
      if (wf) {
        wf.print(remaining);
        wf.close();
      }
      bufferedCount = (bufferedCount > (uint32_t)count) ? (bufferedCount - count) : 0;
    } else {
      LittleFS.remove(SPOOL_FILE);
      bufferedCount = 0;
    }
    Serial.printf("[SYNC] Flushed %d buffered readings to Sunny Side Up\n", count);
  }
}

String isoNow() {
  struct tm ti;
  if (getLocalTime(&ti, 50)) {
    char buf[32];
    strftime(buf, sizeof(buf), "%Y-%m-%dT%H:%M:%SZ", &ti);
    return String(buf);
  }
  return "1970-01-01T00:00:00Z";
}

// ===================== MINI SUNNY SIDE UP WEB UI (AP + STA) =====================
static const char MINI_UI_HTML[] PROGMEM = R"rawliteral(
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Cito's Sunny Side Up — Mini ESP32-S3</title>
<style>
  *{box-sizing:border-box;margin:0;padding:0}
  body{background:#0a0b0d;color:#e2e8f0;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;padding:14px;max-width:960px;margin:0 auto}
  .hdr{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px;background:#111318;border:1px solid #1e293b;padding:12px 14px;margin-bottom:12px}
  .brand{font-size:13px;font-weight:700;letter-spacing:.12em;color:#fff;text-transform:uppercase}
  .brand span{color:#eab308;font-size:10px;border:1px solid rgba(234,179,8,.35);background:rgba(234,179,8,.1);padding:2px 6px;margin-left:6px}
  .pill{font-size:10px;font-weight:700;padding:4px 9px;border:1px solid #334155;text-transform:uppercase;display:inline-flex;align-items:center;gap:6px}
  .pill.ok{color:#34d399;border-color:rgba(52,211,153,.45);background:rgba(16,185,129,.12)}
  .pill.wait{color:#fbbf24;border-color:rgba(251,191,36,.4);background:rgba(245,158,11,.1)}
  .dot{width:7px;height:7px;border-radius:50%;background:currentColor}
  .grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:10px;margin-bottom:12px}
  .card{background:#111318;border:1px solid #1e293b;padding:12px 14px}
  .lbl{font-size:9px;color:#64748b;text-transform:uppercase;letter-spacing:.1em;margin-bottom:6px;display:flex;justify-content:space-between}
  .val{font-size:26px;font-weight:700;color:#fff;line-height:1.1}
  .sub{font-size:10px;color:#94a3b8;margin-top:6px}
  .bar{height:5px;background:#1e293b;margin-top:8px;overflow:hidden}
  .bar>div{height:100%;background:#10b981;transition:width .3s}
  .y{color:#eab308}.g{color:#34d399}.a{color:#f59e0b}.b{color:#38bdf8}.r{color:#fb7185}
  .strip{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:8px;margin-bottom:12px}
  .mini{background:#111318;border:1px solid #1e293b;padding:9px 11px}
  .mini .v{font-size:14px;font-weight:700;margin-top:3px}
  canvas{width:100%;height:130px;display:block;background:#0d0f14;border:1px solid #1e293b}
  .foot{font-size:9px;color:#64748b;display:flex;flex-wrap:wrap;justify-content:space-between;gap:6px;margin-top:10px}
</style>
</head>
<body>
  <div class="hdr">
    <div class="brand">Cito's Sunny Side Up <span>MINI · ESP32-S3</span></div>
    <div id="pill" class="pill wait"><span class="dot"></span><span id="pTxt">CONNECTING...</span></div>
  </div>

  <div class="grid">
    <div class="card">
      <div class="lbl"><span>Solar PV</span><span class="y">DC INPUT</span></div>
      <div class="val y"><span id="pvW">0</span> W</div>
      <div class="sub"><span id="pvV">0.0</span> V · <span id="pvA">0.0</span> A</div>
    </div>
    <div class="card">
      <div class="lbl"><span>Inverter AC</span><span class="g" id="modeTag">HYBRID</span></div>
      <div class="val g"><span id="acW">0</span> W</div>
      <div class="sub"><span id="acV">0.0</span> V · <span id="acHz">0.00</span> Hz · Load <span id="loadP">0</span>%</div>
    </div>
    <div class="card">
      <div class="lbl"><span>Battery Bank</span><span class="b" id="battSt">IDLE</span></div>
      <div class="val b"><span id="soc">--</span>%</div>
      <div class="sub"><span id="battV">0.0</span> V · <span id="battA">0.0</span> A</div>
      <div class="bar"><div id="socBar" style="width:0%"></div></div>
    </div>
    <div class="card">
      <div class="lbl"><span>Mains / Grid</span><span class="a">UTILITY</span></div>
      <div class="val a"><span id="mV">0.0</span> V</div>
      <div class="sub"><span id="mHz">0.00</span> Hz · <span id="mW">0</span> W · <span id="mA">0.0</span> A</div>
    </div>
  </div>

  <div class="strip">
    <div class="mini"><div class="lbl">PV kWh</div><div class="v y" id="kPv">0.000</div></div>
    <div class="mini"><div class="lbl">Inverter AC kWh</div><div class="v g" id="kAc">0.000</div></div>
    <div class="mini"><div class="lbl">Mains kWh</div><div class="v a" id="kM">0.000</div></div>
    <div class="mini"><div class="lbl">Battery Used kWh</div><div class="v b" id="kB">0.000</div></div>
    <div class="mini"><div class="lbl">Heatsink / MPPT</div><div class="v r"><span id="tInv">0.0</span>° / <span id="tMppt">0.0</span>°C</div></div>
    <div class="mini"><div class="lbl">DC Bus</div><div class="v" id="busV">0.0 V</div></div>
  </div>

  <div class="card">
    <div class="lbl"><span>Live Power &amp; Battery Sparkline</span><span>PV (Yellow) · AC (Green) · Batt V (Blue)</span></div>
    <canvas id="cv" width="800" height="130"></canvas>
  </div>

  <details class="card" style="margin-top:12px">
    <summary class="lbl" style="cursor:pointer;margin:0"><span>Inverter Settings (Direct Modbus 0x06)</span><span class="g">CLICK TO CONFIGURE</span></summary>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:8px;margin-top:10px;font-size:10px">
      <label>Output Priority (0xE204)<select id="sOutP" style="width:100%;margin-top:3px;background:#0a0b0d;border:1px solid #334155;color:#fff;padding:5px;font-family:inherit"><option value="0">0 - Solar First (SOL)</option><option value="1">1 - Utility First (UTI)</option><option value="2" selected>2 - SBU (Solar->Batt->Grid)</option></select></label>
      <label>Charger Priority (0xE20F)<select id="sChgP" style="width:100%;margin-top:3px;background:#0a0b0d;border:1px solid #334155;color:#fff;padding:5px;font-family:inherit"><option value="0">0 - Solar First (CSO)</option><option value="1">1 - Utility First</option><option value="2" selected>2 - Solar + Utility (SNU)</option><option value="3">3 - Only Solar (OSO)</option></select></label>
      <label>Max Total Charge A (0xE001)<input id="sMaxC" type="number" value="80" min="10" max="80" step="5" style="width:100%;margin-top:3px;background:#0a0b0d;border:1px solid #334155;color:#fff;padding:5px;font-family:inherit"></label>
      <label>Max PV Charge A (0xE20A)<input id="sPvC" type="number" value="60" min="0" max="80" step="5" style="width:100%;margin-top:3px;background:#0a0b0d;border:1px solid #334155;color:#fff;padding:5px;font-family:inherit"></label>
      <label>Max AC Charge A (0xE205)<input id="sAcC" type="number" value="40" min="0" max="60" step="5" style="width:100%;margin-top:3px;background:#0a0b0d;border:1px solid #334155;color:#fff;padding:5px;font-family:inherit"></label>
      <label>AC Input Range (0xE206)<select id="sAcIn" style="width:100%;margin-top:3px;background:#0a0b0d;border:1px solid #334155;color:#fff;padding:5px;font-family:inherit"><option value="0">0 - APL (Wide)</option><option value="1" selected>1 - UPS (Tight)</option></select></label>
      <label>AC Output V (0xE208)<select id="sAcV" style="width:100%;margin-top:3px;background:#0a0b0d;border:1px solid #334155;color:#fff;padding:5px;font-family:inherit"><option value="1100">110 V</option><option value="1200" selected>120 V</option></select></label>
      <label>AC Output Hz (0xE209)<select id="sAcHz" style="width:100%;margin-top:3px;background:#0a0b0d;border:1px solid #334155;color:#fff;padding:5px;font-family:inherit"><option value="5000">50 Hz</option><option value="6000" selected>60 Hz</option></select></label>
      <label>Bulk Voltage 24V (0xE009)<input id="sBulk" type="number" value="27.0" step="0.1" style="width:100%;margin-top:3px;background:#0a0b0d;border:1px solid #334155;color:#fff;padding:5px;font-family:inherit"></label>
      <label>Float Voltage 24V (0xE00A)<input id="sFloat" type="number" value="25.6" step="0.1" style="width:100%;margin-top:3px;background:#0a0b0d;border:1px solid #334155;color:#fff;padding:5px;font-family:inherit"></label>
      <label>Low Cutoff 24V (0xE00E)<input id="sCut" type="number" value="21.8" step="0.1" style="width:100%;margin-top:3px;background:#0a0b0d;border:1px solid #334155;color:#fff;padding:5px;font-family:inherit"></label>
      <label>Buzzer / Alarm (0xE20D)<select id="sBuz" style="width:100%;margin-top:3px;background:#0a0b0d;border:1px solid #334155;color:#fff;padding:5px;font-family:inherit"><option value="1" selected>1 - On</option><option value="0">0 - Muted</option></select></label>
    </div>
    <button onclick="applyInv()" style="margin-top:10px;background:#10b981;color:#000;border:0;padding:6px 14px;font-family:inherit;font-size:10px;font-weight:700;text-transform:uppercase;cursor:pointer">Write to Inverter Now</button>
    <span id="iMsg" style="margin-left:10px;font-size:10px;color:#34d399"></span>
  </details>

  <details class="card" style="margin-top:12px">
    <summary class="lbl" style="cursor:pointer;margin:0"><span>Wi-Fi &amp; Server Setup (Plug-and-Play Config)</span><span class="y">CLICK TO CONFIGURE</span></summary>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:8px;margin-top:10px">
      <input id="cSsid" placeholder="Wi-Fi SSID" style="background:#0a0b0d;border:1px solid #334155;color:#fff;padding:6px 8px;font-family:inherit;font-size:11px">
      <input id="cPass" type="password" placeholder="Wi-Fi Password" style="background:#0a0b0d;border:1px solid #334155;color:#fff;padding:6px 8px;font-family:inherit;font-size:11px">
      <input id="cUrl" placeholder="Server URL (http://.../api/logs)" style="background:#0a0b0d;border:1px solid #334155;color:#fff;padding:6px 8px;font-family:inherit;font-size:11px">
      <input id="cTok" placeholder="API Token (optional)" style="background:#0a0b0d;border:1px solid #334155;color:#fff;padding:6px 8px;font-family:inherit;font-size:11px">
    </div>
    <button onclick="saveCfg()" style="margin-top:10px;background:#eab308;color:#000;border:0;padding:6px 14px;font-family:inherit;font-size:10px;font-weight:700;text-transform:uppercase;cursor:pointer">Save &amp; Reboot ESP32</button>
    <span id="cMsg" style="margin-left:10px;font-size:10px;color:#34d399"></span>
  </details>

  <div class="foot">
    <span id="netInfo">Wi-Fi: --</span>
    <span id="syncInfo">Last Update: --</span>
  </div>

<script>
const hist = { pv: [], ac: [], bv: [] };
function draw() {
  const c = document.getElementById('cv'), ctx = c.getContext('2d');
  const w = c.width, h = c.height;
  ctx.clearRect(0, 0, w, h);
  ctx.strokeStyle = '#1e293b'; ctx.lineWidth = 1;
  for (let i = 1; i < 4; i++) { ctx.beginPath(); ctx.moveTo(0, h*i/4); ctx.lineTo(w, h*i/4); ctx.stroke(); }
  const plot = (arr, color, maxV) => {
    if (arr.length < 2) return;
    ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.beginPath();
    arr.forEach((v, i) => {
      const x = (i / (arr.length - 1)) * w;
      const y = h - Math.min(1, Math.max(0, v / maxV)) * (h - 12) - 6;
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    });
    ctx.stroke();
  };
  const maxW = Math.max(200, ...hist.pv, ...hist.ac);
  plot(hist.pv, '#eab308', maxW);
  plot(hist.ac, '#34d399', maxW);
  plot(hist.bv, '#38bdf8', 35);
}

async function tick() {
  try {
    const r = await fetch('/api/status');
    const s = await r.json();
    const d = s.latest || {};
    const ex = d.extra || {};
    const pill = document.getElementById('pill');
    pill.className = 'pill ' + (s.inverterOnline ? 'ok' : 'wait');
    document.getElementById('pTxt').textContent = (s.inverterOnline ? 'ONLINE · ' : 'WAITING · ') + s.transport;
    document.getElementById('pvW').textContent = Math.round(d.solarWatts || 0);
    document.getElementById('pvV').textContent = (d.solarVolts || 0).toFixed(1);
    document.getElementById('pvA').textContent = (d.solarAmps || 0).toFixed(1);
    document.getElementById('acW').textContent = Math.round(d.inverterWatts || 0);
    document.getElementById('acV').textContent = (d.inverterVolts || 0).toFixed(1);
    document.getElementById('acHz').textContent = (ex.acFreq || d.gridFreq || 0).toFixed(2);
    document.getElementById('loadP').textContent = Math.round(ex.loadPct || 0);
    document.getElementById('modeTag').textContent = ex.mode || 'HYBRID';
    const soc = d.batterySoC != null ? Math.round(d.batterySoC) : '--';
    document.getElementById('soc').textContent = soc;
    document.getElementById('socBar').style.width = (typeof soc === 'number' ? soc : 0) + '%';
    const bv = d.batteryVolts || 0, ba = d.batteryAmps || 0;
    document.getElementById('battV').textContent = bv.toFixed(1);
    document.getElementById('battA').textContent = ba.toFixed(1);
    document.getElementById('battSt').textContent = Math.abs(ba) < 0.2 ? 'IDLE' : (ba < 0 ? 'CHARGING' : 'DISCHARGING');
    document.getElementById('mV').textContent = (ex.mainsVolts || 0).toFixed(1);
    document.getElementById('mHz').textContent = (ex.gridFreq || d.gridFreq || 0).toFixed(2);
    document.getElementById('mW').textContent = Math.round(ex.mainsWatts || 0);
    document.getElementById('mA').textContent = (ex.mainsAmps || 0).toFixed(1);
    document.getElementById('kPv').textContent = (s.pvKwh || 0).toFixed(3);
    document.getElementById('kAc').textContent = (s.acTotalKwh || 0).toFixed(3);
    document.getElementById('kM').textContent = (s.acMainsKwh || 0).toFixed(3);
    document.getElementById('kB').textContent = (s.batteryUsedKwh || 0).toFixed(3);
    document.getElementById('tInv').textContent = (ex.heatsinkTempC || d.panelTemp || 0).toFixed(1);
    document.getElementById('tMppt').textContent = (ex.dcdcTempC || 0).toFixed(1);
    document.getElementById('busV').textContent = (ex.busVolts || 0).toFixed(1) + ' V';
    document.getElementById('netInfo').textContent = 'STA: ' + s.staIp + ' | AP: ' + s.apIp + ' | Offline Buffer: ' + s.buffered;
    document.getElementById('syncInfo').textContent = 'Updated: ' + new Date().toLocaleTimeString();
    hist.pv.push(d.solarWatts || 0); hist.ac.push(d.inverterWatts || 0); hist.bv.push(bv);
    if (hist.pv.length > 60) { hist.pv.shift(); hist.ac.shift(); hist.bv.shift(); }
    draw();
  } catch (e) {}
}
async function applyInv() {
  const to12 = v => Math.round((parseFloat(v) / 2.0) * 10);
  const writes = [
    { addr: 0xE204, value: parseInt(document.getElementById('sOutP').value) },
    { addr: 0xE20F, value: parseInt(document.getElementById('sChgP').value) },
    { addr: 0xE001, value: Math.round(parseFloat(document.getElementById('sMaxC').value) * 10) },
    { addr: 0xE20A, value: Math.round(parseFloat(document.getElementById('sPvC').value) * 10) },
    { addr: 0xE205, value: Math.round(parseFloat(document.getElementById('sAcC').value) * 10) },
    { addr: 0xE206, value: parseInt(document.getElementById('sAcIn').value) },
    { addr: 0xE208, value: parseInt(document.getElementById('sAcV').value) },
    { addr: 0xE209, value: parseInt(document.getElementById('sAcHz').value) },
    { addr: 0xE009, value: to12(document.getElementById('sBulk').value) },
    { addr: 0xE00A, value: to12(document.getElementById('sFloat').value) },
    { addr: 0xE00E, value: to12(document.getElementById('sCut').value) },
    { addr: 0xE20D, value: parseInt(document.getElementById('sBuz').value) },
  ];
  document.getElementById('iMsg').textContent = 'Writing registers...';
  try {
    const r = await fetch('/api/inverter/write', { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({ writes }) });
    const d = await r.json();
    document.getElementById('iMsg').textContent = 'Applied ' + d.okCount + '/' + d.total + ' registers!';
  } catch (e) {
    document.getElementById('iMsg').textContent = 'Write error';
  }
}
async function saveCfg() {
  const body = {
    wifiSsid: document.getElementById('cSsid').value.trim(),
    wifiPass: document.getElementById('cPass').value,
    serverUrl: document.getElementById('cUrl').value.trim(),
    apiToken: document.getElementById('cTok').value.trim(),
  };
  document.getElementById('cMsg').textContent = 'Saving & rebooting...';
  try {
    await fetch('/api/config', { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify(body) });
  } catch (e) {}
}
fetch('/api/config').then(r=>r.json()).then(c=>{
  if (c.wifiSsid) document.getElementById('cSsid').value = c.wifiSsid;
  if (c.serverUrl) document.getElementById('cUrl').value = c.serverUrl;
}).catch(()=>{});
tick();
setInterval(tick, 3000);
</script>
</body>
</html>
)rawliteral";

void handleRoot() {
  web.send_P(200, "text/html", MINI_UI_HTML);
}

void handleApiLatest() {
  web.send(200, "application/json", latestJson);
}

void handleApiStatus() {
  String out = "{\"staIp\":\"" + String(WiFi.status() == WL_CONNECTED ? WiFi.localIP().toString() : "Disconnected") +
               "\",\"apIp\":\"" + WiFi.softAPIP().toString() +
               "\",\"transport\":\"" + String(usbReady ? "USB-OTG (CH340)" : "UART2") +
               "\",\"inverterOnline\":" + String(inverterOnline ? "true" : "false") +
               ",\"buffered\":" + String(bufferedCount) +
               ",\"pvKwh\":" + String(kwh.pvKwh, 4) +
               ",\"acTotalKwh\":" + String(kwh.acTotalKwh, 4) +
               ",\"acMainsKwh\":" + String(kwh.acMainsKwh, 4) +
               ",\"batteryUsedKwh\":" + String(kwh.batteryUsedKwh, 4) +
               ",\"latest\":" + latestJson + "}";
  web.send(200, "application/json", out);
}

void handleApiInverterWrite() {
  JsonDocument doc;
  if (deserializeJson(doc, web.arg("plain"))) {
    web.send(400, "application/json", "{\"error\":\"invalid json\"}");
    return;
  }
  JsonArray writes = doc["writes"].as<JsonArray>();
  int total = 0, okCount = 0;
  for (JsonObject w : writes) {
    uint16_t addr = w["addr"] | 0;
    uint16_t val  = w["value"] | 0;
    total++;
    if (modbusWriteSingle(addr, val)) okCount++;
    delay(100);
  }
  web.send(200, "application/json", "{\"ok\":true,\"okCount\":" + String(okCount) + ",\"total\":" + String(total) + "}");
}

void handleApiConfig() {
  if (web.method() == HTTP_POST) {
    JsonDocument doc;
    if (!deserializeJson(doc, web.arg("plain"))) {
      if (doc["wifiSsid"].is<const char*>()) cfg.wifiSsid = doc["wifiSsid"].as<String>();
      if (doc["wifiPass"].is<const char*>()) cfg.wifiPass = doc["wifiPass"].as<String>();
      if (doc["serverUrl"].is<const char*>()) cfg.serverUrl = doc["serverUrl"].as<String>();
      if (doc["apiToken"].is<const char*>()) cfg.apiToken = doc["apiToken"].as<String>();
      saveConfig();
      web.send(200, "application/json", "{\"ok\":true,\"rebooting\":true}");
      delay(400);
      ESP.restart();
      return;
    }
    web.send(400, "application/json", "{\"error\":\"invalid json\"}");
    return;
  }
  JsonDocument doc;
  doc["wifiSsid"] = cfg.wifiSsid;
  doc["serverUrl"] = cfg.serverUrl;
  String out;
  serializeJson(doc, out);
  web.send(200, "application/json", out);
}

// ===================== MAIN =====================
void setup() {
  Serial.begin(115200);
  delay(500);
  Serial.println("\n=== Sunny Side Up ESP32-S3-N16R8 USB-OTG Logger ===");

  if (!LittleFS.begin(true)) {
    Serial.println("[!] LittleFS mount failed");
  } else {
    loadConfig();
    loadKwh();
  }

  InvSerial.begin(9600, SERIAL_8N1, UART_RX_PIN, UART_TX_PIN);
  initUsbHost();

  WiFi.mode(WIFI_AP_STA);
  WiFi.softAP(AP_SSID, AP_PASS);
  Serial.printf("[AP] SSID=%s IP=%s\n", AP_SSID, WiFi.softAPIP().toString().c_str());

  if (cfg.wifiSsid.length() > 0) {
    WiFi.begin(cfg.wifiSsid.c_str(), cfg.wifiPass.c_str());
    Serial.printf("[STA] Connecting to %s...\n", cfg.wifiSsid.c_str());
  }

  configTime(0, 0, "pool.ntp.org", "time.nist.gov");

  web.on("/", handleRoot);
  web.on("/api/latest", handleApiLatest);
  web.on("/api/status", handleApiStatus);
  web.on("/api/config", HTTP_ANY, handleApiConfig);
  web.on("/api/inverter/write", HTTP_POST, handleApiInverterWrite);
  web.begin();
}

void pollInverter() {
  uint16_t b0[16] = {0};
  uint16_t b1[16] = {0};
  uint16_t b2[6]  = {0};

  if (!modbusReadHolding(0x0100, 16, b0)) {
    inverterOnline = false;
    return;
  }
  inverterOnline = true;
  // PowMr/SRNE needs a short inter-frame turnaround gap between Modbus reads
  delay(80);
  bool hasInv = modbusReadHolding(0x0210, 16, b1);
  if (!hasInv) {
    delay(80);
    hasInv = modbusReadHolding(0x0210, 16, b1);
  }
  delay(80);
  bool hasTmp = modbusReadHolding(0x0220, 6, b2);

  float battSoc = b0[0];
  float battV   = b0[1] * 0.1f;
  int16_t battARaw = (int16_t)b0[2];
  float battA   = battARaw * 0.1f;
  float pvV     = b0[7] * 0.1f;
  float pvA     = b0[8] * 0.1f;
  float pvW     = b0[9];
  int modeCode  = b0[11];

  int machineState = hasInv ? b1[0] : 5;
  float busV       = hasInv ? b1[2] * 0.1f : 0;
  float mainsV     = hasInv ? b1[3] * 0.1f : 0;
  float mainsA     = hasInv ? b1[4] * 0.1f : 0;
  float gridHz     = hasInv ? b1[5] * 0.01f : 0;
  float acV        = hasInv ? b1[6] * 0.1f : 0;
  float acA        = hasInv ? b1[7] * 0.1f : 0;
  float acHz       = hasInv ? b1[8] * 0.01f : 0;
  float acChgA     = hasInv ? b1[9] * 0.1f : 0;
  float acW        = hasInv ? b1[11] : 0;
  float loadPct    = hasInv ? b1[15] : 0;

  float dcdcC      = hasTmp ? b2[0] * 0.1f : 0;
  float heatsinkC  = hasTmp ? b2[1] * 0.1f : 0;

  bool mainsBypass = (machineState == 4);
  float mainsW     = mainsBypass ? acW : (mainsV * mainsA);

  updateKwh(pvW, acW, mainsW, battV, battA);

  JsonDocument doc;
  doc["id"] = String("esp32-") + String((uint64_t)millis());
  doc["timestamp"] = isoNow();
  doc["solarVolts"] = pvV;
  doc["solarAmps"] = pvA;
  doc["solarWatts"] = pvW;
  doc["inverterVolts"] = acV;
  doc["inverterAmps"] = acA;
  doc["inverterWatts"] = acW;
  float battChgW = (battA < 0) ? (battV * fabs(battA)) : 0.0f;
  float battDisW = (battA > 0) ? (battV * battA) : 0.0f;
  float totalDcInW = pvW + battDisW;
  float usefulOutW = acW + battChgW;
  float effPct = (totalDcInW > 5.0f && usefulOutW > 0.0f) ? min(97.5f, (usefulOutW / totalDcInW) * 100.0f) : 0.0f;
  doc["efficiency"] = round(effPct * 10.0f) / 10.0f;
  doc["lossWatts"] = max(0.0f, totalDcInW - usefulOutW);
  doc["batteryVolts"] = battV;
  doc["batteryAmps"] = battA;
  if (battSoc >= 5) doc["batterySoC"] = battSoc;
  doc["gridFreq"] = gridHz;
  doc["panelTemp"] = heatsinkC;
  doc["systemMode"] = "hybrid";
  doc["notes"] = usbReady ? "ESP32-S3 USB-OTG PowMr Logger" : "ESP32-S3 UART2 PowMr Logger";

  JsonObject ex = doc["extra"].to<JsonObject>();
  ex["machineState"] = machineState;
  ex["inverterModeCode"] = modeCode;
  ex["mode"] = mainsBypass ? "MAINS BYPASS" : "INVERTER / BATTERY";
  ex["mainsBypass"] = mainsBypass;
  ex["inverterOn"] = (machineState == 5 || machineState == 6);
  ex["batteryVolts"] = battV;
  ex["batteryAmps"] = battA;
  ex["batteryChargeRate"] = max(0.0f, -battA);
  ex["mainsVolts"] = mainsV;
  ex["mainsAmps"] = mainsA;
  ex["mainsWatts"] = mainsW;
  ex["gridFreq"] = gridHz;
  ex["acChargeAmps"] = acChgA;
  ex["inverterVolts"] = acV;
  ex["inverterStageAmps"] = acA;
  ex["inverterStageWatts"] = mainsBypass ? 0.0 : acW;
  ex["acOutputWatts"] = acW;
  ex["acFreq"] = acHz;
  ex["loadPct"] = loadPct;
  ex["loadPercent"] = loadPct;
  ex["busVolts"] = busV;
  ex["dcdcTempC"] = dcdcC;
  ex["mpptHeatsinkC"] = dcdcC;
  ex["heatsinkTempC"] = heatsinkC;
  ex["inverterHeatsinkC"] = heatsinkC;
  ex["pvVolts"] = pvV;
  ex["pvAmps"] = pvA;
  ex["pvWatts"] = pvW;
  ex["solarOutputTarget"] = (pvW > 0) ? "BATTERY" : "IDLE";
  ex["pvKwh"] = kwh.pvKwh;
  ex["acTotalKwh"] = kwh.acTotalKwh;
  ex["acMainsKwh"] = kwh.acMainsKwh;
  ex["batteryUsedKwh"] = kwh.batteryUsedKwh;

  latestJson = "";
  serializeJson(doc, latestJson);

  if (postBatch(latestJson)) {
    flushSpool();
    processPendingCommands();
  } else {
    spoolAppend(latestJson);
  }
}

void loop() {
  web.handleClient();
  if (millis() - lastPollMs >= POLL_MS) {
    lastPollMs = millis();
    pollInverter();
  }
}
