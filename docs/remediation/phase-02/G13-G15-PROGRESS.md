# Phase 02 — G13–G15 progress

Status: **OPEN**. This document records verified changes; it does not close the phase.

## G13 — Socket subscriptions

- The browser now shares room subscriptions across consumers of the same Socket.IO connection. It sends one subscribe for each active room and unsubscribes when its last consumer leaves.
- Reconnection subscribes the active room set again. A disposed page stops receiving both live events and late synchronization results.
- Live events are delivered only when their server supplied `rooms` intersect the consumer's requested rooms. Each consumer has its own sequence and duplicate tracker, so one component cannot suppress delivery to another.
- The React hook uses a unique scope when the caller does not supply one. Replacing a scope cannot be undone by a stale cleanup.
- Targeted browser tests cover duplicate delivery, shared rooms, unsubscription, reconnect, and late sync responses. Backend G13 room limits and unsubscribe behavior were already implemented in commit `7c0bcbe`.

## G14 — API information exposure

- The unauthenticated `/api/v1/audit/health` endpoint exposed `totalIndexedEvents`, a count of audit records, and queried the audit collection on every public probe. The public response now contains only its probe status, with no ledger count or collection query. A focused test verifies the response.

## Remaining release gates

- G12 still needs live Socket.IO load measurements with the real MongoDB deployment, verification of new indexes in the target database, and final consumer compatibility evidence. See `G12-REALTIME-AUTHORIZATION.md`.
- G13 still needs a deployment backed by the target MongoDB, authorization and pagination checks under concurrent load, and confirmation of all event consumers in the running application.
- G14 and G15 need the original group-specific acceptance criteria. The available report gives broad security review areas but no complete issue inventory. The public audit probe finding above is verified; no claim of complete G14/G15 coverage is made.
- The existing global backend lint and frontend test failures remain separate release gates.
