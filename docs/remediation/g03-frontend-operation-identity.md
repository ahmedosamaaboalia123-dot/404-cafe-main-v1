# G03 — Frontend operation identity (initial implementation)

Base: f8b862a0431bb1b499bad5b8f91e31c31169a18f. Preserve G01/G02 backend behavior. Introduce stable resource slots, block duplicate in-flight/uncertain submissions, keep unresolved evidence through UI reset/remount, and use Web Locks when available. Persist changed records rather than overwriting the full stale map. Bind the employee identity at authentication and preserve request epoch across replays. Restrict ambiguous transport retries and legacy mutation retries. Known G02 scopes are used for core financial hooks. 

Limitations: browser storage read/modify/write is not a transaction across tabs without Web Locks; public checkout and direct API callers still require audit; status UI/reconciliation and complete scope alignment are not included in this initial commit. No claim of complete G03 until verified. No main merge or deployment.
