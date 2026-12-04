import { describe, expect, it } from "vitest";
import { conditionChanges, medDraft } from "./healthProfile.ts";
import { parseTimes } from "../components/HealthProfileFields.tsx";

const row = (id: string, name: string, provenance = "self_reported", status = "active") => ({ id, name, provenance, status });

describe("health profile saving", () => {
  it("adds new conditions, deletes your own removed ones and resolves ones read from a report", () => {
    const saved = [row("1", "Gout"), row("2", "Hypothyroidism", "clinical_extracted"), row("3", "PCOS"), row("4", "Anaemia", "self_reported", "resolved")];
    expect(conditionChanges(saved, ["gout", "Type 2 diabetes", "Anaemia"])).toEqual({
      add: ["Type 2 diabetes", "Anaemia"],
      remove: ["3"],
      resolve: ["2"],
    });
    expect(conditionChanges([], [])).toEqual({ add: [], remove: [], resolve: [] });
  });

  it("reads reminder times leniently and drops invalid ones", () => {
    expect(parseTimes("7:00, 21:30 07:00")).toEqual(["07:00", "21:30"]);
    expect(parseTimes("25:00, 9:75, noon")).toEqual([]);
  });

  it("turns a saved medicine into an editable draft", () => {
    expect(medDraft({ id: "m", name: "Thyronorm", dose: "50 mcg", frequency: null, times: ["07:00:00"], active: true, provenance: "self_reported" }))
      .toEqual({ id: "m", name: "Thyronorm", dose: "50 mcg", frequency: "", times: "07:00" });
  });
});
