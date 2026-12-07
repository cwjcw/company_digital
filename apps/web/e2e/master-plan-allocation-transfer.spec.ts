import { expect, test } from "@playwright/test";
import contracts from "@kdos/contracts";

const resource = "mps-order-allocations";
const source = "0199d000-0000-7000-8000-000000000010";
const target = "0199d000-0000-7000-8000-000000000020";

test("shared allocation group shows its exact impact, cancels cleanly and confirms once", async ({ page }, testInfo) => {
  const fields = contracts.tablePermissionFieldsFor(resource).filter(field => ["divisionId", "orderNumber", "itemCode", "allocatedQuantity", "supplierName"].includes(field.key));
  const user = { sub: "synthetic-transfer-user", permissions: ["*"], isSystemAdmin: true, tableDataScopes: [] };
  let division = source;
  const writes: Record<string, unknown>[] = [];
  await page.addInitScript(user => {
    localStorage.setItem("accessToken", "synthetic-intercepted-token");
    localStorage.setItem("sessionUser", JSON.stringify(user));
  }, user);
  // Every API request is intercepted, including writes. No real business records are changed.
  await page.route("**/api/v1/**", async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path.endsWith("/auth/me")) return route.fulfill({ json: user });
    if (path.endsWith("/meta")) return route.fulfill({ json: { resource, fields, createFields: [], actions: { update: true } } });
    if (path.includes("/references/organizations")) return route.fulfill({ json: [{ id: source, name: "合成事业部", pathLabel: "合成事业部" }, { id: target, name: "合成采购部", pathLabel: "合成采购部" }] });
    if (path.endsWith("/division-transfer/preview")) return route.fulfill({ json: {
      allocationId: "synthetic-second", version: 1, currentDivisionId: source, targetDivisionId: target,
      allocationCount: 2, totalAllocatedQuantity: "9.8", allocations: [{ id: "synthetic-first", allocatedQuantity: "5.9",supplierName:"合成旧供应商",targetSupplierName:"合成供应链" }, { id: "synthetic-second", allocatedQuantity: "3.9",supplierName:"合成旧供应商",targetSupplierName:"合成供应链" }],
      canTransfer: true, reasons: [], previewFingerprint: "synthetic-preview"
    } });
    if (path.endsWith("/division-transfer/confirm")) {
      writes.push(request.postDataJSON());
      division = target;
      return route.fulfill({ json: { status: "SUCCESS", message: "合成测试转移完成" } });
    }
    if (path.includes("/division-transfer/")) return route.fulfill({ json: { status: "SUCCESS", message: "合成测试转移完成" } });
    if (path.endsWith(`/resources/${resource}`)) return route.fulfill({ json: {
      rows: ["synthetic-first", "synthetic-second"].map((id, index) => ({ id, version: division === source ? 1 : 2, orderNumber: "SYN-GROUP-ORDER", itemCode: "SYN-GROUP-ITEM", allocatedQuantity: index ? "3.9" : "5.9", supplierName:division===source?"合成旧供应商":"合成供应链", divisionId: division, canUpdate: true })), total: 2
    } });
    return route.fulfill({ json: [] });
  });
  await page.goto(`/master-plan-system/${resource}`);
  await page.getByRole("button", { name: /进入\s*编辑模式/ }).click();
  const row = page.locator("tr.ant-table-row").nth(1);
  const chooseTarget = async () => {
    await row.locator(".ant-select-selector").click();
    await page.locator(".kdos-organization-option").filter({ hasText: "合成采购部" }).click();
  };
  await chooseTarget();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("2 条分配共享一套计划");
  await expect(dialog).toContainText("5.9 + 3.9；合计：9.8");
  await expect(dialog.getByText("供应商名称：合成旧供应商 → 合成供应链")).toHaveCount(2);
  expect(writes).toHaveLength(0);
  await page.screenshot({ path: testInfo.outputPath("shared-allocation-confirm.png"), fullPage: true });
  await dialog.getByRole("button", { name: /取\s*消/ }).click();
  await expect(dialog).toHaveCount(0);
  await expect(row.locator(".kdos-organization-selected-label")).toHaveText("合成事业部");
  expect(writes).toHaveLength(0);
  await chooseTarget();
  await dialog.getByRole("button", { name: "确认整组转移" }).click();
  await expect.poll(() => writes.length).toBe(1);
  expect(writes[0]).toMatchObject({ confirmSourceGroup: true, targetDivisionId: target, expectedVersion: 1, previewFingerprint: "synthetic-preview" });
  await expect(page.locator("tr.ant-table-row .kdos-organization-selected-label")).toHaveText(["合成采购部", "合成采购部"]);
  await expect(page.getByRole("cell",{name:"合成供应链",exact:true})).toHaveCount(2);
});
