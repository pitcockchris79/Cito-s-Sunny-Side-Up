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
#include <stdarg.h>
#include <WiFi.h>
#include <WiFiUdp.h>
#include <WebServer.h>
#include <HTTPClient.h>
#include <LittleFS.h>
#include <ArduinoJson.h>
#include <ArduinoOTA.h>
#include <Update.h>
#include <Preferences.h>
#include <time.h>
#include <esp_idf_version.h>
#include <esp_task_wdt.h>
#include <esp_system.h>
#include "usb/usb_host.h"

// ===================== CONFIGURATION =====================
#include "secrets.h"

static const uint8_t MODBUS_SLAVE = 1;
static const int UART_RX_PIN      = 18;
static const int UART_TX_PIN      = 17;
static const uint32_t POLL_MS     = 5000;

static const char* KWH_FILE       = "/kwh.json";
static const char* SPOOL_FILE     = "/pending.jsonl";
static const size_t MAX_SPOOL_BYTES = 2 * 1024 * 1024;

// Watchdog thresholds (ms)
static const uint32_t HW_WDT_TIMEOUT_SEC     = 30;      // Hardware freeze WDT
static const uint32_t WIFI_RECONNECT_MS      = 30000;   // Soft Wi-Fi reconnect attempt
static const uint32_t WIFI_FAIL_REBOOT_MS    = 120000;  // Reboot if Wi-Fi stays down 2 min
static const uint32_t SERVER_FAIL_REBOOT_MS  = 180000;  // Reboot if server push fails 3 min (zombie Wi-Fi)
static const uint32_t INV_FAIL_REBOOT_MS     = 90000;   // Reboot if USB-OTG/Modbus stays dead 90s
static const uint32_t WDT_REBOOT_COOLDOWN_MS = 900000;  // Max 1 automatic watchdog reset per 15 min

// Persists across ESP.restart() in RTC memory (cleared on cold power-on)
RTC_NOINIT_ATTR static uint32_t rtcWdtMagic;
RTC_NOINIT_ATTR static uint32_t rtcWdtRebootCount;
RTC_NOINIT_ATTR static uint8_t  rtcWdtCooldownActive;
static const uint32_t RTC_WDT_MAGIC_VAL = 0x57445431;

// ===================== RUNTIME CONFIG (NVS Preferences, fallback to secrets.h) =====================
Preferences prefs;
String cfgWifiSsid;
String cfgWifiPass;
String cfgServerBase; // e.g. http://192.168.1.100:3100
String cfgApiToken;
String cfgOtaPass;
String cfgProtocol;   // "powmr_srne" (default) | "voltronic_qpigs"
uint32_t cfgBaud = 9600;

static String deriveBaseUrl(const char* fullLogsUrl) {
  String s = String(fullLogsUrl);
  int idx = s.indexOf("/api/");
  if (idx > 0) return s.substring(0, idx);
  return s;
}

static void loadRuntimeConfig() {
  prefs.begin("ssu", true);
  cfgWifiSsid   = prefs.getString("wifi_ssid", WIFI_SSID);
  cfgWifiPass   = prefs.getString("wifi_pass", WIFI_PASS);
  cfgServerBase = prefs.getString("srv_base", deriveBaseUrl(SERVER_URL));
  cfgApiToken   = prefs.getString("api_token", API_TOKEN);
  cfgOtaPass    = prefs.getString("ota_pass", OTA_PASS);
  cfgProtocol   = prefs.getString("inv_proto", "powmr_srne");
  uint32_t defaultBaud = (cfgProtocol == "voltronic_qpigs") ? 2400
                       : (cfgProtocol == "luxpower_eg4") ? 19200 : 9600;
  cfgBaud       = prefs.getUInt("inv_baud", defaultBaud);
  prefs.end();
  while (cfgServerBase.endsWith("/")) cfgServerBase.remove(cfgServerBase.length() - 1);
  if (cfgBaud != 2400 && cfgBaud != 9600 && cfgBaud != 19200) cfgBaud = defaultBaud;
}

static String urlLogs()   { return cfgServerBase + "/api/logs"; }
static String urlCmds()   { return cfgServerBase + "/api/inverter/commands"; }
static String urlCmdAck() { return cfgServerBase + "/api/inverter/commands/ack"; }

// ===================== STATE =====================
WebServer web(80);
WiFiUDP discoveryUdp;
static const uint16_t DISCOVERY_UDP_PORT = 41337;
uint32_t lastBeaconMs = 0;
uint32_t lastDiscoverTryMs = 0;
HardwareSerial InvSerial(2);

struct KwhState {
  double pvKwh = 0.0;
  double acTotalKwh = 0.0;
  double acMainsKwh = 0.0;
  double acBypassKwh = 0.0;
  double acChargeKwh = 0.0;
  double batteryUsedKwh = 0.0;
  uint32_t lastMs = 0;
  uint32_t lastSaveMs = 0;
} kwh;

String latestJson = "{}";
String latestRawFrame = "";
uint32_t lastPollMs = 0;
uint32_t bufferedCount = 0;
bool inverterOnline = false;

// Connection watchdog timestamps
uint32_t lastWifiOkMs = 0;
uint32_t lastWifiReconnectTryMs = 0;
uint32_t lastServerOkMs = 0;
uint32_t lastInverterOkMs = 0;

// ===================== IN-MEMORY SYSTEM LOG RING BUFFER =====================
static const size_t SYSLOG_CAP = 80;
static const size_t SYSLOG_LINE_LEN = 144;
static char sysLogBuf[SYSLOG_CAP][SYSLOG_LINE_LEN];
static size_t sysLogHead = 0;
static size_t sysLogCount = 0;

static void sysLog(const char* fmt, ...) {
  char msg[120];
  va_list ap;
  va_start(ap, fmt);
  vsnprintf(msg, sizeof(msg), fmt, ap);
  va_end(ap);

  uint32_t sec = millis() / 1000;
  char line[SYSLOG_LINE_LEN];
  snprintf(line, sizeof(line), "[%02lu:%02lu:%02lu] %s",
           (unsigned long)(sec / 3600),
           (unsigned long)((sec % 3600) / 60),
           (unsigned long)(sec % 60),
           msg);

  Serial.println(line);
  strncpy(sysLogBuf[sysLogHead], line, SYSLOG_LINE_LEN - 1);
  sysLogBuf[sysLogHead][SYSLOG_LINE_LEN - 1] = '\0';
  sysLogHead = (sysLogHead + 1) % SYSLOG_CAP;
  if (sysLogCount < SYSLOG_CAP) sysLogCount++;
}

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

static void ch340ConfigureBaud(uint32_t baud) {
  // Standard CH340/CH341 init sequence for 8N1 at selected baud (9600 default, 2400 for Voltronic PI30)
  uint16_t divVal = 0xB282; // 9600 baud
  if (baud == 2400)       divVal = 0xD981;
  else if (baud == 19200) divVal = 0xD982;
  ch340CtrlOut(0xA1, 0x0000, 0x0000); // init
  ch340CtrlOut(0x9A, 0x1312, divVal); // baud divisor/prescaler
  ch340CtrlOut(0x9A, 0x0F2C, 0x0008); // baud offset
  ch340CtrlOut(0x9A, 0x2518, 0x00C3); // LCR: 8N1, enable RX/TX
  ch340CtrlOut(0xA4, 0x0000, 0x0000); // modem control
}

