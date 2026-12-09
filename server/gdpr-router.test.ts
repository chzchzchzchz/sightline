import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { mockUser, mockAuthContext } from "./test-utils";

vi.mock("./db", () => {
  const chain = {
    select: () => chain,
    from: () => chain,
    where: () => chain,
    orderBy: () => chain,
    limit: async () => [{ id: 1, name: "Test Org", slug: "test-org" }],
  };
  return {
    getDb: vi.fn().mockResolvedValue(chain),
  };
});

vi.mock("./_core/audit-extended", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./_core/audit-extended")>();
  return { ...actual, logOrgUpdated: vi.fn().mockResolvedValue(undefined) };
});

vi.mock("./_core/security", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./_core/security")>();
  return { ...actual, getClientIP: vi.fn().mockReturnValue("127.0.0.1") };
});

/**
 * GDPR data subject rights: export all org data, delete org data.
 * Export is readable by any authenticated admin; delete requires adminProcedure
 * with confirm: true literal. Both are organization-scoped.
 */

describe("gdpr.export", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("returns org data for an admin user", async () => {
    const { gdprRouter } = await import("./gdpr-router");
    const caller = gdprRouter.createCaller(mockAuthContext);
    const result = await caller.export({});

    expect(result.organization).toEqual({ id: 1, name: "Test Org", slug: "test-org" });
  });

  it("rejects a non-admin user", async () => {
    const { gdprRouter } = await import("./gdpr-router");
    const caller = gdprRouter.createCaller({
      ...mockAuthContext,
      user: { ...mockUser, role: "user" as const },
    });
    await expect(caller.export({})).rejects.toThrow("Admin access required");
  });

  it("rejects an unauthenticated user", async () => {
    const { gdprRouter } = await import("./gdpr-router");
    const caller = gdprRouter.createCaller({ user: null, orgId: null });
    await expect(caller.export({})).rejects.toThrow("You must be logged in");
  });
});

describe("gdpr.delete", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("deletes org data when confirm is true", async () => {
    const deleteWhere = vi.fn().mockResolvedValue({ affectedRows: 5 });
    const db: any = {
      delete: vi.fn().mockReturnValue({ where: deleteWhere }),
    };

    vi.doMock("./db", async (importOriginal) => {
      const actual = await importOriginal<typeof import("./db")>();
      return { ...actual, getDb: vi.fn().mockResolvedValue(db) };
    });

    vi.doMock("./_core/audit-extended", async (importOriginal) => {
      const actual = await importOriginal<typeof import("./_core/audit-extended")>();
      return { ...actual, logOrgUpdated: vi.fn().mockResolvedValue(undefined) };
    });

    vi.doMock("./_core/security", async (importOriginal) => {
      const actual = await importOriginal<typeof import("./_core/security")>();
      return { ...actual, getClientIP: vi.fn().mockReturnValue("127.0.0.1") };
    });

    const { gdprRouter } = await import("./gdpr-router");
    const caller = gdprRouter.createCaller({
      ...mockAuthContext,
      req: { headers: { "user-agent": "test" } },
    });
    const result = await caller.delete({ confirm: true });

    expect(result.success).toBe(true);
    expect(result.message).toContain("deleted");
  });

  it("rejects delete without confirm", async () => {
    vi.doMock("./db", async (importOriginal) => {
      const actual = await importOriginal<typeof import("./db")>();
      return { ...actual, getDb: vi.fn().mockResolvedValue({}) };
    });

    const { gdprRouter } = await import("./gdpr-router");
    const caller = gdprRouter.createCaller(mockAuthContext);
    await expect(caller.delete({ confirm: false } as any)).rejects.toThrow();
  });
});
