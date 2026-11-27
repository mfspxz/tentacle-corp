# Security policy

- Every route requires `Authorization: Bearer <ROUTER_KEY>` (constant-time
  comparison). Missing `ROUTER_KEY` secret → 503 fail-closed, never open.
- Lane API keys live in Worker secrets, never in code, logs, or error messages.
- Failover treats 401/402/403 as dead-key (aborts the lane, trips the breaker);
  404 as dead-model (rotates within the lane); 200-with-empty-completion as
  degraded (fails over).
- Report vulnerabilities privately — do not open a public issue with exploit
  details.
