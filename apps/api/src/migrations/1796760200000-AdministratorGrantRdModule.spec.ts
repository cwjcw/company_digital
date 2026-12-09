import { AdministratorGrantRdModule1796760200000 } from "./1796760200000-AdministratorGrantRdModule";

describe("administrator grant R&D module constraint migration", () => {
  it("updates the database whitelist to every currently administrable module", async () => {
    const query = jest.fn().mockResolvedValue([]);
    await new AdministratorGrantRdModule1796760200000().up({ query } as never);
    expect(query).toHaveBeenCalledTimes(2);
    expect(query.mock.calls[0][0]).toContain("DROP CONSTRAINT IF EXISTS ck_administrator_grants_modules");
    expect(query.mock.calls[1][0]).toContain("ADD CONSTRAINT ck_administrator_grants_modules");
    for (const code of ["project-task", "finance", "abnormal-expense", "rd", "knowledge"]) {
      expect(query.mock.calls[1][0]).toContain(`\"${code}\"`);
    }
  });

  it("is forward-only so existing administrator grants cannot be invalidated", async () => {
    await expect(new AdministratorGrantRdModule1796760200000().down()).rejects.toThrow("Forward-only");
  });
});
