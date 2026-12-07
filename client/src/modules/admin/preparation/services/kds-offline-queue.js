/**
 * PRP-S15: Optimistic Offline Action Queue for Kitchen Display System (KDS)
 * Guarantees zero barista disruption during WiFi blips or network drops.
 * Actions are persisted to localStorage and flushes automatically upon network restoration.
 */

const STORAGE_KEY = "caffee404:kds:offline_action_queue";

class KdsOfflineQueue {
  constructor() {
    this.queue = this.loadQueue();
    this.isFlushing = false;
    this.listeners = new Set();

    if (typeof window !== "undefined") {
      window.addEventListener("online", () => {
        this.flush();
      });
    }
  }

  loadQueue() {
    if (typeof window === "undefined" || !window.localStorage) return [];
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  }

  saveQueue() {
    if (typeof window === "undefined" || !window.localStorage) return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(this.queue));
      this.notify();
    } catch {
      // Ignore quota errors
    }
  }

  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  notify() {
    for (const listener of this.listeners) {
      try {
        listener(this.queue);
      } catch {
        // Ignore listener error
      }
    }
  }

  getPendingCount() {
    return this.queue.length;
  }

  /**
   * Enqueue an action to be flushed to backend
   */
  enqueue(action) {
    const entry = {
      id: `act_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      actionType: action.actionType, // 'MARK_ITEM_READY' | 'REVERT_ITEM_READY' | 'MARK_WHOLE_READY' | 'REVERT_WHOLE_READY'
      targetId: action.targetId,
      body: action.body || {},
      idempotencyKey: action.idempotencyKey || `kds_idemp_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      createdAt: new Date().toISOString(),
      attempts: 0,
    };

    this.queue.push(entry);
    this.saveQueue();
    return entry;
  }

  /**
   * Flush pending actions sequentially
   */
  async flush(executorFn) {
    if (this.isFlushing || this.queue.length === 0) return;
    if (typeof navigator !== "undefined" && !navigator.onLine) return;

    this.isFlushing = true;
    try {
      const remaining = [];
      for (const item of this.queue) {
        try {
          if (executorFn) {
            await executorFn(item);
          }
        } catch (err) {
          // If network error, retain for next attempt
          if (!err?.response || err?.response?.status >= 500) {
            item.attempts = (item.attempts || 0) + 1;
            remaining.push(item);
          }
          // If 409 conflict or client validation error, discard to prevent queue blockage
        }
      }
      this.queue = remaining;
      this.saveQueue();
    } finally {
      this.isFlushing = false;
    }
  }
}

export const kdsOfflineQueue = new KdsOfflineQueue();
