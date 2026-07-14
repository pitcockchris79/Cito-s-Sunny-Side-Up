/**
 *  Persistent NVS queue for offline telemetry records.
 */
#include "output/queue_persistent.h"
#include <Preferences.h>
#include <string.h>

static Preferences s_prefs;

extern "C" {

PersistentQueue::PersistentQueue() {}

void PersistentQueue::begin() {
    s_prefs.begin(NS, false);  // false = read/write
    _load();
}

bool PersistentQueue::_save() {
    bool ok = true;
    ok &= s_prefs.putUInt(KEY_HEAD, _head) != 0;
    ok &= s_prefs.putUInt(KEY_TAIL, _tail) != 0;
    ok &= s_prefs.putUChar("q_cnt", _count) != 0;
    return ok;
}

bool PersistentQueue::_load() {
    _head  = s_prefs.getUInt(KEY_HEAD, 0);
    _tail  = s_prefs.getUInt(KEY_TAIL, 0);
    _count = s_prefs.getUChar("q_cnt", 0);
    return true;
}

bool PersistentQueue::enqueue(const TelemetryRecord* rec) {
    if (_count >= SSU_QUEUE_MAX_RECORDS) return false;

    char key[12];
    snprintf(key, sizeof(key), "q_%03u", _head);
    s_prefs.putBytes(key, rec, sizeof(TelemetryRecord));

    _head = (_head + 1) % SSU_QUEUE_MAX_RECORDS;
    _count++;
    return _save();
}

bool PersistentQueue::dequeue(TelemetryRecord* rec) {
    if (_count == 0) return false;

    char key[12];
    snprintf(key, sizeof(key), "q_%03u", _tail);

    size_t len = s_prefs.getBytes(key, rec, sizeof(TelemetryRecord));
    if (len != sizeof(TelemetryRecord)) return false;

    // Clear the slot
    memset(rec, 0, sizeof(TelemetryRecord));
    s_prefs.remove(key);

    _tail = (_tail + 1) % SSU_QUEUE_MAX_RECORDS;
    _count--;
    return _save();
}

bool PersistentQueue::peek(TelemetryRecord* rec) const {
    if (_count == 0) return false;

    char key[12];
    snprintf(key, sizeof(key), "q_%03u", _tail);
    size_t len = s_prefs.getBytes(key, rec, sizeof(TelemetryRecord));
    return len == sizeof(TelemetryRecord);
}

uint8_t PersistentQueue::count() const {
    return _count;
}

void PersistentQueue::clear() {
    while (_count > 0) {
        char key[12];
        snprintf(key, sizeof(key), "q_%03u", _tail);
        s_prefs.remove(key);
        _tail = (_tail + 1) % SSU_QUEUE_MAX_RECORDS;
        _count--;
    }
    _head = _tail = _count = 0;
    _save();
}

size_t PersistentQueue::drain(SenderFn sender) {
    size_t sent = 0;
    TelemetryRecord rec;
    // Drain oldest → newest
    while (dequeue(&rec)) {
        if (sender(&rec)) {
            sent++;
        } else {
            // Re-enqueue at tail on failure
            enqueue(&rec);
            break;
        }
    }
    return sent;
}

} // extern "C"
