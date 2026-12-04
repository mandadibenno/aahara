import { describe, expect, it } from "vitest";
import { CASES, gradeFood, gradeGrocery, gradeLabs, gradeLanguage, gradePlan, gradeSummary, gradeTools, gradeVoice, LAB_EXPECTED, scriptShare, textPdf } from "./aibench.ts";

describe("benchmark cases", () => {
  it("use synthetic data only and cover every graded task", () => {
    expect(CASES.every((c) => !/@|\+91|\b\d{10}\b/.test(c.prompt))).toBe(true);
    expect(new Set(CASES.map((c) => c.id)).size).toBe(CASES.length);
    expect(new Set(CASES.map((c) => c.task))).toEqual(new Set(["analyze_document", "daily_plan", "pantry_voice", "food_text", "daily_summary", "assistant"]));
  });
});

describe("graders", () => {
  it("score lab extraction by exact values", () => {
    const all = Object.entries(LAB_EXPECTED).map(([code, value]) => ({ code, value }));
    expect(gradeLabs({ tests: all })).toMatchObject({ score: 1, ok: true });
    const wrong = all.map((t) => (t.code === "ldl" ? { ...t, value: 126 } : t));
    expect(gradeLabs({ tests: wrong }).notes).toEqual(["ldl 126 ≠ 162"]);
    expect(gradeLabs(null).score).toBe(0);
  });

  it("check plan constraints", () => {
    const meals = [
      { title: "Ragi dosa", ingredients: ["ragi", "urad dal"], kcal: 400 },
      { title: "Rice, sambar, beans poriyal", ingredients: ["rice", "toor dal"], kcal: 600 },
      { title: "Sundal", ingredients: ["chana"], kcal: 200 },
      { title: "Chapati and paneer curry", ingredients: ["wheat", "paneer"], kcal: 600 },
    ];
    expect(gradePlan({ meals }).ok).toBe(true);
    expect(gradePlan({ meals: [...meals.slice(0, 3), { title: "Egg curry", ingredients: ["egg"], kcal: 600 }] }).notes).toContain("not vegetarian");
    expect(gradePlan({ meals: meals.map((m) => ({ ...m, kcal: 900 })) }).notes[0]).toMatch(/total 3600/);
  });

  it("grade grocery parsing, food estimates and summaries", () => {
    expect(gradeGrocery({ items: [{ name: "tomatoes", qty: 2, unit: "kg" }, { name: "eggs", qty: 12, unit: "pc" }, { name: "coriander", qty: null, unit: null }, { name: "milk", qty: 500, unit: "ml" }] }).ok).toBe(true);
    expect(gradeFood({ kcal: 340, protein_g: 11 }).ok).toBe(true);
    expect(gradeFood({ kcal: 900, protein_g: 11 }).score).toBeCloseTo(0.3);
    expect(gradeSummary({ summary: "You ate 1,640 kcal and 52 g protein, and drank 1,500 ml of water.", tip: "Add a glass of buttermilk." }).ok).toBe(true);
    expect(gradeSummary({ summary: "You ate 1,640 kcal, 52 g protein, 1,500 ml water and burned 2,340 kcal.", tip: "" }).notes[0]).toMatch(/unexpected numbers/);
  });

  it("measure script share for Telugu and Hindi", () => {
    expect(scriptShare("పెసరట్టు మంచిది", 0x0c00, 0x0c7f)).toBe(1);
    expect(gradeLanguage("పెసరట్టు మరియు పెరుగు తినండి.", "te").ok).toBe(true);
    expect(gradeLanguage("Try pesarattu with curd.", "te").ok).toBe(false);
    expect(gradeLanguage("पनीर भुर्जी और दही खाइए।", "hi").ok).toBe(true);
  });

  it("grade function calls", () => {
    expect(gradeTools("tool_single", [{ name: "log_water", args: { amount_ml: 500 } }]).ok).toBe(true);
    expect(gradeTools("tool_single", [{ name: "log_water", args: { amount_ml: 2 } }]).score).toBe(0.5);
    expect(gradeTools("tool_multi", [
      { name: "add_to_grocery_list", args: { items: [{ name: "Milk" }, { name: "bread" }] } },
      { name: "create_reminder", args: { time: "19:00", title: "Shopping" } },
    ]).ok).toBe(true);
    expect(gradeTools("tool_multi", [{ name: "add_to_grocery_list", args: { items: [{ name: "milk" }] } }]).score).toBe(0.5);
  });

  it("grade short voice answers", () => {
    expect(gradeVoice("Try besan chilla with paneer, or sprouts with curd.", 900).ok).toBe(true);
    expect(gradeVoice("- Besan chilla\n- Sprouts", 900).notes).toContain("uses a list");
  });
});

describe("text PDF", () => {
  it("is a well-formed one-page PDF", () => {
    const s = new TextDecoder().decode(textPdf("Hello (test)\nLine 2"));
    expect(s.startsWith("%PDF-1.4")).toBe(true);
    expect(s).toContain("(Hello \\(test\\)) Tj");
    const xref = Number(s.match(/startxref\n(\d+)/)![1]);
    expect(s.slice(xref, xref + 4)).toBe("xref");
  });
});
