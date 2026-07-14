/**
 * =============================================================================
 *  Sunny Side Up — Persistent NVS queue for offline telemetry
 * =============================================================================
 *
 *  When Wi-Fi is unavailable, telemetry records are serialized to CBOR
 *  and written into a ring-buffer in Preferences (NVS).
 *
 *  On reconnect, queueDrain() replays all records to the backend.
 */
#ifndef SSU_QUEUE_PERSISTENT_H
#define SSU_QUEUE_PERSISTENT_H

#include <stdint.h>
#include <cstddef>

// Maximum number of records to retain in the queue
#ifndef SSU_QUEUE_MAX_RECORDS
#define SSU_QUEUE_MAX_RECORDS  64
#endif

/**
 * TelemetryRecord — fixed-size serialisable record stored in NVS.
 * Each record = 128 bytes CBOR-encoded.
 */
struct TelemetryRecord {
    uint8_t  cbor[128];
    uint8_t  cbor_len;
    uint32_t timestamp_ms;
};

/**
 * PersistentQueue — NVS-backed ring buffer.
 *
 * Usage:
 *   PersistentQueue q;
 *   q.begin();                          // call once in setup
 *   q.enqueue(&record);                 // add a record
 *   size_t n = q.count();               // how many pending?
 *   q.dequeue(&record);                 // pop oldest
 *   q.clear();                          // empty the queue
 */
class PersistentQueue {
public:
    PersistentQueue();

    /** Initialize the NVS namespace. Call in setup(). */
    void begin();

    /** Enqueue a record. Returns false if queue is full. */
    bool enqueue(const TelemetryRecord* rec);

    /** Dequeue the oldest record. Returns false if queue is empty. */
    bool dequeue(TelemetryRecord* rec);

    /** Peek at a record without removing it. Returns false if empty. */
    bool peek(TelemetryRecord* rec) const;

    /** Number of records currently in the queue. */
    uint8_t count() const;

    /** Clear all queued records. */
    void clear();

    /** Drain the entire queue, calling sender() for each record. */
    using SenderFn = bool (*)(const TelemetryRecord*);
    size_t drain(SenderFn sender);

private:
    static constexpr const char* NS = "solar-q";
    static constexpr const char* KEY_HEAD = "q_head";
    static constexpr const char* KEY_TAIL = "q_tail";

    uint8_t _head = 0;  // next write position
    uint8_t _tail = 0;  // next read position
    uint8_t _count = 0;

    bool _save();
    bool _load();
};

#endif // SSU_QUEUE_PERSISTENT_H
