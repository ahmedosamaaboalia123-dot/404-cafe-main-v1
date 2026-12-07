/**
 * AUD-S07: Audit Subsystem Circuit Breaker
 * Protects POS cashier checkout and customer ordering threads from database outages,
 * timeouts, or degradation in the audit logging pipeline.
 *
 * State Machine:
 *  - CLOSED: Normal operation; write requests pass through to MongoDB.
 *  - OPEN: Tripped due to repeated errors; calls bypass database directly to resilience buffer.
 *  - HALF_OPEN: Cooldown passed; probes database health with controlled requests.
 */

export const CIRCUIT_STATES = Object.freeze({
  CLOSED: 'CLOSED',
  OPEN: 'OPEN',
  HALF_OPEN: 'HALF_OPEN'
});

export class AuditCircuitBreaker {
  constructor(options = {}) {
    this.failureThreshold = options.failureThreshold ?? 5;
    this.cooldownPeriodMs = options.cooldownPeriodMs ?? 30000;
    this.successThreshold = options.successThreshold ?? 2;

    this.state = CIRCUIT_STATES.CLOSED;
    this.consecutiveFailures = 0;
    this.consecutiveSuccesses = 0;
    this.lastFailureTime = null;
    this.lastStateChange = new Date();
    this.totalTrips = 0;
  }

  getState() {
    return {
      state: this.state,
      consecutiveFailures: this.consecutiveFailures,
      consecutiveSuccesses: this.consecutiveSuccesses,
      lastFailureTime: this.lastFailureTime,
      lastStateChange: this.lastStateChange,
      totalTrips: this.totalTrips,
      isOpen: this.state === CIRCUIT_STATES.OPEN,
      isAvailable: this.state !== CIRCUIT_STATES.OPEN
    };
  }

  trip() {
    this.state = CIRCUIT_STATES.OPEN;
    this.lastFailureTime = Date.now();
    this.lastStateChange = new Date();
    this.totalTrips += 1;
    this.consecutiveFailures = this.failureThreshold;
    this.consecutiveSuccesses = 0;
  }

  reset() {
    this.state = CIRCUIT_STATES.CLOSED;
    this.consecutiveFailures = 0;
    this.consecutiveSuccesses = 0;
    this.lastFailureTime = null;
    this.lastStateChange = new Date();
  }

  async execute(operation, fallback) {
    const now = Date.now();

    // 1. If Circuit is OPEN, check if cooldown period has elapsed
    if (this.state === CIRCUIT_STATES.OPEN) {
      if (this.lastFailureTime && now - this.lastFailureTime >= this.cooldownPeriodMs) {
        // Transition to HALF_OPEN to probe recovery
        this.state = CIRCUIT_STATES.HALF_OPEN;
        this.lastStateChange = new Date();
        this.consecutiveSuccesses = 0;
      } else {
        // Fast-fail: directly divert to fallback
        if (typeof fallback === 'function') {
          return await fallback(new Error('CircuitBreaker: OPEN - Audit DB is quarantined'));
        }
        return null;
      }
    }

    // 2. Execute operation in CLOSED or HALF_OPEN state
    try {
      const result = await operation();

      // Operation succeeded
      if (this.state === CIRCUIT_STATES.HALF_OPEN) {
        this.consecutiveSuccesses += 1;
        if (this.consecutiveSuccesses >= this.successThreshold) {
          this.reset();
        }
      } else {
        this.consecutiveFailures = 0;
      }

      return result;
    } catch (error) {
      // Operation failed
      this.consecutiveFailures += 1;
      this.lastFailureTime = Date.now();

      if (this.state === CIRCUIT_STATES.HALF_OPEN || this.consecutiveFailures >= this.failureThreshold) {
        this.trip();
      }

      if (typeof fallback === 'function') {
        return await fallback(error);
      }
      throw error;
    }
  }
}

// Global default singleton for audit ingestion resilience
export const auditCircuitBreaker = new AuditCircuitBreaker({
  failureThreshold: 5,
  cooldownPeriodMs: 30000,
  successThreshold: 2
});
