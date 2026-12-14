import { describe, expect, it } from "vitest";
import { machineLabel } from "../src/ui/machine";

describe("machineLabel", () => {
  it("keeps MAC / WIN for names starting with mac / win", () => {
    expect(machineLabel("macmini")).toBe("MAC");
    expect(machineLabel("Win11")).toBe("WIN");
  });
  it("shortens other names to the last part, at most 3 characters", () => {
    expect(machineLabel("studio-dev")).toBe("DEV");
    expect(machineLabel("office_laptop")).toBe("LAP");
    expect(machineLabel("studio")).toBe("STU");
    expect(machineLabel("host.local")).toBe("LOC");
  });
  it("is empty for an empty name", () => {
    expect(machineLabel("")).toBe("");
    expect(machineLabel("--")).toBe("");
  });
});
