---
name: scheduled-task-reliability
description: KDOS production scheduled-task reliability reviews and incident governance. Use for consecutive production failures, restart recovery, retry budgets, real entry-point tests, SQL contract verification, runtime evidence, or deployment acceptance of scheduled jobs.
---

# Scheduled Task Reliability

Apply with `kdos-task-orchestration` and `docs/operations/TASK_REGISTRY.md`. This Skill governs reliability review and acceptance; it does not authorize changing a task's cadence, recipients, data, or production runtime beyond the user's stated scope.

## Required review

1. **Test the real entry.** Exercise the production command chain and the scheduler's actual result validator. A successful business API call does not prove the scheduled workflow works. Replace only external systems that the task owner explicitly allows; keep orchestration, application commands, database writes, idempotency, and notification transactions real.
2. **Verify database contracts.** Check each orchestration SQL statement against the actual relation, columns, types, constraints, and bound parameters. Use the isolated PostgreSQL schema/database for integration tests. Do not add columns to mask an incorrect query.
3. **Persist stage recovery.** Identify each durable stage boundary, success marker, task identity, and business date. A new process must verify ownership and successful publication before reusing a stage. Never infer failure from a lost response or failed poll; unknown commit status requires reconciliation.
4. **Persist retry budgets.** Count a business attempt once across all stages, include standalone stage retries and pre-stage reservation, and serialize reservations so parallel processes cannot claim the same budget. Transport retries must reuse the same task identity and remaining budget. Preserve documented limits and delay.
5. **Own asynchronous lifecycles.** A caller that launches asynchronous work must either await its completion or retain a durable owner. Poll failure is not business failure. Process exit, connection teardown, and service startup must not terminate another valid run or erase its state. Reap only runs proven stale under an explicit lease/timeout contract.
6. **Escalate repeated incidents.** For consecutive production failures, audit the connected entry point, shell, CLI, application services, adapters, SQL, persistence, retries, messages, dashboards, and their tests. Reproduce the observed failure before changing code. Add an end-to-end regression for the actual entry rather than fixing only the last exception.
7. **Label acceptance evidence precisely.** Report separately: code complete; unit tests; PostgreSQL integration; scheduled-entry end-to-end; deployed version; production manual recovery; production command verification; natural scheduled execution; business data restored; and message components delivered. Use PASS/FAIL/PENDING/BLOCKED and link each claim to evidence. Do not claim a future schedule has passed.

## Safety and evidence

- Preserve task cadence, retry count, source watermarks, credentials, recipients, historical runs, and existing business idempotency unless specifically authorized.
- Do not use production data as a test fixture. Keep test PostgreSQL isolated and external adapter fixtures synthetic.
- Keep logs in `outputs/logs/YYYY-MM-DD/<task-slug>/` with Asia/Shanghai timestamps and restrictive permissions. Never log credentials, financial rows, or message tokens.
- Record the task registry, current progress file, relevant code paths, actual production version, rollback procedure, and unresolved monitoring gaps.
