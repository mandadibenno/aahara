import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { FOOD_INDEX } from "@core/foods-data.ts";
import { fmt, relativeTime, slotForTime } from "../lib/format.ts";
import { buyText } from "../pages/Grocery.tsx";
import { draftTotals, itemFromFood } from "../pages/Log.tsx";
import { passwordProblem } from "../pages/Auth.tsx";
import { Meter, ProvenanceChip, Ring } from "../components/ui.tsx";
import { NotConfigured } from "../pages/NotConfigured.tsx";

describe("formatting", () => {
  it("formats numbers the Indian way", () => {
    expect(fmt(123456)).toBe("1,23,456");
    expect(fmt(null)).toBe("–");
    expect(fmt(1.234, 1)).toBe("1.2");
  });
  it("describes how long ago something happened", () => {
    const now = Date.parse("2026-12-01T10:00:00Z");
    expect(relativeTime("2026-12-01T09:55:00Z", now)).toBe("5 min ago");
    expect(relativeTime("2026-11-30T09:00:00Z", now)).toBe("yesterday");
    expect(relativeTime(null, now)).toBe("never");
  });
  it("guesses the meal from the time of day", () => {
    expect(slotForTime(new Date(2026, 11, 1, 8, 30))).toBe("breakfast");
    expect(slotForTime(new Date(2026, 11, 1, 13, 30))).toBe("lunch");
    expect(slotForTime(new Date(2026, 11, 1, 20, 45))).toBe("dinner");
  });
});

describe("food logging maths", () => {
  it("builds log items from the food table and totals them", () => {
    const items = [itemFromFood(FOOD_INDEX.get("idli")!, 3), itemFromFood(FOOD_INDEX.get("sambar")!, 150)];
    const t = draftTotals(items);
    expect(t.kcal).toBe(Math.round(items[0].nutrients.kcal + items[1].nutrients.kcal));
    expect(items[0].unit).toBe("pc");
  });
  it("rounds grocery quantities to what you can buy", () => {
    expect(buyText(FOOD_INDEX.get("rice_raw")!, 740)).toBe("750 g");
    expect(buyText(FOOD_INDEX.get("tomato")!, 1350)).toBe("1.5 kg"); // +10% for fresh produce
    expect(buyText(FOOD_INDEX.get("egg")!, 13)).toBe("13 eggs");
    expect(buyText(FOOD_INDEX.get("milk_toned")!, 2240)).toBe("2.25 L");
  });
});

describe("sign-up rules", () => {
  it("requires a strong password", () => {
    expect(passwordProblem("short")).toMatch(/10 characters/);
    expect(passwordProblem("alllowercase1")).toMatch(/upper/);
    expect(passwordProblem("Good-Passw0rd")).toBeNull();
  });
});

describe("components", () => {
  it("exposes progress to assistive technology", () => {
    render(<Meter label="Protein" value={50} max={80} />);
    const bar = screen.getByRole("progressbar", { name: "Protein" });
    expect(bar).toHaveAttribute("aria-valuenow", "50");
    expect(bar).toHaveAttribute("aria-valuemax", "80");
  });
  it("labels the calorie ring", () => {
    render(<Ring value={900} max={1400} label="900 of 1400 kilocalories eaten">500</Ring>);
    expect(screen.getByRole("img", { name: /900 of 1400/ })).toBeInTheDocument();
  });
  it("labels where a number came from", () => {
    render(<ProvenanceChip value="wearable" />);
    expect(screen.getByText("Wearable estimate")).toHaveAttribute("title", expect.stringMatching(/watch/));
  });
  it("never shows sample data when unconfigured", () => {
    render(<NotConfigured />);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/isn't connected/);
    expect(screen.getByText(/never displays sample data/)).toBeInTheDocument();
  });
});