static void usbClientEventCb(const usb_host_client_event_msg_t* event, void* arg) {
  if (event->event == USB_HOST_CLIENT_EVENT_NEW_DEV) {
    if (usb_host_device_open(usbClient, event->new_dev.address, &usbDev) == ESP_OK) {
      const usb_device_desc_t* desc = nullptr;
      if (usb_host_get_device_descriptor(usbDev, &desc) == ESP_OK && desc) {
        sysLog("[USB-OTG] Device attached VID=%04X PID=%04X", desc->idVendor, desc->idProduct);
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
        ch340ConfigureBaud(cfgBaud);
        if (!rxXfer) usb_host_transfer_alloc(epInMps, 0, &rxXfer);
        if (!txXfer) usb_host_transfer_alloc(64, 0, &txXfer);
        if (rxXfer) {
          rxXfer->device_handle = usbDev;
          rxXfer->bEndpointAddress = epIn;
          rxXfer->num_bytes = epInMps;
          rxXfer->callback = usbRxCb;
          usbReady = true;
          usb_host_transfer_submit(rxXfer);
          sysLog("[USB-OTG] CH340 ready (IN=0x%02X OUT=0x%02X)", epIn, epOut);
        }
      }
    }
  } else if (event->event == USB_HOST_CLIENT_EVENT_DEV_GONE) {
    sysLog("[USB-OTG] Device disconnected");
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

bool modbusReadRegs(uint8_t fc, uint16_t addr, uint16_t qty, uint16_t* outRegs) {
  uint8_t req[8];
  req[0] = MODBUS_SLAVE;
  req[1] = fc;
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
  if (expectLen > sizeof(buf)) return false;
  size_t got = 0;
  uint32_t deadline = millis() + 600;

  while (millis() < deadline && got < expectLen) {
    int c = useUsb ? usbRxRead() : (InvSerial.available() ? InvSerial.read() : -1);
    if (c >= 0) {
      buf[got++] = (uint8_t)c;
    } else {
      delay(2);
    }
  }

  if (got < expectLen || buf[0] != MODBUS_SLAVE || buf[1] != fc || buf[2] != qty * 2) {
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

bool modbusReadHolding(uint16_t addr, uint16_t qty, uint16_t* outRegs) {
  return modbusReadRegs(0x03, addr, qty, outRegs);
}

bool modbusReadInput(uint16_t addr, uint16_t qty, uint16_t* outRegs) {
  return modbusReadRegs(0x04, addr, qty, outRegs);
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

bool processPendingCommands() {
  if (WiFi.status() != WL_CONNECTED || !inverterOnline) return false;
  HTTPClient http;
  http.begin(urlCmds());
  http.setTimeout(2500);
  if (cfgApiToken.length() > 0) {
    http.addHeader("Authorization", "Bearer " + cfgApiToken);
  }
  int code = http.GET();
  if (code != 200) {
    http.end();
    return false;
  }
  String body = http.getString();
  http.end();

  JsonDocument doc;
  if (deserializeJson(doc, body)) return false;
  JsonArray cmds = doc["commands"].as<JsonArray>();
  if (cmds.isNull() || cmds.size() == 0) return false;

  JsonDocument ackDoc;
  JsonArray results = ackDoc["results"].to<JsonArray>();
  for (JsonObject cmd : cmds) {
    uint16_t addr = cmd["addr"] | 0;
    uint16_t val  = cmd["value"] | 0;
    const char* id = cmd["id"] | "";
    bool ok = modbusWriteSingle(addr, val);
    sysLog("[CMD] Write 0x%04X = %u -> %s", addr, val, ok ? "OK" : "FAIL");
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
  ackHttp.begin(urlCmdAck());
  ackHttp.setTimeout(2500);
  ackHttp.addHeader("Content-Type", "application/json");
  if (cfgApiToken.length() > 0) {
    ackHttp.addHeader("Authorization", "Bearer " + cfgApiToken);
  }
  ackHttp.POST(ackPayload);
  ackHttp.end();
  return true;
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
    kwh.acBypassKwh = doc["acBypassKwh"] | 0.0;
    kwh.acChargeKwh = doc["acChargeKwh"] | 0.0;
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
  doc["acBypassKwh"] = kwh.acBypassKwh;
  doc["acChargeKwh"] = kwh.acChargeKwh;
  doc["batteryUsedKwh"] = kwh.batteryUsedKwh;
  serializeJson(doc, f);
  f.close();
  kwh.lastSaveMs = millis();
}

void updateKwh(float solarW, float acW, float mainsW, float bypassW, float acChgW, float battV, float battA) {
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
  if (bypassW > 0) kwh.acBypassKwh += (bypassW * hrs) / 1000.0;
  if (acChgW > 0) kwh.acChargeKwh += (acChgW * hrs) / 1000.0;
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

int postBatchCode(const String& jsonArrayBody) {
  if (WiFi.status() != WL_CONNECTED) return -1;
  HTTPClient http;
  http.begin(urlLogs());
  http.setTimeout(3500);
  http.addHeader("Content-Type", "application/json");
  if (cfgApiToken.length() > 0) {
    http.addHeader("Authorization", "Bearer " + cfgApiToken);
  }
  String payload = "{\"logs\":[" + jsonArrayBody + "]}";
  int code = http.POST(payload);
  http.end();
  return code;
}

bool postBatch(const String& jsonArrayBody) {
  int code = postBatchCode(jsonArrayBody);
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
    if (line.isEmpty() || !line.startsWith("{") || !line.endsWith("}")) continue;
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

  int code = postBatchCode(batch);
  if ((code >= 200 && code < 300) || code == 400) {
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
    if (code == 400) {
      sysLog("[SYNC] Dropped %d corrupt spool line(s) (HTTP 400)", count);
    } else {
      sysLog("[SYNC] Flushed %d buffered readings to Sunny Side Up", count);
    }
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
<title>Mini Sunny Side Up — ESP32-S3</title>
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
    <div class="brand">Sunny Side Up <span>MINI · ESP32-S3</span></div>
    <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
      <a href="/setup" class="pill" style="color:#38bdf8;border-color:rgba(56,189,248,.4);text-decoration:none">WI-FI SETUP</a>
      <a href="/logs" class="pill" style="color:#94a3b8;text-decoration:none">SYSTEM LOGS</a>
      <a href="/update" class="pill" style="color:#eab308;border-color:rgba(234,179,8,.4);text-decoration:none">OTA UPDATE</a>
      <div id="pill" class="pill wait"><span class="dot"></span><span id="pTxt">CONNECTING...</span></div>
    </div>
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
    <div class="mini"><div class="lbl">Charge Stage</div><div class="v y" id="chgSt">--</div></div>
    <div class="mini"><div class="lbl">PV→Batt (Ibuck)</div><div class="v y" id="pvBatA">0.0 A</div></div>
    <div class="mini"><div class="lbl">Heatsink / MPPT</div><div class="v r"><span id="tInv">0.0</span>° / <span id="tMppt">0.0</span>°C</div></div>
    <div class="mini"><div class="lbl">DC Bus</div><div class="v" id="busV">0.0 V</div></div>
    <div class="mini"><div class="lbl">PV / AC kWh</div><div class="v g"><span id="kPv">0.00</span> / <span id="kAc">0.00</span></div></div>
    <div class="mini"><div class="lbl">Faults</div><div class="v g" id="fltTxt">CLEAR</div></div>
  </div>

  <div class="card">
    <div class="lbl"><span>Live Power &amp; Battery Sparkline</span><span>PV (Yellow) · AC (Green) · Batt V (Blue)</span></div>
    <canvas id="cv" width="800" height="130"></canvas>
  </div>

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
    document.getElementById('chgSt').textContent = ex.chargeStateLabel || '--';
    document.getElementById('pvBatA').textContent = (ex.pvBattChargeAmps || 0).toFixed(1) + ' A';
    document.getElementById('kPv').textContent = (s.pvKwh || 0).toFixed(2);
    document.getElementById('kAc').textContent = (s.acTotalKwh || 0).toFixed(2);
    const fltEl = document.getElementById('fltTxt');
    const fc = ex.faultCodes || '';
    fltEl.textContent = fc ? ('ERR ' + fc) : 'CLEAR';
    fltEl.className = 'v ' + (fc ? 'r' : 'g');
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
tick();
setInterval(tick, 3000);
</script>
</body>
</html>
)rawliteral";

static const char LOGS_UI_HTML[] PROGMEM = R"rawliteral(
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>System Logs — ESP32-S3</title>
<style>
  *{box-sizing:border-box;margin:0;padding:0}
  body{background:#0a0b0d;color:#e2e8f0;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;padding:14px;max-width:960px;margin:0 auto}
  .hdr{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px;background:#111318;border:1px solid #1e293b;padding:12px 14px;margin-bottom:12px}
  .brand{font-size:13px;font-weight:700;letter-spacing:.12em;color:#fff;text-transform:uppercase}
  .brand span{color:#eab308;font-size:10px;border:1px solid rgba(234,179,8,.35);background:rgba(234,179,8,.1);padding:2px 6px;margin-left:6px}
  .btns{display:flex;gap:8px;flex-wrap:wrap}
  .btn{font-family:inherit;font-size:10px;font-weight:700;padding:5px 10px;border:1px solid #334155;background:#1a1c20;color:#e2e8f0;text-transform:uppercase;text-decoration:none;cursor:pointer}
  .btn:hover{border-color:#eab308;color:#fff}
  .meta{font-size:10px;color:#94a3b8;margin-bottom:10px;display:flex;flex-wrap:wrap;gap:14px}
  pre{background:#111318;border:1px solid #1e293b;padding:12px;font-size:11px;line-height:1.5;color:#cbd5e1;overflow-x:auto;min-height:60vh;max-height:75vh;overflow-y:auto;white-space:pre-wrap;word-break:break-word}
</style>
</head>
<body>
  <div class="hdr">
    <div class="brand">System Logs <span>ESP32-S3</span></div>
    <div class="btns">
      <a href="/" class="btn">&larr; Dashboard</a>
      <button class="btn" onclick="loadLogs()">Refresh</button>
      <button class="btn" onclick="clearLogs()">Clear</button>
    </div>
  </div>
  <div class="meta" id="meta">Loading status...</div>
  <pre id="out">Loading logs...</pre>
<script>
async function loadLogs() {
  try {
    const [lr, sr] = await Promise.all([fetch('/api/logs'), fetch('/api/status')]);
    const txt = await lr.text();
    const el = document.getElementById('out');
    el.textContent = txt || '(no logs yet)';
    el.scrollTop = el.scrollHeight;
    if (sr.ok) {
      const s = await sr.json();
      document.getElementById('meta').textContent =
        'Uptime: ' + s.uptimeSec + 's | Reset Reason: ' + s.resetReason +
        ' | WDT Reboots: ' + (s.wdtReboots || 0) +
        ' | Cooldown: ' + (s.wdtCooldownSec || 0) + 's | Transport: ' + s.transport +
        ' | STA: ' + s.staIp;
    }
  } catch (e) {}
}
async function clearLogs() {
  await fetch('/api/logs/clear', { method: 'POST' });
  loadLogs();
}
loadLogs();
setInterval(loadLogs, 3000);
</script>
</body>
</html>
)rawliteral";

void handleRoot() {
  web.send_P(200, "text/html", MINI_UI_HTML);
}

void handleLogsPage() {
  web.send_P(200, "text/html", LOGS_UI_HTML);
}

void handleApiLogs() {
  String out;
  out.reserve(sysLogCount * 64);
  size_t start = (sysLogCount < SYSLOG_CAP) ? 0 : sysLogHead;
  for (size_t i = 0; i < sysLogCount; i++) {
    size_t idx = (start + i) % SYSLOG_CAP;
    out += sysLogBuf[idx];
    out += '\n';
  }
  web.send(200, "text/plain", out);
}

void handleApiLogsClear() {
  sysLogHead = 0;
  sysLogCount = 0;
  sysLog("[SYS] Log buffer cleared");
  web.send(200, "application/json", "{\"ok\":true}");
}

static const char OTA_UI_HTML[] PROGMEM = R"rawliteral(
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>OTA Firmware Update — ESP32-S3</title>
<style>
  *{box-sizing:border-box;margin:0;padding:0}
  body{background:#0a0b0d;color:#e2e8f0;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;padding:14px;max-width:680px;margin:0 auto}
  .hdr{display:flex;justify-content:space-between;align-items:center;gap:8px;background:#111318;border:1px solid #1e293b;padding:12px 14px;margin-bottom:14px}
  .brand{font-size:13px;font-weight:700;letter-spacing:.12em;color:#fff;text-transform:uppercase}
  .brand span{color:#eab308;font-size:10px;border:1px solid rgba(234,179,8,.35);background:rgba(234,179,8,.1);padding:2px 6px;margin-left:6px}
  .btn{font-family:inherit;font-size:11px;font-weight:700;padding:8px 14px;border:1px solid #334155;background:#1a1c20;color:#e2e8f0;text-transform:uppercase;text-decoration:none;cursor:pointer}
  .btn.pri{background:#eab308;color:#0a0b0d;border-color:#ca8a04}
  .card{background:#111318;border:1px solid #1e293b;padding:18px;display:flex;flex-direction:column;gap:14px}
  input[type=file]{background:#0a0b0d;border:1px solid #334155;padding:10px;color:#cbd5e1;font-family:inherit;font-size:11px}
  .bar{height:8px;background:#1e293b;overflow:hidden}
  .bar>div{height:100%;width:0%;background:#10b981;transition:width .15s}
  #msg{font-size:11px;color:#94a3b8}
</style>
</head>
<body>
  <div class="hdr">
    <div class="brand">OTA Firmware Update <span>ESP32-S3</span></div>
    <a href="/" class="btn">&larr; Dashboard</a>
  </div>
  <div class="card">
    <p style="font-size:11px;color:#94a3b8;line-height:1.5">
      Select <code>firmware.bin</code> (built at <code>.pio/build/esp32-s3-n16r8/firmware.bin</code>) to flash wirelessly.
      kWh counters are saved automatically before reboot.
    </p>
    <input type="file" id="fw" accept=".bin">
    <div class="bar"><div id="prog"></div></div>
    <div style="display:flex;justify-content:space-between;align-items:center">
      <span id="msg">Ready</span>
      <button class="btn pri" id="go" onclick="upload()">Flash Firmware</button>
    </div>
  </div>
<script>
function upload() {
  const f = document.getElementById('fw').files[0];
  if (!f) { document.getElementById('msg').textContent = 'Select a .bin file first.'; return; }
  const btn = document.getElementById('go');
  btn.disabled = true;
  document.getElementById('msg').textContent = 'Uploading ' + f.name + '...';
  const fd = new FormData();
  fd.append('firmware', f, f.name);
  const xhr = new XMLHttpRequest();
  xhr.open('POST', '/update', true);
  xhr.upload.onprogress = (e) => {
    if (e.lengthComputable) {
      const pct = Math.round((e.loaded / e.total) * 100);
      document.getElementById('prog').style.width = pct + '%';
      document.getElementById('msg').textContent = 'Flashing: ' + pct + '%';
    }
  };
  xhr.onload = () => {
    if (xhr.status === 200) {
      document.getElementById('prog').style.width = '100%';
      document.getElementById('msg').textContent = 'Update complete! Rebooting ESP32-S3...';
      setTimeout(() => location.href = '/', 7000);
    } else {
      document.getElementById('msg').textContent = 'Update failed: ' + xhr.responseText;
      btn.disabled = false;
    }
  };
  xhr.onerror = () => {
    document.getElementById('msg').textContent = 'Connection dropped during upload.';
    btn.disabled = false;
  };
  xhr.send(fd);
}
</script>
</body>
</html>
)rawliteral";

void handleOtaPage() {
  if (cfgOtaPass.length() > 0 && !web.authenticate("admin", cfgOtaPass.c_str())) {
    return web.requestAuthentication();
  }
  web.send_P(200, "text/html", OTA_UI_HTML);
}

void handleOtaUpload() {
  if (cfgOtaPass.length() > 0 && !web.authenticate("admin", cfgOtaPass.c_str())) {
    return;
  }
  HTTPUpload& upload = web.upload();
  esp_task_wdt_reset();
  if (upload.status == UPLOAD_FILE_START) {
    sysLog("[OTA] Web upload start: %s", upload.filename.c_str());
    saveKwh();
    if (!Update.begin(UPDATE_SIZE_UNKNOWN)) {
      Update.printError(Serial);
      sysLog("[OTA] Update.begin failed");
    }
  } else if (upload.status == UPLOAD_FILE_WRITE) {
    if (Update.write(upload.buf, upload.currentSize) != upload.currentSize) {
      Update.printError(Serial);
    }
  } else if (upload.status == UPLOAD_FILE_END) {
    if (Update.end(true)) {
      sysLog("[OTA] Web upload success (%u bytes) — rebooting", upload.totalSize);
    } else {
      Update.printError(Serial);
      sysLog("[OTA] Update.end failed");
    }
  }
}

void handleOtaDone() {
  if (cfgOtaPass.length() > 0 && !web.authenticate("admin", cfgOtaPass.c_str())) {
    return web.requestAuthentication();
  }
  bool ok = !Update.hasError();
  web.send(ok ? 200 : 500, "text/plain", ok ? "OK" : "FAIL");
  if (ok) {
    delay(300);
    ESP.restart();
  }
}

static const char SETUP_UI_HTML[] PROGMEM = R"rawliteral(
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Wi-Fi &amp; Server Setup — Sunny Side Up ESP32-S3</title>
<style>
  *{box-sizing:border-box;margin:0;padding:0}
  body{background:#0a0b0d;color:#e2e8f0;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;padding:14px;max-width:640px;margin:0 auto}
  .hdr{display:flex;justify-content:space-between;align-items:center;gap:8px;background:#111318;border:1px solid #1e293b;padding:12px 14px;margin-bottom:14px}
  .brand{font-size:13px;font-weight:700;letter-spacing:.12em;color:#fff;text-transform:uppercase}
  .brand span{color:#38bdf8;font-size:10px;border:1px solid rgba(56,189,248,.35);background:rgba(56,189,248,.1);padding:2px 6px;margin-left:6px}
  .card{background:#111318;border:1px solid #1e293b;padding:18px;display:flex;flex-direction:column;gap:12px}
  label{display:flex;flex-direction:column;gap:5px;font-size:10px;font-weight:700;color:#94a3b8;text-transform:uppercase}
  input{background:#0a0b0d;border:1px solid #334155;padding:9px 10px;color:#fff;font-family:inherit;font-size:12px}
  .btn{font-family:inherit;font-size:11px;font-weight:700;padding:9px 14px;border:1px solid #334155;background:#1a1c20;color:#e2e8f0;text-transform:uppercase;text-decoration:none;cursor:pointer}
  .btn.pri{background:#10b981;color:#0a0b0d;border-color:#059669}
  #msg{font-size:11px;color:#94a3b8}
</style>
</head>
<body>
  <div class="hdr">
    <div class="brand">Wi-Fi &amp; Server Setup <span>NVS</span></div>
    <a href="/" class="btn">&larr; Dashboard</a>
  </div>
  <form class="card" onsubmit="saveCfg(event)">
    <label>Home Wi-Fi SSID<input id="ssid" required placeholder="Your Wi-Fi Name"></label>
    <label>Wi-Fi Password<input id="pass" type="password" placeholder="Leave blank to keep existing"></label>
    <label>Sunny Side Up Server URL (Leave blank for Auto-Discovery)<input id="srv" placeholder="auto (finds Sunny Side Up on LAN automatically)"></label>
    <label>Inverter Protocol (Universal Firmware)
      <select id="proto" style="background:#0a0b0d;border:1px solid #334155;padding:9px 10px;color:#fff;font-family:inherit;font-size:12px">
        <option value="powmr_srne">PowMr / SRNE / Sungoldpower (Modbus RTU · 9600)</option>
        <option value="voltronic_qpigs">Voltronic / Axpert / MPP / EG4 3000EHV (PI30 QPIGS · 2400)</option>
        <option value="luxpower_eg4">EG4 / LuxPower 6000XP / 18kPV (Modbus FC04 · 19200)</option>
        <option value="deye_solark">Deye / Sol-Ark / SunSynk (Modbus FC03 · 9600)</option>
        <option value="growatt_modbus">Growatt SPF / MIN / SPH (Modbus FC04 · 9600)</option>
      </select>
    </label>
    <label>Server API Token (Optional)<input id="tok" type="password" placeholder="Leave blank if API_TOKEN disabled"></label>
    <label>OTA / Setup Admin Password<input id="ota" type="password" placeholder="Leave blank to keep existing"></label>
    <div style="display:flex;justify-content:space-between;align-items:center;margin-top:6px">
      <span id="msg">Stored permanently in ESP32 NVS flash.</span>
      <button class="btn pri" type="submit">Save &amp; Reboot</button>
    </div>
  </form>
<script>
fetch('/api/config').then(r=>r.json()).then(c=>{
  document.getElementById('ssid').value = c.wifiSsid || '';
  document.getElementById('srv').value = c.serverBase || '';
  document.getElementById('proto').value = c.protocol || 'powmr_srne';
}).catch(()=>{});
async function saveCfg(e) {
  e.preventDefault();
  document.getElementById('msg').textContent = 'Saving to NVS...';
  const proto = document.getElementById('proto').value;
  const r = await fetch('/api/config', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      wifiSsid: document.getElementById('ssid').value.trim(),
      wifiPass: document.getElementById('pass').value,
      serverBase: document.getElementById('srv').value.trim(),
      protocol: proto,
      baud: proto === 'voltronic_qpigs' ? 2400 : (proto === 'luxpower_eg4' ? 19200 : 9600),
      apiToken: document.getElementById('tok').value,
      otaPass: document.getElementById('ota').value,
    })
  });
  if (r.ok) {
    document.getElementById('msg').textContent = 'Saved! Rebooting ESP32-S3...';
    setTimeout(() => location.href = '/', 6000);
  } else {
    document.getElementById('msg').textContent = 'Save failed (HTTP ' + r.status + ')';
  }
}
</script>
</body>
</html>
)rawliteral";

void handleSetupPage() {
  web.send_P(200, "text/html", SETUP_UI_HTML);
}

void handleApiConfigGet() {
  JsonDocument doc;
  doc["wifiSsid"] = cfgWifiSsid;
  doc["serverBase"] = cfgServerBase;
  doc["protocol"] = cfgProtocol;
  doc["baud"] = cfgBaud;
  doc["hasApiToken"] = cfgApiToken.length() > 0;
  doc["hasOtaPass"] = cfgOtaPass.length() > 0;
  String out;
  serializeJson(doc, out);
  web.send(200, "application/json", out);
}

void handleApiConfigPost() {
  JsonDocument doc;
  if (deserializeJson(doc, web.arg("plain"))) {
    web.send(400, "application/json", "{\"error\":\"Invalid JSON\"}");
    return;
  }
  String ssid  = doc["wifiSsid"] | "";
  String pass  = doc["wifiPass"] | "";
  String srv   = doc["serverBase"] | "";
  String proto = doc["protocol"] | cfgProtocol;
  uint32_t defaultB = (proto == "voltronic_qpigs") ? 2400U : (proto == "luxpower_eg4" ? 19200U : 9600U);
  uint32_t baud = doc["baud"] | defaultB;
  String tok   = doc["apiToken"] | "";
  String ota   = doc["otaPass"] | "";
  if (ssid.isEmpty()) {
    web.send(400, "application/json", "{\"error\":\"wifiSsid is required\"}");
    return;
  }
  while (srv.endsWith("/")) srv.remove(srv.length() - 1);
  if (srv.equalsIgnoreCase("auto")) srv = "";
  if (proto != "powmr_srne" && proto != "voltronic_qpigs" && proto != "luxpower_eg4" &&
      proto != "deye_solark" && proto != "growatt_modbus") {
    proto = "powmr_srne";
  }

  prefs.begin("ssu", false);
  prefs.putString("wifi_ssid", ssid);
  if (pass.length() > 0) prefs.putString("wifi_pass", pass);
  prefs.putString("srv_base", srv);
  prefs.putString("inv_proto", proto);
  prefs.putUInt("inv_baud", baud);
  if (tok.length() > 0) prefs.putString("api_token", tok);
  if (ota.length() > 0) prefs.putString("ota_pass", ota);
  prefs.end();

  sysLog("[CFG] Updated NVS config (SSID=%s, PROTO=%s, BAUD=%lu) — rebooting",
         ssid.c_str(), proto.c_str(), (unsigned long)baud);
  saveKwh();
  web.send(200, "application/json", "{\"ok\":true}");
  delay(300);
  ESP.restart();
}

void initArduinoOta() {
  ArduinoOTA.setHostname(OTA_HOSTNAME);
  ArduinoOTA.setPassword(cfgOtaPass.c_str());
  ArduinoOTA.onStart([]() {
    sysLog("[OTA] ArduinoOTA update starting...");
    saveKwh();
  });
  ArduinoOTA.onProgress([](unsigned int progress, unsigned int total) {
    esp_task_wdt_reset();
  });
  ArduinoOTA.onEnd([]() {
    sysLog("[OTA] ArduinoOTA complete — rebooting");
  });
  ArduinoOTA.onError([](ota_error_t error) {
    sysLog("[OTA] ArduinoOTA error=%u", (unsigned)error);
  });
  ArduinoOTA.begin();
  sysLog("[OTA] Ready (host=%s, web=/update)", OTA_HOSTNAME);
}

void handleApiLatest() {
  web.send(200, "application/json", latestJson);
}

void handleApiDebugRaw() {
  JsonDocument doc;
  doc["protocol"] = cfgProtocol;
  doc["baud"] = cfgBaud;
  doc["transport"] = usbReady ? "USB-OTG (CH340)" : "UART2";
  doc["inverterOnline"] = inverterOnline;
  doc["rawFrame"] = latestRawFrame;
  String out;
  serializeJson(doc, out);
  web.send(200, "application/json", out);
}

static bool runUart2LoopbackAtBaud(uint32_t baud) {
  InvSerial.end();
  delay(10);
  InvSerial.begin(baud, SERIAL_8N1, UART_RX_PIN, UART_TX_PIN);
  delay(15);
  while (InvSerial.available()) InvSerial.read();

  char pattern[32];
  snprintf(pattern, sizeof(pattern), "SSU_LOOP_%lu\n", (unsigned long)baud);
  InvSerial.print(pattern);
  InvSerial.flush();

  char rx[48];
  size_t n = 0;
  uint32_t deadline = millis() + 260;
  while (millis() < deadline && n + 1 < sizeof(rx)) {
    if (InvSerial.available()) {
      char c = (char)InvSerial.read();
      rx[n++] = c;
      if (c == '\n') break;
    } else {
      delay(2);
    }
  }
  rx[n] = '\0';
  return strcmp(rx, pattern) == 0;
}

void handleApiSelfTest() {
  esp_task_wdt_reset();
  bool runLoopback = (web.arg("loopback") != "0");

  // 1. LittleFS write/read/delete integrity check
  bool fsOk = false;
  File f = LittleFS.open("/_qa_test.tmp", "w");
  if (f) {
    f.print("SSU_QA_OK");
    f.close();
    File r = LittleFS.open("/_qa_test.tmp", "r");
    if (r) {
      String content = r.readString();
      r.close();
      fsOk = (content == "SSU_QA_OK");
    }
    LittleFS.remove("/_qa_test.tmp");
  }

  // 2. NVS Preferences read/write check
  bool nvsOk = false;
  if (prefs.begin("ssu_qa", false)) {
    uint32_t magic = 0x53535531;
    prefs.putUInt("qa_magic", magic);
    nvsOk = (prefs.getUInt("qa_magic", 0) == magic);
    prefs.end();
  }

  // 3. Wi-Fi AP & USB-OTG Host check
  bool apOk = (WiFi.softAPIP() != IPAddress(0, 0, 0, 0));
  bool usbHostInit = (usbClient != nullptr);

  // 4. Multi-baud UART2 TX(IO17) <-> RX(IO18) hardware loopback check
  bool lb2400 = false, lb9600 = false, lb19200 = false;
  if (runLoopback) {
    lb2400  = runUart2LoopbackAtBaud(2400);
    lb9600  = runUart2LoopbackAtBaud(9600);
    lb19200 = runUart2LoopbackAtBaud(19200);
    // Restore active inverter baud rate
    InvSerial.end();
    delay(10);
    InvSerial.begin(cfgBaud, SERIAL_8N1, UART_RX_PIN, UART_TX_PIN);
  }

  bool loopbackAllOk = !runLoopback || (lb2400 && lb9600 && lb19200);
  bool allOk = fsOk && nvsOk && apOk && usbHostInit && loopbackAllOk;

  JsonDocument doc;
  doc["ok"] = allOk;
  doc["mac"] = WiFi.macAddress();
  doc["staIp"] = (WiFi.status() == WL_CONNECTED) ? WiFi.localIP().toString() : "Disconnected";
  doc["apIp"] = WiFi.softAPIP().toString();
  doc["protocol"] = cfgProtocol;
  doc["baud"] = cfgBaud;
  doc["freeHeap"] = (uint32_t)ESP.getFreeHeap();
  doc["usbReady"] = (bool)usbReady;
  doc["inverterOnline"] = inverterOnline;

  JsonObject checks = doc["checks"].to<JsonObject>();
  checks["littlefs"] = fsOk;
  checks["nvs"] = nvsOk;
  checks["wifiAp"] = apOk;
  checks["usbHostInit"] = usbHostInit;
  checks["loopbackTested"] = runLoopback;
  if (runLoopback) {
    JsonObject lb = checks["uartLoopback"].to<JsonObject>();
    lb["2400"] = lb2400;
    lb["9600"] = lb9600;
    lb["19200"] = lb19200;
  }

  String out;
  serializeJson(doc, out);
  sysLog("[QA] Self-test complete: ok=%s (fs=%d nvs=%d ap=%d usb=%d lb=%d/%d/%d)",
         allOk ? "PASS" : "FAIL", fsOk, nvsOk, apOk, usbHostInit, lb2400, lb9600, lb19200);
  web.send(allOk ? 200 : 500, "application/json", out);
}

void handleApiStatus() {
  uint32_t now = millis();
  uint32_t cooldownRemSec = (rtcWdtCooldownActive && now < WDT_REBOOT_COOLDOWN_MS)
                              ? (WDT_REBOOT_COOLDOWN_MS - now) / 1000
                              : 0;
  String out = "{\"staIp\":\"" + String(WiFi.status() == WL_CONNECTED ? WiFi.localIP().toString() : "Disconnected") +
               "\",\"apIp\":\"" + WiFi.softAPIP().toString() +
               "\",\"transport\":\"" + String(usbReady ? "USB-OTG (CH340)" : "UART2") +
               "\",\"inverterOnline\":" + String(inverterOnline ? "true" : "false") +
               ",\"buffered\":" + String(bufferedCount) +
               ",\"uptimeSec\":" + String(now / 1000) +
               ",\"resetReason\":" + String((int)esp_reset_reason()) +
               ",\"wdtReboots\":" + String(rtcWdtRebootCount) +
               ",\"wdtCooldownSec\":" + String(cooldownRemSec) +
               ",\"invAgeSec\":" + String((now - lastInverterOkMs) / 1000) +
               ",\"srvAgeSec\":" + String((now - lastServerOkMs) / 1000) +
               ",\"pvKwh\":" + String(kwh.pvKwh, 4) +
               ",\"acTotalKwh\":" + String(kwh.acTotalKwh, 4) +
               ",\"acMainsKwh\":" + String(kwh.acMainsKwh, 4) +
               ",\"batteryUsedKwh\":" + String(kwh.batteryUsedKwh, 4) +
               ",\"latest\":" + latestJson + "}";
  web.send(200, "application/json", out);
}

static void watchdogReboot(const char* reason) {
  uint32_t now = millis();
  if (rtcWdtCooldownActive && now < WDT_REBOOT_COOLDOWN_MS) {
    uint32_t remSec = (WDT_REBOOT_COOLDOWN_MS - now) / 1000;
    sysLog("[WDT] Skipping reboot (%s) — 15m cooldown active (%lus left)", reason, (unsigned long)remSec);
    return;
  }
  rtcWdtMagic = RTC_WDT_MAGIC_VAL;
  rtcWdtRebootCount++;
  rtcWdtCooldownActive = 1;
  sysLog("[WDT] Connection lost (%s) — saving kWh and rebooting (wdtReboot #%lu)!",
         reason, (unsigned long)rtcWdtRebootCount);
  saveKwh();
  Serial.flush();
  delay(200);
  ESP.restart();
}

static void checkConnectionWatchdog() {
  uint32_t now = millis();
  if (rtcWdtCooldownActive && now >= WDT_REBOOT_COOLDOWN_MS) {
    rtcWdtCooldownActive = 0;
    sysLog("[WDT] 15-minute reboot cooldown expired.");
  }

  if (WiFi.status() == WL_CONNECTED) {
    lastWifiOkMs = now;
  } else {
    uint32_t wifiDownMs = now - lastWifiOkMs;
    if (lastWifiOkMs != 0 && wifiDownMs >= WIFI_FAIL_REBOOT_MS) {
      watchdogReboot("Wi-Fi STA disconnected > 120s");
    }
    if (wifiDownMs >= WIFI_RECONNECT_MS && (now - lastWifiReconnectTryMs >= WIFI_RECONNECT_MS)) {
      lastWifiReconnectTryMs = now;
      sysLog("[WDT] Wi-Fi STA down — attempting reconnect...");
      WiFi.disconnect(false);
      WiFi.begin(cfgWifiSsid.c_str(), cfgWifiPass.c_str());
    }
  }

  if (lastInverterOkMs != 0 && now - lastInverterOkMs >= INV_FAIL_REBOOT_MS) {
    watchdogReboot("USB-OTG/Modbus inverter link silent > 90s");
  }

  if (WiFi.status() == WL_CONNECTED && lastServerOkMs != 0 && (now - lastServerOkMs >= SERVER_FAIL_REBOOT_MS)) {
    watchdogReboot("Server HTTP push failed > 180s");
  }
}

// ===================== MAIN =====================
void setup() {
  Serial.begin(115200);
  delay(500);

  if (rtcWdtMagic != RTC_WDT_MAGIC_VAL) {
    rtcWdtMagic = RTC_WDT_MAGIC_VAL;
    rtcWdtRebootCount = 0;
    rtcWdtCooldownActive = 0;
  }

  sysLog("=== Boot: ESP32-S3 USB-OTG Logger (reset=%d, wdtReboots=%lu, cooldown=%u) ===",
         (int)esp_reset_reason(), (unsigned long)rtcWdtRebootCount, (unsigned)rtcWdtCooldownActive);

  // Hardware task watchdog (resets MCU if loop() ever freezes > 30s)
#if defined(ESP_IDF_VERSION) && ESP_IDF_VERSION >= ESP_IDF_VERSION_VAL(5, 0, 0)
  esp_task_wdt_config_t wdtCfg = {};
  wdtCfg.timeout_ms = HW_WDT_TIMEOUT_SEC * 1000U;
  wdtCfg.idle_core_mask = 0;
  wdtCfg.trigger_panic = true;
  if (esp_task_wdt_reconfigure(&wdtCfg) != ESP_OK) {
    esp_task_wdt_init(&wdtCfg);
  }
#else
  esp_task_wdt_init(HW_WDT_TIMEOUT_SEC, true);
#endif
  esp_task_wdt_add(nullptr);

  if (!LittleFS.begin(true)) {
    sysLog("[!] LittleFS mount failed");
  } else {
    loadKwh();
  }

  loadRuntimeConfig();
  InvSerial.begin(cfgBaud, SERIAL_8N1, UART_RX_PIN, UART_TX_PIN);
  initUsbHost();
  sysLog("[PROTO] Active protocol=%s baud=%lu", cfgProtocol.c_str(), (unsigned long)cfgBaud);

  WiFi.persistent(false);
  WiFi.setAutoReconnect(true);
  WiFi.mode(WIFI_AP_STA);
  WiFi.softAP(AP_SSID, AP_PASS);
  sysLog("[AP] SSID=%s IP=%s", AP_SSID, WiFi.softAPIP().toString().c_str());

  WiFi.begin(cfgWifiSsid.c_str(), cfgWifiPass.c_str());
  sysLog("[STA] Connecting to %s -> %s", cfgWifiSsid.c_str(), cfgServerBase.c_str());

  configTime(0, 0, "pool.ntp.org", "time.nist.gov");

  web.on("/", handleRoot);
  web.on("/setup", HTTP_GET, handleSetupPage);
  web.on("/logs", handleLogsPage);
  web.on("/update", HTTP_GET, handleOtaPage);
  web.on("/update", HTTP_POST, handleOtaDone, handleOtaUpload);
  web.on("/api/latest", handleApiLatest);
  web.on("/api/debug/raw", handleApiDebugRaw);
  web.on("/api/test/selftest", handleApiSelfTest);
  web.on("/api/status", handleApiStatus);
  web.on("/api/config", HTTP_GET, handleApiConfigGet);
  web.on("/api/config", HTTP_POST, handleApiConfigPost);
  web.on("/api/logs", handleApiLogs);
  web.on("/api/logs/clear", HTTP_POST, handleApiLogsClear);
  web.begin();

  initArduinoOta();

  // 0 = "this link has not worked yet since boot". The reboot watchdogs below only arm once a link
  // has worked at least once, so a freshly unboxed unit (no Wi-Fi creds yet / PC app not running /
  // inverter not plugged in) stays up long enough to be configured instead of rebooting every 90-180 s.
  lastWifiOkMs = 0;
  lastServerOkMs = 0;
  lastInverterOkMs = 0;
}

static uint16_t voltronicCrc16(const uint8_t* data, size_t len) {
  uint16_t crc = 0;
  for (size_t i = 0; i < len; i++) {
    crc ^= ((uint16_t)data[i] << 8);
    for (int b = 0; b < 8; b++) {
      if (crc & 0x8000) crc = (crc << 1) ^ 0x1021;
      else crc <<= 1;
    }
  }
  uint8_t hi = (crc >> 8) & 0xFF;
  uint8_t lo = crc & 0xFF;
  if (hi == 0x28 || hi == 0x0D || hi == 0x0A) hi++;
  if (lo == 0x28 || lo == 0x0D || lo == 0x0A) lo++;
  return ((uint16_t)hi << 8) | lo;
}

static bool sendRawBytes(const uint8_t* data, size_t len) {
  if (usbReady && usbDev && txXfer) {
    usbRxClear();
    memcpy(txXfer->data_buffer, data, len);
    txXfer->device_handle = usbDev;
    txXfer->bEndpointAddress = epOut;
    txXfer->num_bytes = len;
    txXfer->callback = usbTxCb;
    txBusy = true;
    if (usb_host_transfer_submit(txXfer) != ESP_OK) { txBusy = false; return false; }
    uint32_t t0 = millis();
    while (txBusy && millis() - t0 < 250) delay(1);
    return !txBusy;
  }
  while (InvSerial.available()) InvSerial.read();
  InvSerial.write(data, len);
  InvSerial.flush();
  return true;
}

static size_t readLineUntilCR(char* out, size_t maxLen, uint32_t timeoutMs) {
  size_t n = 0;
  uint32_t t0 = millis();
  while (millis() - t0 < timeoutMs && n + 1 < maxLen) {
    int c = -1;
    if (usbReady && usbRxAvailable() > 0) c = usbRxRead();
    else if (!usbReady && InvSerial.available() > 0) c = InvSerial.read();
    if (c >= 0) {
      out[n++] = (char)c;
      if (c == '\r') break;
    } else {
      delay(2);
    }
  }
  out[n] = '\0';
  return n;
}

void pollVoltronicQpigs() {
  const char* cmd = "QPIGS";
  uint8_t req[8];
  memcpy(req, cmd, 5);
  uint16_t crc = voltronicCrc16(req, 5);
  req[5] = (crc >> 8) & 0xFF;
  req[6] = crc & 0xFF;
  req[7] = '\r';

  if (!sendRawBytes(req, 8)) { inverterOnline = false; return; }
  char line[220];
  size_t len = readLineUntilCR(line, sizeof(line), 1400);
  char* start = strchr(line, '(');
  if (len < 60 || !start) { inverterOnline = false; return; }

  float mainsV = 0, mainsHz = 0, acV = 0, acHz = 0, acVA = 0, acW = 0, loadPct = 0, busV = 0;
  float battV = 0, battChgA = 0, battSoc = 0, tempC = 0, pvA = 0, pvV = 0, sccV = 0, battDischA = 0;
  char statusBits[16] = {0};
  int matched = sscanf(start + 1,
    "%f %f %f %f %f %f %f %f %f %f %f %f %f %f %f %f %15s",
    &mainsV, &mainsHz, &acV, &acHz, &acVA, &acW, &loadPct, &busV,
    &battV, &battChgA, &battSoc, &tempC, &pvA, &pvV, &sccV, &battDischA, statusBits);
  if (matched < 16) { inverterOnline = false; return; }

  inverterOnline = true;
  lastInverterOkMs = millis();
  latestRawFrame = String(start);
  latestRawFrame.trim();

  float pvW = round(pvV * pvA);
  float acA = (acV > 10.0f) ? round((acVA / acV) * 100.0f) / 100.0f : 0.0f;
  float battA = battDischA - battChgA; // negative = charging, positive = discharging
  bool acCharging = (strlen(statusBits) >= 8 && statusBits[7] == '1');
  bool mainsBypass = (mainsV > 80.0f && (acCharging || (battDischA < 0.2f && pvW < 20.0f && acW > 0.0f)));
  float bypassW = mainsBypass ? acW : 0.0f;
  float acChgW = (acCharging && battChgA > 0.2f && battV > 10.0f) ? round((battChgA * battV) / 0.90f) : 0.0f;
  float mainsW = bypassW + acChgW;

  float effPct = 0.0f, lossW = 0.0f;
  if (!mainsBypass && acW >= 18.0f) {
    const float P_RATED = 3000.0f;
    lossW = round(35.0f + 0.045f * acW + 0.035f * (acW * acW / P_RATED));
    effPct = round((acW / (acW + lossW)) * 1000.0f) / 10.0f;
  }

  updateKwh(pvW, acW, mainsW, bypassW, acChgW, battV, battA);

  JsonDocument doc;
  doc["id"] = String("esp32-qpigs-") + String((uint64_t)millis());
  doc["timestamp"] = isoNow();
  doc["solarVolts"] = pvV;
  doc["solarAmps"] = pvA;
  doc["solarWatts"] = pvW;
  doc["inverterVolts"] = acV;
  doc["inverterAmps"] = acA;
  doc["inverterWatts"] = acW;
  doc["efficiency"] = effPct;
  doc["lossWatts"] = lossW;
  doc["batteryVolts"] = battV;
  doc["batteryAmps"] = battA;
  doc["batterySoC"] = battSoc;
  doc["gridFreq"] = acHz;
  doc["panelTemp"] = tempC;
  doc["systemMode"] = "hybrid";
  doc["notes"] = usbReady ? "ESP32-S3 USB-OTG Voltronic QPIGS" : "ESP32-S3 UART2 Voltronic QPIGS";

  JsonObject ex = doc["extra"].to<JsonObject>();
  ex["protocol"] = "voltronic_qpigs";
  ex["mode"] = mainsBypass ? "MAINS BYPASS" : "INVERTER / BATTERY";
  ex["mainsBypass"] = mainsBypass;
  ex["mainsVolts"] = mainsV;
  ex["mainsWatts"] = mainsW;
  ex["acBypassWatts"] = bypassW;
  ex["acChargeWatts"] = acChgW;
  ex["gridFreq"] = mainsHz;
  ex["apparentVA"] = acVA;
  ex["loadPct"] = loadPct;
  ex["busVolts"] = busV;
  ex["pvKwh"] = kwh.pvKwh;
  ex["acTotalKwh"] = kwh.acTotalKwh;
  ex["acMainsKwh"] = kwh.acMainsKwh;
  ex["acBypassKwh"] = kwh.acBypassKwh;
  ex["acChargeKwh"] = kwh.acChargeKwh;
  ex["batteryUsedKwh"] = kwh.batteryUsedKwh;

  latestJson = "";
  serializeJson(doc, latestJson);
  if (postBatch(latestJson)) {
    lastServerOkMs = millis();
    flushSpool();
  } else {
    spoolAppend(latestJson);
  }
}

static const char* srneMachineStateLabel(int s) {
  switch (s) {
    case 0:  return "POWER-ON DELAY";
    case 1:  return "STANDBY";
    case 2:  return "INITIALIZING";
    case 3:  return "SOFT START";
    case 4:  return "MAINS BYPASS";
    case 5:  return "INVERTER / BATTERY";
    case 6:  return "INV -> MAINS";
    case 7:  return "MAINS -> INV";
    case 8:  return "BATTERY ACTIVATION";
    case 9:  return "MANUAL SHUTDOWN";
    case 10: return "FAULT";
    default: return "UNKNOWN";
  }
}

static const char* srneChargeStateLabel(int s) {
  switch (s) {
    case 0: return "Charge Off";
    case 1: return "Quick / Bulk";
    case 2: return "Boost / Const Voltage";
    case 4: return "Float";
    case 6: return "Li Battery Activate";
    case 8: return "Full";
    default: return "Unknown";
  }
}

static const char* srneOutPrioCode(int v) {
  switch (v) {
    case 0: return "SOL";
    case 1: return "UTI";
    case 2: return "SBU";
    case 3: return "MIX";
    default: return "?";
  }
}

static const char* srneChgPrioCode(int v) {
  switch (v) {
    case 0: return "CSO";
    case 1: return "CUB";
    case 2: return "SNU";
    case 3: return "OSO";
    default: return "?";
  }
}

static uint32_t lastSlowPollMs = 0;
static bool hasSlowStats = false;
static uint16_t cachedStats[19] = {0};
static bool hasSlowCfgE2 = false;
static uint16_t cachedCfgE2[12] = {0}; // 0xE204..0xE20F
static bool hasSlowCfgE0 = false;
static uint16_t cachedCfgE0[7] = {0};  // 0xE003..0xE009
static bool hasSlowCfgSw = false;
static uint16_t cachedBattToUtilRaw = 0; // 0xE01B
static uint16_t cachedUtilToBattRaw = 0; // 0xE022

void pollPowMrSrne() {
  uint16_t b0[16] = {0};
  uint16_t b1[16] = {0};
  uint16_t b2[6]  = {0};
  uint16_t bFault[4] = {0};

  if (!modbusReadHolding(0x0100, 16, b0)) {
    inverterOnline = false;
    return;
  }
  inverterOnline = true;
  lastInverterOkMs = millis();
  delay(60);
  bool hasInv = modbusReadHolding(0x0210, 16, b1);
  if (!hasInv) {
    delay(80);
    hasInv = modbusReadHolding(0x0210, 16, b1);
  }
  if (!hasInv) {
    sysLog("[MODBUS] 0x0210 (AC/Mains/Load) read failed");
  }
  delay(60);
  bool hasTmp = modbusReadHolding(0x0220, 6, b2);
  delay(50);
  bool hasFaults = modbusReadHolding(0x0204, 4, bFault);

  // Slow poll (every 30s) for inverter internal daily/total energy stats & active settings readback
  uint32_t nowMs = millis();
  if (lastSlowPollMs == 0 || (nowMs - lastSlowPollMs >= 30000UL)) {
    lastSlowPollMs = nowMs;
    delay(50);
    if (modbusReadHolding(0xF02D, 19, cachedStats)) {
      hasSlowStats = true;
    }
    delay(50);
    if (modbusReadHolding(0xE204, 12, cachedCfgE2)) {
      hasSlowCfgE2 = true;
    }
    delay(50);
    if (modbusReadHolding(0xE003, 7, cachedCfgE0)) {
      hasSlowCfgE0 = true;
    }
    delay(40);
    uint16_t tmpSw = 0;
    bool got1B = modbusReadHolding(0xE01B, 1, &tmpSw);
    if (got1B) cachedBattToUtilRaw = tmpSw;
    delay(40);
    bool got22 = modbusReadHolding(0xE022, 1, &tmpSw);
    if (got22) cachedUtilToBattRaw = tmpSw;
    if (got1B || got22) hasSlowCfgSw = true;
  }

  {
    JsonDocument rawDoc;
    JsonArray a0 = rawDoc["b0"].to<JsonArray>();
    for (int i = 0; i < 16; i++) a0.add(b0[i]);
    JsonArray a1 = rawDoc["b1"].to<JsonArray>();
    for (int i = 0; i < 16; i++) a1.add(b1[i]);
    JsonArray a2 = rawDoc["b2"].to<JsonArray>();
    for (int i = 0; i < 6; i++) a2.add(b2[i]);
    if (hasFaults) {
      JsonArray af = rawDoc["bFault"].to<JsonArray>();
      for (int i = 0; i < 4; i++) af.add(bFault[i]);
    }
    latestRawFrame = "";
    serializeJson(rawDoc, latestRawFrame);
  }

  float battSoc   = b0[0];
  float battV     = b0[1] * 0.1f;
  int16_t battARaw = (int16_t)b0[2];
  float battA     = battARaw * 0.1f;
  float battTempC = ((int16_t)b0[3]) * 0.1f;
  bool hasBattTemp = (b0[3] != 0 && b0[3] != 0xFFFF && battTempC >= -40.0f && battTempC <= 100.0f);
  float pvV       = b0[7] * 0.1f;
  float pvA       = b0[8] * 0.1f;
  float pvW       = max((float)b0[9], (float)b0[10]);
  int chargeState = b0[11]; // 0x010B ChargeState
  float totalChgW = b0[14]; // 0x010E ChargePower (PV + AC charge W)

  int machineState   = hasInv ? b1[0] : 5;
  float busV         = hasInv ? b1[2] * 0.1f : 0;
  float mainsV       = hasInv ? b1[3] * 0.1f : 0;
  float mainsA       = hasInv ? b1[4] * 0.1f : 0;
  float gridHz       = hasInv ? b1[5] * 0.01f : 0;
  float acV          = hasInv ? b1[6] * 0.1f : 0;
  float invIndA      = hasInv ? b1[7] * 0.1f : 0;
  float acHz         = hasInv ? b1[8] * 0.01f : 0;
  float loadA        = hasInv ? b1[9] * 0.1f : 0;  // 0x0219 LoadCurrA
  float acA          = (loadA > 0.0f) ? loadA : invIndA;
  // 0x021E (b1[14]) is true Mains AC battery-side charging current (LineChgCurr)
  float rawAcChgA    = hasInv ? b1[14] * 0.1f : 0;
  float acChgA       = (mainsA >= 0.1f || mainsV >= 50.0f) ? rawAcChgA : 0.0f;
  float acW          = hasInv ? b1[11] : 0;
  float apparentVA   = hasInv ? b1[12] : 0;
  float loadPct      = hasInv ? b1[15] : 0;

  float dcdcC        = hasTmp ? ((int16_t)b2[0]) * 0.1f : 0;
  float heatsinkC    = hasTmp ? ((int16_t)b2[1]) * 0.1f : 0;
  float transformerC = hasTmp ? ((int16_t)b2[2]) * 0.1f : 0;
  bool hasTransTemp  = (hasTmp && b2[2] != 0 && b2[2] != 0xFFFF && transformerC >= -40.0f && transformerC <= 125.0f);
  float ambientC     = hasTmp ? ((int16_t)b2[3]) * 0.1f : 0;
  bool hasAmbTemp    = (hasTmp && b2[3] != 0 && b2[3] != 0xFFFF && ambientC >= -40.0f && ambientC <= 100.0f);
  float pvBattChgA   = hasTmp ? b2[4] * 0.1f : 0; // 0x0224 Ibuck1 (PV battery-side charge A)

  bool mainsBypass = (machineState == 4);
  float bypassW    = mainsBypass ? acW : 0.0f;
  // AC battery charger draw from wall (~90% rectifier efficiency)
  float acChgW     = (acChgA > 0.2f && battV > 10.0f) ? round((acChgA * battV) / 0.90f) : 0.0f;
  float mainsVA    = (mainsV > 50.0f && mainsA > 0.05f) ? (mainsV * mainsA) : 0.0f;
  float mainsW     = bypassW + acChgW;
  if (mainsVA > 0.0f && mainsW > mainsVA) mainsW = round(mainsVA);
  if (mainsW <= 0.0f && mainsVA > 0.0f) mainsW = round(mainsVA * 0.92f);

  JsonDocument doc;
  doc["id"] = String("esp32-") + String((uint64_t)millis());
  doc["timestamp"] = isoNow();
  doc["solarVolts"] = pvV;
  doc["solarAmps"] = pvA;
  doc["solarWatts"] = pvW;
  doc["inverterVolts"] = acV;
  doc["inverterAmps"] = acA;
  doc["inverterWatts"] = acW;
  // True efficiency & conversion loss algorithm:
  // 1) Use direct measured P_out / P_in ONLY when all inputs are metered and
  //    physically plausible (P_in > P_out and ratio <= 94.5% — no 24V HF inverter
  //    can physically reach 100%).
  // 2) When P_out >= 0.945 * P_in (e.g. PowMr Modbus doesn't report the full
  //    H-bridge battery discharge shunt current), use the 3-parameter physical
  //    inverter loss model: P_loss = P0 + k1*P + k2*(P^2 / P_rated) * tempFactor
  //    (PowMr 24V 3000W HF: P0=28W tare, k1=0.045 switching, k2=0.035 I^2R).
  float battDischargeW = (battA > 0.0f && battV > 0.0f) ? (battV * battA) : 0.0f;
  float battChargeW    = (battA < 0.0f && battV > 0.0f) ? (battV * (-battA)) : 0.0f;
  float totalInW       = pvW + battDischargeW;
  float invOutW        = mainsBypass ? 0.0f : acW;
  float totalOutW      = invOutW + battChargeW;

  float effPct = 0.0f;
  float lossW  = 0.0f;
  const char* effMethod = mainsBypass ? "bypass" : "idle";

  // Only compute DC->AC inverter efficiency when H-bridge is actively inverting (not in mains bypass)
  if (!mainsBypass && invOutW >= 18.0f) {
    if (totalInW > totalOutW + 18.0f && (totalOutW / totalInW) <= 0.945f) {
      effPct = round((totalOutW / totalInW) * 1000.0f) / 10.0f;
      lossW  = round(totalInW - totalOutW);
      effMethod = "measured";
    } else {
      const float P_RATED = 3000.0f;
      const float P0 = 28.0f;     // Idle / tare self-consumption (W)
      const float K1 = 0.045f;    // Switching & magnetic core loss
      const float K2 = 0.035f;    // I^2R MOSFET & copper conduction loss
      float tempFactor = 1.0f + max(0.0f, (heatsinkC - 35.0f)) * 0.004f;
      lossW = P0 + (K1 * invOutW) + (K2 * (invOutW * invOutW) / P_RATED) * tempFactor;
      effPct = round((invOutW / (invOutW + lossW)) * 1000.0f) / 10.0f;
      lossW = round(lossW);
      effMethod = "modeled";
    }
  }

  doc["efficiency"] = effPct;
  doc["lossWatts"] = lossW;

  // On PowMr LMV3K24V-H, 0x0102 often under-reports or drops to 0.0A during battery
  // discharge (it only measures part of the charger leg). Derive true discharge current
  // whenever actively inverting off DC bus and (AC + loss) > PV:
  bool battAmpsEstimated = false;
  if (!mainsBypass && mainsA < 0.1f && invOutW > 5.0f && battV > 10.0f) {
    float deficitW = (invOutW + lossW) - pvW;
    if (deficitW > 15.0f) {
      float expectedDischA = deficitW / battV;
      if (battA < expectedDischA * 0.65f) {
        battA = round(expectedDischA * 10.0f) / 10.0f; // positive = discharging
        battAmpsEstimated = true;
      }
    }
  }

  doc["batteryVolts"] = battV;
  doc["batteryAmps"] = battA;
  updateKwh(pvW, acW, mainsW, bypassW, acChgW, battV, battA);
  if (battSoc >= 5) doc["batterySoC"] = battSoc;
  doc["gridFreq"] = gridHz;
  doc["panelTemp"] = heatsinkC;
  doc["systemMode"] = "hybrid";
  doc["notes"] = usbReady ? "ESP32-S3 USB-OTG PowMr Logger" : "ESP32-S3 UART2 PowMr Logger";

  JsonObject ex = doc["extra"].to<JsonObject>();
  ex["protocol"] = "powmr_srne";
  ex["machineState"] = machineState;
  ex["chargeState"] = chargeState;
  ex["chargeStateLabel"] = srneChargeStateLabel(chargeState);
  ex["totalChargeWatts"] = totalChgW;
  ex["mode"] = srneMachineStateLabel(machineState);
  ex["mainsBypass"] = mainsBypass;
  ex["inverterOn"] = (machineState == 3 || machineState == 5 || machineState == 6);
  ex["batteryVolts"] = battV;
  ex["batteryAmps"] = battA;
  ex["batteryChargeRate"] = max(0.0f, -battA);
  if (hasBattTemp) ex["batteryTempC"] = battTempC;
  ex["mainsVolts"] = mainsV;
  ex["mainsAmps"] = mainsA;
  ex["mainsWatts"] = mainsW;
  ex["mainsVA"] = round(mainsVA);
  ex["acBypassWatts"] = bypassW;
  ex["acChargeWatts"] = acChgW;
  ex["gridFreq"] = gridHz;
  ex["acChargeAmps"] = acChgA;
  ex["inverterVolts"] = acV;
  ex["inverterInductiveAmps"] = invIndA;
  ex["loadAmps"] = loadA;
  ex["inverterStageAmps"] = mainsBypass ? 0.0 : acA;
  ex["inverterStageWatts"] = mainsBypass ? 0.0 : acW;
  ex["acOutputWatts"] = acW;
  ex["apparentVA"] = apparentVA;
  ex["acFreq"] = acHz;
  ex["loadPct"] = loadPct;
  ex["loadPercent"] = loadPct;
  ex["busVolts"] = busV;
  ex["dcBusVolts"] = busV;
  ex["dcdcTempC"] = dcdcC;
  ex["mpptHeatsinkC"] = dcdcC;
  ex["heatsinkTempC"] = heatsinkC;
  ex["inverterHeatsinkC"] = heatsinkC;
  if (hasTransTemp) ex["transformerTempC"] = transformerC;
  if (hasAmbTemp) ex["ambientTempC"] = ambientC;
  ex["pvBattChargeAmps"] = pvBattChgA;
  ex["pvVolts"] = pvV;
  ex["pvAmps"] = pvA;
  ex["pvWatts"] = pvW;

  // Active fault codes from 0x0204–0x0207
  if (hasFaults) {
    String fcStr = "";
    int fcCount = 0;
    for (int i = 0; i < 4; i++) {
      if (bFault[i] > 0 && bFault[i] < 256) {
        if (fcCount > 0) fcStr += ",";
        fcStr += String(bFault[i]);
        fcCount++;
      }
    }
    ex["faultCodes"] = fcStr;
    ex["faultCodeCount"] = fcCount;
  }

  // Inverter internal daily & lifetime counters from 0xF02D..0xF03F
  if (hasSlowStats) {
    ex["invBattChgTodayAh"] = cachedStats[0];
    ex["invBattDischgTodayAh"] = cachedStats[1];
    ex["invPvTodayKwh"] = round(cachedStats[2] * 10.0f) / 100.0f;
    ex["invLoadTodayKwh"] = round(cachedStats[3] * 10.0f) / 100.0f;
    ex["invWorkDaysTotal"] = cachedStats[4];
    uint32_t pvTotRaw = ((uint32_t)cachedStats[12] << 16) | cachedStats[11];
    uint32_t ldTotRaw = ((uint32_t)cachedStats[14] << 16) | cachedStats[13];
    ex["invPvTotalKwh"] = round(pvTotRaw * 1.0f) / 10.0f;
    ex["invLoadTotalKwh"] = round(ldTotRaw * 1.0f) / 10.0f;
    ex["invMainsChgTodayAh"] = cachedStats[15];
    ex["invMainsTodayKwh"] = round(cachedStats[16] * 10.0f) / 100.0f;
    ex["invBypassTodayMin"] = cachedStats[18];
  }

  // Live active inverter settings readback
  float bankMult = 2.0f; // default 24V
  if (hasSlowCfgE0) {
    int ratedV = cachedCfgE0[0]; // 0xE003
    if (ratedV == 12 || ratedV == 24 || ratedV == 36 || ratedV == 48) {
      bankMult = ratedV / 12.0f;
      ex["cfgRatedBattVolts"] = ratedV;
    }
    ex["cfgBatteryType"] = cachedCfgE0[1]; // 0xE004
    if (cachedCfgE0[5] > 0) ex["cfgBoostVolts"] = round(cachedCfgE0[5] * bankMult) / 10.0f; // 0xE008
    if (cachedCfgE0[6] > 0) ex["cfgFloatVolts"] = round(cachedCfgE0[6] * bankMult) / 10.0f; // 0xE009
  }
  if (hasSlowCfgE2) {
    ex["cfgOutputPriority"] = cachedCfgE2[0]; // 0xE204
    ex["cfgOutputPriorityCode"] = srneOutPrioCode(cachedCfgE2[0]);
    ex["cfgMaxAcChargeAmps"] = round(cachedCfgE2[1] * 1.0f) / 10.0f; // 0xE205
    ex["cfgMaxTotalChargeAmps"] = round(cachedCfgE2[6] * 1.0f) / 10.0f; // 0xE20A
    ex["cfgChargerPriority"] = cachedCfgE2[11]; // 0xE20F
    ex["cfgChargerPriorityCode"] = srneChgPrioCode(cachedCfgE2[11]);
  }
  if (hasSlowCfgSw) {
    if (cachedBattToUtilRaw > 0) ex["cfgBattToUtilVolts"] = round(cachedBattToUtilRaw * bankMult) / 10.0f;
    if (cachedUtilToBattRaw > 0) ex["cfgUtilToBattVolts"] = round(cachedUtilToBattRaw * bankMult) / 10.0f;
  }

  float pvToBattW = 0.0f;
  if (pvW > 0.0f) {
    if (mainsBypass) {
      float battChgW = (pvBattChgA > 0.1f && battV > 10.0f)
        ? round(battV * pvBattChgA)
        : ((battA < -0.1f && battV > 10.0f) ? round(battV * (-battA)) : round(pvW * 0.96f));
      pvToBattW = min(pvW, battChgW);
    } else {
      pvToBattW = max(0.0f, round(pvW - (invOutW + lossW)));
    }
  }
  float pvToBattV = (pvW > 0.0f && battV > 0.0f) ? battV : 0.0f;
  float pvToBattA = (pvBattChgA > 0.05f)
    ? pvBattChgA
    : ((pvToBattW > 0.0f && battV > 10.0f) ? round((pvToBattW / battV) * 100.0f) / 100.0f : 0.0f);
  ex["pvToBatteryWatts"] = pvToBattW;
  ex["pvToBatteryAmps"] = pvToBattA;
  ex["pvToBatteryVolts"] = pvToBattV;
  ex["solarOutputTarget"] = (pvW <= 0.0f) ? "IDLE" : (pvToBattW > 0.0f ? (invOutW > 18.0f ? "BATTERY + LOAD" : "BATTERY") : "AC LOAD");
  ex["pvKwh"] = kwh.pvKwh;
  ex["acTotalKwh"] = kwh.acTotalKwh;
  ex["acMainsKwh"] = kwh.acMainsKwh;
  ex["acBypassKwh"] = kwh.acBypassKwh;
  ex["acChargeKwh"] = kwh.acChargeKwh;
  ex["batteryUsedKwh"] = kwh.batteryUsedKwh;
  ex["efficiencyMethod"] = effMethod;
  ex["batteryAmpsEstimated"] = battAmpsEstimated;

  latestJson = "";
  serializeJson(doc, latestJson);

  if (postBatch(latestJson)) {
    lastServerOkMs = millis();
    flushSpool();
    if (processPendingCommands()) {
      lastSlowPollMs = 0; // Refresh active settings readback on next poll
    }
  } else {
    spoolAppend(latestJson);
  }
}

static void publishGenericTelemetry(
  const char* protoTag, const char* idPrefix, const char* note,
  float pvV, float pvA, float pvW,
  float acV, float acA, float acW, float acVA, float acHz,
  float mainsV, float mainsW, float bypassW, float acChgW,
  float battV, float battA, float battSoc, float tempC,
  bool mainsBypass, const char* modeStr, float ratedW, float tareW
) {
  float effPct = 0.0f, lossW = 0.0f;
  if (!mainsBypass && acW >= 18.0f) {
    lossW = round(tareW + 0.045f * acW + 0.035f * (acW * acW / max(500.0f, ratedW)));
    effPct = round((acW / (acW + lossW)) * 1000.0f) / 10.0f;
  }
  updateKwh(pvW, acW, mainsW, bypassW, acChgW, battV, battA);

  JsonDocument doc;
  doc["id"] = String(idPrefix) + String((uint64_t)millis());
  doc["timestamp"] = isoNow();
  doc["solarVolts"] = pvV;
  doc["solarAmps"] = pvA;
  doc["solarWatts"] = pvW;
  doc["inverterVolts"] = acV;
  doc["inverterAmps"] = acA;
  doc["inverterWatts"] = acW;
  doc["efficiency"] = effPct;
  doc["lossWatts"] = lossW;
  doc["batteryVolts"] = battV;
  doc["batteryAmps"] = battA;
  if (battSoc >= 0 && battSoc <= 100) doc["batterySoC"] = battSoc;
  doc["gridFreq"] = acHz;
  doc["panelTemp"] = tempC;
  doc["systemMode"] = mainsV > 80.0f ? "hybrid" : "off-grid";
  doc["notes"] = note;

  JsonObject ex = doc["extra"].to<JsonObject>();
  ex["protocol"] = protoTag;
  ex["mode"] = modeStr;
  ex["mainsBypass"] = mainsBypass;
  ex["mainsVolts"] = mainsV;
  ex["mainsWatts"] = mainsW;
  ex["acBypassWatts"] = bypassW;
  ex["acChargeWatts"] = acChgW;
  ex["apparentVA"] = acVA;
  ex["pvKwh"] = kwh.pvKwh;
  ex["acTotalKwh"] = kwh.acTotalKwh;
  ex["acMainsKwh"] = kwh.acMainsKwh;
  ex["acBypassKwh"] = kwh.acBypassKwh;
  ex["acChargeKwh"] = kwh.acChargeKwh;
  ex["batteryUsedKwh"] = kwh.batteryUsedKwh;

  latestJson = "";
  serializeJson(doc, latestJson);
  if (postBatch(latestJson)) {
    lastServerOkMs = millis();
    flushSpool();
  } else {
    spoolAppend(latestJson);
  }
}

void pollLuxPowerEg4() {
  uint16_t r[32] = {0};
  uint16_t t[4] = {0};
  if (!modbusReadInput(0, 32, r)) { inverterOnline = false; return; }
  inverterOnline = true;
  lastInverterOkMs = millis();
  delay(60);
  bool hasT = modbusReadInput(64, 4, t);
  {
    JsonDocument rawDoc;
    JsonArray a0 = rawDoc["input0"].to<JsonArray>();
    for (int i = 0; i < 32; i++) a0.add(r[i]);
    JsonArray a1 = rawDoc["input64"].to<JsonArray>();
    for (int i = 0; i < 4; i++) a1.add(t[i]);
    latestRawFrame = "";
    serializeJson(rawDoc, latestRawFrame);
  }

  float pv1V = r[1] * 0.1f, pv2V = r[2] * 0.1f, pv3V = r[3] * 0.1f;
  float pvW  = (float)(r[7] + r[8] + r[9]);
  float pvV  = (pv1V > 10.0f) ? pv1V : ((pv2V > 10.0f) ? pv2V : pv3V);
  float pvA  = (pvV > 5.0f) ? round((pvW / pvV) * 100.0f) / 100.0f : 0.0f;
  float battV = r[4] * 0.1f;
  float battSoc = (float)(r[5] & 0xFF);
  float battChgW = r[10], battDischW = r[11];
  float battA = (battV > 10.0f) ? round(((battDischW - battChgW) / battV) * 100.0f) / 100.0f : 0.0f;
  float mainsV = r[12] * 0.1f;
  float mainsHz = r[15] * 0.01f;
  float invW = r[16], acChgW = r[17];
  float epsV = r[20] * 0.1f, epsHz = r[23] * 0.01f, epsW = r[24], epsVA = r[25];
  float gridImportW = r[27];

  float acW = (epsW > 0.0f) ? epsW : invW;
  float acV = (epsV > 50.0f) ? epsV : mainsV;
  float acHz = (epsHz > 40.0f) ? epsHz : mainsHz;
  float acVA = (epsVA > 0.0f) ? epsVA : acW;
  float acA = (acV > 10.0f) ? round((acVA / acV) * 100.0f) / 100.0f : 0.0f;
  float tempC = hasT ? (float)t[1] : 0.0f;
  bool mainsBypass = (gridImportW > 10.0f && battDischW < 1.0f && pvW < 20.0f);
  float bypassW = mainsBypass ? acW : 0.0f;

  publishGenericTelemetry(
    "luxpower_eg4", "esp32-lux-", "ESP32-S3 EG4/LuxPower Modbus",
    pvV, pvA, pvW, acV, acA, acW, acVA, acHz,
    mainsV, gridImportW, bypassW, acChgW,
    battV, battA, battSoc, tempC,
    mainsBypass, mainsBypass ? "MAINS BYPASS" : "HYBRID / EPS", 6000.0f, 50.0f
  );
}

void pollDeyeSolark() {
  uint16_t bPv[4] = {0};   // 109..112
  uint16_t bMain[44] = {0}; // 150..193
  uint16_t bTmp[2] = {0};  // 90..91
  if (!modbusReadHolding(150, 44, bMain)) { inverterOnline = false; return; }
  inverterOnline = true;
  lastInverterOkMs = millis();
  delay(60);
  bool hasPv = modbusReadHolding(109, 4, bPv);
  delay(60);
  bool hasTmp = modbusReadHolding(90, 2, bTmp);
  {
    JsonDocument rawDoc;
    JsonObject m = rawDoc["deyeRegs"].to<JsonObject>();
    m["91"]  = bTmp[1];
    m["109"] = bPv[0];
    m["111"] = bPv[2];
    m["150"] = bMain[0];
    m["169"] = bMain[169 - 150];
    m["175"] = bMain[175 - 150];
    m["178"] = bMain[178 - 150];
    m["182"] = bMain[182 - 150];
    m["183"] = bMain[183 - 150];
    m["186"] = bMain[186 - 150];
    m["187"] = bMain[187 - 150];
    m["190"] = bMain[190 - 150];
    m["191"] = bMain[191 - 150];
    m["192"] = bMain[192 - 150];
    latestRawFrame = "";
    serializeJson(rawDoc, latestRawFrame);
  }

  float pv1V = hasPv ? bPv[0] * 0.1f : 0.0f;
  float pv2V = hasPv ? bPv[2] * 0.1f : 0.0f;
  float pvW  = (float)(bMain[186 - 150] + bMain[187 - 150]);
  float pvV  = (pv1V > 10.0f) ? pv1V : pv2V;
  float pvA  = (pvV > 5.0f) ? round((pvW / pvV) * 100.0f) / 100.0f : 0.0f;

  float mainsV = bMain[0] * 0.1f;
  int16_t gridW = (int16_t)bMain[169 - 150];
  int16_t invW  = (int16_t)bMain[175 - 150];
  float loadW   = (float)bMain[178 - 150];
  float acW     = (loadW > 0.0f) ? loadW : max(0.0f, (float)invW);
  float acV     = (mainsV > 50.0f) ? mainsV : 240.0f;
  float acA     = (acV > 10.0f) ? round((acW / acV) * 100.0f) / 100.0f : 0.0f;
  float acHz    = bMain[192 - 150] * 0.01f;
  float battSoc = (float)bMain[182 - 150];
  float battV   = bMain[183 - 150] * 0.01f;
  int16_t battW = (int16_t)bMain[190 - 150];
  float battA   = ((int16_t)bMain[191 - 150]) * 0.01f;
  float tempC   = hasTmp ? ((int16_t)bTmp[1] - 1000) * 0.1f : 0.0f;
  bool mainsBypass = (gridW > 20 && battW <= 0 && pvW < 20.0f);
  float mainsW = max(0.0f, (float)gridW);
  float bypassW = mainsBypass ? acW : 0.0f;
  float acChgW = (gridW > 20 && battW < -10) ? (float)(-battW) : 0.0f;

  publishGenericTelemetry(
    "deye_solark", "esp32-deye-", "ESP32-S3 Deye/Sol-Ark Modbus",
    pvV, pvA, pvW, acV, acA, acW, acW, acHz,
    mainsV, mainsW, bypassW, acChgW,
    battV, battA, battSoc, tempC,
    mainsBypass, mainsBypass ? "MAINS BYPASS" : "HYBRID SOLAR", 9000.0f, 60.0f
  );
}

void pollGrowattModbus() {
  uint16_t r[38] = {0};
  if (!modbusReadInput(0, 38, r)) { inverterOnline = false; return; }
  inverterOnline = true;
  lastInverterOkMs = millis();
  {
    JsonDocument rawDoc;
    JsonArray a0 = rawDoc["growatt0"].to<JsonArray>();
    for (int i = 0; i < 38; i++) a0.add(r[i]);
    latestRawFrame = "";
    serializeJson(rawDoc, latestRawFrame);
  }

  uint16_t st = r[0];
  float pv1V = r[1] * 0.1f, pv2V = r[2] * 0.1f;
  float pv1W = (((uint32_t)r[3] << 16) | r[4]) * 0.1f;
  float pv2W = (((uint32_t)r[5] << 16) | r[6]) * 0.1f;
  float pvW  = round(pv1W + pv2W);
  float pvV  = (pv1V > 10.0f) ? pv1V : pv2V;
  float pvA  = (pvV > 5.0f) ? round((pvW / pvV) * 100.0f) / 100.0f : 0.0f;
  float acW  = round((((uint32_t)r[9] << 16) | r[10]) * 0.1f);
  float acVA = round((((uint32_t)r[11] << 16) | r[12]) * 0.1f);
  float battV = r[17] * 0.01f;
  float battSoc = (float)r[18];
  float mainsV = r[20] * 0.1f;
  float acV = r[22] * 0.1f;
  float acHz = r[23] * 0.01f;
  float tempC = r[25] * 0.1f;
  float acA = r[34] * 0.1f;
  float mainsW = round((((uint32_t)r[36] << 16) | r[37]) * 0.1f);
  bool mainsBypass = (st >= 8 && st <= 11);
  float bypassW = mainsBypass ? acW : 0.0f;
  float acChgW = (st == 6 || st == 7 || st == 8 || st == 10) ? max(0.0f, mainsW - bypassW) : 0.0f;
  float battA = (battV > 10.0f) ? round(((mainsBypass ? -pvW : (acW - pvW)) / battV) * 100.0f) / 100.0f : 0.0f;

  publishGenericTelemetry(
    "growatt_modbus", "esp32-grw-", "ESP32-S3 Growatt SPF Modbus",
    pvV, pvA, pvW, acV, acA, acW, acVA, acHz,
    mainsV, mainsW, bypassW, acChgW,
    battV, battA, battSoc, tempC,
    mainsBypass, mainsBypass ? "MAINS BYPASS" : "INVERTER / BATTERY", 3000.0f, 35.0f
  );
}

void pollInverter() {
  if (cfgProtocol == "voltronic_qpigs") {
    pollVoltronicQpigs();
  } else if (cfgProtocol == "luxpower_eg4") {
    pollLuxPowerEg4();
  } else if (cfgProtocol == "deye_solark") {
    pollDeyeSolark();
  } else if (cfgProtocol == "growatt_modbus") {
    pollGrowattModbus();
  } else {
    pollPowMrSrne();
  }
}

static bool discoverServerOnLan() {
  if (WiFi.status() != WL_CONNECTED) return false;
  static bool udpStarted = false;
  if (!udpStarted) {
    discoveryUdp.begin(DISCOVERY_UDP_PORT + 1);
    udpStarted = true;
  }
  while (discoveryUdp.parsePacket() > 0) {
    while (discoveryUdp.available()) discoveryUdp.read();
  }
  discoveryUdp.beginPacket(IPAddress(255, 255, 255, 255), DISCOVERY_UDP_PORT);
  discoveryUdp.print("SSU_DISCOVER");
  discoveryUdp.endPacket();

  uint32_t deadline = millis() + 1000;
  while (millis() < deadline) {
    esp_task_wdt_reset();
    int pktLen = discoveryUdp.parsePacket();
    if (pktLen > 0) {
      char buf[256];
      int n = discoveryUdp.read(buf, sizeof(buf) - 1);
      if (n > 0) {
        buf[n] = '\0';
        JsonDocument doc;
        if (!deserializeJson(doc, buf) && String((const char*)(doc["ssu"] | "")) == "server") {
          String foundUrl = String((const char*)(doc["url"] | ""));
          while (foundUrl.endsWith("/")) foundUrl.remove(foundUrl.length() - 1);
          if (foundUrl.startsWith("http://") || foundUrl.startsWith("https://")) {
            if (foundUrl != cfgServerBase) {
              cfgServerBase = foundUrl;
              prefs.begin("ssu", false);
              prefs.putString("srv_base", cfgServerBase);
              prefs.end();
              sysLog("[AUTO] Discovered Sunny Side Up server: %s", cfgServerBase.c_str());
            }
            return true;
          }
        }
      }
    }
    delay(10);
  }
  return false;
}

static void announceEsp32OnLan() {
  if (WiFi.status() != WL_CONNECTED) return;
  JsonDocument doc;
  doc["ssu"] = "esp32";
  doc["ip"] = WiFi.localIP().toString();
  doc["protocol"] = cfgProtocol;
  doc["baud"] = cfgBaud;
  doc["transport"] = usbReady ? "USB-OTG (CH340)" : "UART2";
  doc["online"] = inverterOnline;
  doc["hostname"] = OTA_HOSTNAME;
  String payload;
  serializeJson(doc, payload);
  discoveryUdp.beginPacket(IPAddress(255, 255, 255, 255), DISCOVERY_UDP_PORT);
  discoveryUdp.print(payload);
  discoveryUdp.endPacket();
}

void loop() {
  esp_task_wdt_reset();
  ArduinoOTA.handle();
  web.handleClient();
  uint32_t now = millis();
  if (WiFi.status() == WL_CONNECTED) {
    if (now - lastBeaconMs >= 15000) {
      lastBeaconMs = now;
      announceEsp32OnLan();
    }
    bool needDiscover = cfgServerBase.isEmpty() || (now - lastServerOkMs >= 15000);
    if (needDiscover && (now - lastDiscoverTryMs >= 15000)) {
      lastDiscoverTryMs = now;
      discoverServerOnLan();
    }
  }
  if (now - lastPollMs >= POLL_MS) {
    lastPollMs = now;
    pollInverter();
    checkConnectionWatchdog();
  }
}
