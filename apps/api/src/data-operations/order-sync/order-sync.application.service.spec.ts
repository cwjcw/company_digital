import { formatShanghaiTimestamp, OrderSyncApplicationService } from "./order-sync.application.service";

describe("OrderSyncApplicationService failure notification", () => {
  const actor = { userId: "00000000-0000-7000-8000-000000000001", displayName: "sync-worker", requestId: "req-1", source: "API" as const };

  it("enqueues one deduplicated event only after a failure was persisted", async () => {
    const repository = { failRun: jest.fn().mockResolvedValue({
      id: "run-1", run_type: "INCREMENTAL", completed_at: "2026-11-18T01:00:00Z", source_account_name: "科加智能",
      source_system: "T+", last_successful_sync_at: "2026-11-15T13:30:00Z", consecutive_failure_count: 2,
      next_expected_at: "2026-11-18T01:30:00Z",
    }) };
    const notifications = { enqueueEvent: jest.fn().mockResolvedValue({ created: true }) };
    const service = new OrderSyncApplicationService(repository as never, {} as never, notifications as never);

    await service.fail("run-1", "tplus-kejia", "阶段=INCREMENTAL，流=inbound_detail，错误=SQL Server error", 0, actor);

    expect(repository.failRun).toHaveBeenCalledWith("run-1", "tplus-kejia", expect.any(String), 0, actor, undefined);
    expect(notifications.enqueueEvent).toHaveBeenCalledTimes(1);
    expect(notifications.enqueueEvent).toHaveBeenCalledWith("KAINAN", expect.objectContaining({
      eventType: "erp.order_sync.failed", dedupKey: "erp-sync-failure:run-1",
      payload: expect.objectContaining({ sourceName: "科加智能", failedAt: "2026-11-18 09:00:00", failedPhase: "INCREMENTAL", runId: "run-1",
        consecutiveFailureCount: 2, lastSuccessfulAt: "2026-11-15 21:30:00", nextExpectedAt: "2026-11-18 09:30:00" }),
    }));
  });

  it("does not enqueue a duplicate event when the run is already closed", async () => {
    const notifications = { enqueueEvent: jest.fn() };
    const service = new OrderSyncApplicationService({ failRun: jest.fn().mockResolvedValue(null) } as never, {} as never, notifications as never);
    await service.fail("run-1", "tplus-kejia", "failed", 0, actor);
    expect(notifications.enqueueEvent).not.toHaveBeenCalled();
  });

  it("does not undo the persisted failure when alert enqueue fails", async () => {
    const notifications = { enqueueEvent: jest.fn().mockRejectedValue(new Error("outbox unavailable")) };
    const service = new OrderSyncApplicationService({ failRun: jest.fn().mockResolvedValue({
      id: "run-1", run_type: "INCREMENTAL", source_account_name: "科加智能", completed_at: "2026-11-18T01:00:00Z",
    }) } as never, {} as never, notifications as never);
    await expect(service.fail("run-1", "tplus-kejia", "failed", 0, actor)).resolves.toBeTruthy();
  });

  it("formats timestamps as Beijing wall time without UTC suffixes", () => {
    expect(formatShanghaiTimestamp("2026-11-29T10:00:00.000Z")).toBe("2026-11-29 18:00:00");
  });

  it("sends one deduplicated recovery event only for a persisted FAILED to ACTIVE transition", async () => {
    const completed = { completed_at: "2026-11-29T10:30:12Z", source_account_name: "科加智能", source_status: "ACTIVE", recovered: true,
      recovery: { firstFailedAt: "2026-11-29T10:00:00Z", consecutiveFailureCount: 2, recordsRead: 17, recordsInserted: 3, recordsUpdated: 4 } };
    const repository = { completeRun: jest.fn().mockResolvedValue(completed) };
    const notifications = { enqueueEvent: jest.fn().mockResolvedValue({ created: true }) };
    const service = new OrderSyncApplicationService(repository as never, {} as never, notifications as never);

    await service.complete("run-2", "tplus-kejia", {}, actor);
    expect(notifications.enqueueEvent).toHaveBeenCalledTimes(1);
    expect(notifications.enqueueEvent).toHaveBeenCalledWith("KAINAN", expect.objectContaining({
      eventType: "erp.sync.recovered", dedupKey: "erp-sync-recovery:tplus-kejia:run-2",
      payload: expect.objectContaining({ firstFailedAt: "2026-11-29 18:00:00", recoveredAt: "2026-11-29 18:30:12",
        consecutiveFailureCount: 2, recordsRead: 17, recordsInserted: 3, recordsUpdated: 4, sourceStatus: "同步已恢复（ACTIVE）" }),
    }));
  });

  it("does not emit recovery alerts for normal success and does not fail sync if enqueue fails", async () => {
    const notifications = { enqueueEvent: jest.fn().mockRejectedValue(new Error("outbox unavailable")) };
    const normal = new OrderSyncApplicationService({ completeRun: jest.fn().mockResolvedValue({ recovered: false }) } as never, {} as never, notifications as never);
    await normal.complete("run-normal", "e10-main", {}, actor);
    expect(notifications.enqueueEvent).not.toHaveBeenCalled();

    const recovered = new OrderSyncApplicationService({ completeRun: jest.fn().mockResolvedValue({
      completed_at: "2026-11-29T10:30:12Z", source_account_name: "科加智能", source_status: "ACTIVE", recovered: true,
      recovery: { firstFailedAt: "2026-11-29T10:00:00Z", consecutiveFailureCount: 1, recordsRead: 0, recordsInserted: 0, recordsUpdated: 0 },
    }) } as never, {} as never, notifications as never);
    await expect(recovered.complete("run-3", "tplus-kejia", {}, actor)).resolves.toMatchObject({ recovered: true });
  });
});
