import { describe, expect, it } from "vitest";
import { checkReason, compareLatest, parseQuery, searchRecords, testHistory, timeline } from "./records.ts";
import type { LabRow, SearchData } from "./records.ts";

const lab = (id: string, code: string, value: number | null, date: string, extra: Partial<LabRow> = {}): LabRow => ({
  id, test_code: code, test_name: code.toUpperCase(), value, unit: code === "hba1c" ? "%" : "mg/dL", collected_on: date, flag: "normal", document_id: `d-${date}`, ...extra,
});

describe("values to check", () => {
  it("passes values that look right", () => {
    expect(checkReason({ test_code: "hba1c", test_name: "HbA1c", value: 6.1, unit: "%", ref_low: 4, ref_high: 5.6 })).toBeNull();
  });
  it("flags impossible values, missing units and reversed ranges", () => {
    expect(checkReason({ test_code: "hba1c", test_name: "HbA1c", value: 61, unit: "%" })).toMatch(/isn't possible/);
    expect(checkReason({ test_code: "hemoglobin", test_name: "Hb", value: 13.2, unit: null })).toMatch(/unit/);
    expect(checkReason({ test_code: "tsh", test_name: "TSH", value: 2, unit: "uIU/mL", ref_low: 4.5, ref_high: 0.4 })).toMatch(/reversed/);
    expect(checkReason({ test_code: "other", test_name: "Lp(a)", value: 3000, unit: "nmol/L", ref_high: 75 })).toMatch(/decimal/);
    expect(checkReason({ test_code: "other", test_name: "Urine culture", value: null, value_text: null, unit: null })).toMatch(/No result/);
  });
  it("passes on the AI's own doubt", () => {
    expect(checkReason({ test_code: "ldl", test_name: "LDL", value: 128, unit: "mg/dL" }, "Smudged digit")).toBe("Smudged digit");
  });
});

describe("history", () => {
  const rows = [lab("1", "hba1c", 7.2, "2025-06-01"), lab("2", "hba1c", 6.8, "2025-12-01"), lab("3", "hba1c", 6.4, "2026-06-01"), lab("4", "ldl", 140, "2026-06-01")];
  it("keeps one result per date, oldest first", () => {
    expect(testHistory([...rows, lab("5", "hba1c", 6.5, "2026-06-01")], "hba1c").map((r) => r.value)).toEqual([7.2, 6.8, 6.5]);
  });
  it("compares the latest with the one before", () => {
    expect(compareLatest(testHistory(rows, "hba1c"))).toEqual({ latest: 6.4, previous: 6.8, change: -0.4, changePct: -5.9, daysApart: 182, direction: "down" });
    expect(compareLatest([{ value: 100, collected_on: "2026-01-01" }, { value: 101, collected_on: "2026-02-01" }])!.direction).toBe("same");
    expect(compareLatest(testHistory(rows, "ldl"))!.previous).toBeNull();
  });
});

const data: SearchData = {
  labs: [
    lab("a", "hba1c", 7.2, "2025-06-01", { flag: "high", document_id: "doc1" }),
    lab("b", "hba1c", 6.4, "2026-06-01", { flag: "high", document_id: "doc2" }),
    lab("c", "tsh", 2.1, "2026-06-01", { unit: "uIU/mL", document_id: "doc2" }),
    lab("d", "vitamin_d", 14, "2026-06-01", { unit: "ng/mL", flag: "low", document_id: "doc2" }),
  ],
  documents: [
    { id: "doc1", file_name: "june-2025.pdf", doc_type: "lab_report", report_date: "2025-06-01", lab_name: "Vijaya Diagnostics", created_at: "2025-06-02T00:00:00Z" },
    { id: "doc2", file_name: "annual.pdf", doc_type: "lab_report", report_date: "2026-06-01", lab_name: "Apollo", created_at: "2026-06-02T00:00:00Z" },
    { id: "doc3", file_name: "rx.jpg", doc_type: "prescription", report_date: "2026-06-05", lab_name: null, created_at: "2026-06-05T00:00:00Z" },
  ],
  analyses: [{ document_id: "doc2", summary: "Sugar control has improved. Vitamin D is low.", findings: [{ title: "Low vitamin D", explanation: "Below range" }] }],
  conditions: [{ id: "c1", name: "Type 2 diabetes", status: "active", notes: null, created_at: "2025-06-10T00:00:00Z", source_document_id: "doc1" }],
  medications: [{ id: "m1", name: "Metformin 500", dose: "500 mg", frequency: "twice a day", active: true, start_date: "2025-06-10", created_at: "2025-06-10T00:00:00Z", source_document_id: "doc3" }],
};

describe("search", () => {
  it("understands topics, years and thresholds", () => {
    expect(parseQuery("when was my sugar above 7 in 2025?")).toMatchObject({ years: ["2025"], threshold: { op: ">", value: 7 } });
    expect(parseQuery("thyroid").codes).toContain("tsh");
  });
  it("finds results by topic and cites them", () => {
    const hits = searchRecords("my sugar results", data);
    expect(hits[0].kind).toBe("lab");
    expect(hits.filter((h) => h.kind === "lab").map((h) => h.id)).toEqual(expect.arrayContaining(["lab:a", "lab:b"]));
    expect(hits.find((h) => h.id === "condition:c1")).toBeTruthy();
  });
  it("applies a threshold and a year", () => {
    expect(searchRecords("hba1c above 7", data).filter((h) => h.kind === "lab").map((h) => h.id)).toEqual(["lab:a"]);
    expect(searchRecords("sugar in 2026", data).filter((h) => h.kind === "lab").map((h) => h.id)).toEqual(["lab:b"]);
  });
  it("finds documents and medicines by words", () => {
    expect(searchRecords("vitamin d", data).map((h) => h.id)).toEqual(expect.arrayContaining(["lab:d", "document:doc2"]));
    expect(searchRecords("metformin", data)[0].id).toBe("medication:m1");
    expect(searchRecords("prescriptions", data)[0].id).toBe("document:doc3");
  });
});

describe("timeline", () => {
  it("lists reports, out-of-range results, conditions and medicines, newest first", () => {
    const t = timeline(data);
    expect(t[0].date >= t[t.length - 1].date).toBe(true);
    expect(t.filter((e) => e.kind === "result").map((e) => e.source)).toEqual(expect.arrayContaining(["lab:a", "lab:b", "lab:d"]));
    expect(t.some((e) => e.source === "lab:c")).toBe(false);
    expect(t.find((e) => e.kind === "medicine_started")).toMatchObject({ title: "Metformin 500", document_id: "doc3" });
  });
});
