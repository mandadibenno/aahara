# UX research and design rationale

This document records the competitor analysis and usability research behind Aahara's interface. Every visual and interaction decision in `web/` traces back to a finding here.

## 1. Competitor analysis

| App | What it does well | Where it falls short for us |
|---|---|---|
| **HealthifyMe (Healthify)** | Large Indian food database; "Snap" photo logging trained on Indian dishes; Ria AI coach with voice and Hinglish; WhatsApp logging. Photo results are shown for review before they count. | Company-claimed photo accuracy is 60-70%, and thalis are hard. No couple or shared-cooking model. Key features are paywalled. |
| **MyFitnessPal** | Biggest food database. Acquired Cal AI; photo "Meal Scan" takes about 8 s. | Reviewers rate photo accuracy weakly. Barcode, meal scan and macro-by-meal moved behind Premium. Western food bias. |
| **Cal AI** | Photo-first logging. About ±6.5% on simple meals in one review. | Accuracy drops on mixed dishes. Little coaching or medical context. |
| **MacroFactor** | Adaptive expenditure algorithm that recalculates targets from intake and weight trend. Explicitly non-judgemental design (no red "over budget" warnings). Fast logging. | No Indian focus; photo logging limited; no medical reports or couples. |
| **Cronometer** | Accurate, micronutrient-level tracking. | Data-dense UI; high logging effort. |
| **Noom** | Behaviour-change psychology and lessons. | Generic food guidance; subscription-heavy. |
| **Fitbit personal health coach (Gemini)** | Conversational onboarding; uses device data, profile and, since March 2026, medical records for proactive guidance. | Building a plan took about 20 minutes for one reviewer. Wellness-only disclaimer. Single person, Fitbit ecosystem. |
| **Samsung Health** | Rich watch data (sleep stages, body composition, stress). | Coaching is device-centric; stress data stays inside Samsung Health and isn't exposed to Health Connect. |
| **Oura / Whoop** | One daily "readiness / recovery" summary with a short explanation, which reduces data overload. | No nutrition planning. |

Sources: TechCrunch and Inc42 coverage of HealthifyMe Snap and Ria (2023-2025); 2026 calorie-tracker roundups (The Next Web, Jotform, programminginsider); MacroFactor's comparison pages; Google's Fitbit coach announcements (Aug 2025 - Mar 2026); Samsung developer blog on Health Connect. Vendor-published accuracy figures are treated as claims, not facts.

### Gaps Aahara fills

1. **Couples who cook together.** No mainstream app plans one menu with two portion sizes, two calorie targets and one grocery list. This is the core differentiator.
2. **The plan is ready before you wake up.** Competitors generate plans on demand (Fitbit's coach can take minutes). Aahara prepares tomorrow's plan every evening in the background.
3. **Medical context with guardrails.** Reports are explained in plain language, but values are checked by deterministic rules as well as the AI, and nothing extracted by AI counts as clinical until the person confirms it.
4. **Indian home food first.** Telangana and South Indian staples, household measures (katori, tumbler, phulka), and seasonal produce.
5. **Data provenance.** Every number says where it came from: lab report, wearable estimate, AI estimate, or the person.

## 2. Research findings that shape the design

| Finding | Design decision |
|---|---|
| Logging burden is the main reason people abandon food tracking (Cordeiro et al., CHI 2015; 2024 scoping review on AI dietary assessment). | Photo-first logging; **one tap "Ate as planned"** on every planned meal; voice logging; saved meals. Manual search is the fallback, not the default. |
| AI photo estimates are least accurate for mixed dishes and thalis. | Every AI estimate opens a **review sheet** with per-item amounts, confidence and a single clarifying question. Nothing is logged until the person confirms. |
| Shame-based feedback reduces adherence; weight stigma harms outcomes (Puhl & Suh 2015; MacroFactor's non-judgemental model). | **No red "over budget" states.** Over-target shows neutral amber with factual text. Red is reserved for medical urgency only. |
| Daily weight fluctuates 0.5-1.5 kg from water; showing raw numbers alone drives anxiety and quitting (Hacker's Diet; trend-weight apps such as Happy Scale and Libra). | Weight chart shows **raw dots plus a smoothed trend line**, and progress is reported on the trend. |
| One synthesised daily summary beats a dashboard of numbers (Oura and Whoop readiness patterns; Nielsen Norman Group on information overload). | Today starts with **one AI brief card** (headline plus 2-3 actions), then detail on demand. |
| Thumb reach: the bottom third of a phone screen is easiest to reach one-handed (Hoober 2013); Material 3 recommends 3-5 bottom navigation destinations. | **Bottom tab bar with 5 destinations** (Today, Plan, Log, Progress, More). Log is the centre, emphasised primary action. |
| Touch targets under 44-48 px cause errors (WCAG 2.2 2.5.8; Apple HIG 44 pt; Material 48 dp). | All interactive targets are at least 44×44 px. |
| Contrast and colour-blindness: about 8% of men have a colour-vision deficiency. | WCAG AA contrast (4.5:1 text, 3:1 graphics). Status always carries **text and an icon**, never colour alone. |
| Many users read in a second language; plain language improves comprehension of medical information (CDC Clear Communication Index). | Plain-language summaries for reports; units and household measures together ("45 g raw ≈ 1 small katori cooked"). |
| Consent must be specific, informed and revocable (India's DPDP Act 2023; GDPR Art. 7). | **Granular consents** (health data, AI processing, wearable sync, partner sharing, notifications), each explained in one sentence, revocable in Settings with immediate effect. Partner sharing is per category and off by default. |
| Reduced-motion preferences and vestibular disorders. | Motion is subtle (150-250 ms), purposeful, and disabled under `prefers-reduced-motion`. |
| Dark mode reduces glare at night, when evening logging and planning happen. | Light and dark themes built from the same tokens; follows the system by default, with a manual override. |

## 3. Design system

- **Colour.** Calm teal primary (`#0f766e` light / `#5eead4` dark) signals health without alarm. Warm amber for "attention", red only for medical urgency, green for "on track". Neutral warm greys for surfaces so food photos look natural.
- **Typography.** The system UI font stack (fast, native, good Indic-script fallback through Noto Sans). Tabular numerals for all metrics so values don't jitter as they update. Base size 16 px; nothing smaller than 12.5 px.
- **Layout.** Mobile-first single column (max 640 px) with cards. On wide screens the bottom bar becomes a side rail and content widens to two columns.
- **Components.** Card, ring progress (calories), bar meters (macros), stat tiles with source and "synced x min ago", provenance chips, bottom sheets for review flows, toast confirmations with undo for destructive actions.
- **Charts.** Line plus trend (weight), bars (calories against target, steps), stacked bars (sleep stages). Each chart has a text summary for screen readers.

## 4. Key flows

1. **Morning:** open the app, read the brief card, see today's plan with your portions, tap "Ate as planned" after each meal.
2. **Unplanned meal:** tap Log, take a photo (or speak), review and adjust the items, save.
3. **Evening (automatic):** the agent reviews the day, writes a summary, prepares tomorrow's shared plan and sends "Tomorrow's plan is ready".
4. **New lab report:** upload it, get a plain-language explanation, confirm the extracted values, see what changed since last time, and get questions to ask your doctor.
5. **Couple setup:** one partner creates an invite code, the other joins, and each chooses exactly what to share.
