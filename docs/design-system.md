# Ojas brand and design system

> **2026-12 healthcare rebuild:** the identity moved from "warm botanical" (forest, turmeric, Fraunces, Plus Jakarta Sans) to **"calm intelligence"**: deep teal `#0f5b52` for trust, saffron `#e0782f` for warmth and energy, a porcelain base `#f5f3ee`, and near-black `#0b0f0e` in dark mode. **Instrument Serif** is used only for human moments (page titles and the daily briefing sentence); **Geist** is used for everything you read and every number, with tabular figures. Severity colours (good, warn, bad) appear only on real flags. Navigation is five places (Today, Food, Ask Ojas, Move, Health), with the profile ("Me") top right on phones and in the sidebar on desktop. Sections use quiet underline tabs, glanceable information uses bento tiles, and Today shows at most three rule-based priorities. The tokens live in `web/src/styles.css`. Sections below that describe the earlier palette are kept for history.

## Name

**Ojas** (OH-jus). In Ayurveda, *ojas* is the essence of vitality: the glow of good health that comes from nourishing food, rest and balance. It is short, easy to say in any language, rooted in the Indian food culture the app is built around, and works as a premium global brand. Tagline: **Vitality, in rhythm.** The AI companion inside the app shares the name.

The repository, Supabase project and the Android package keep their original `aahara` identifiers so production data, deep links (`aahara://pair`) and deployments are unaffected.

## Research notes

What we took from the best consumer health products, and what we deliberately did differently:

| Product | What works | What we avoid / do differently |
|---|---|---|
| Apple Health / Fitness | Rings make a day legible at a glance; strong typographic hierarchy; one colour per data type | Summary tiles become a long, flat list; little sense of what matters *now* |
| Oura | Calm, premium restraint; a single readiness idea up front; serif-like display numerals | Dark-only mood; scores without guidance |
| WHOOP | Clear daily focus (strain / recovery); confident data visualisation | Black, athletic, performance-competitive tone that does not suit weight loss |
| Fitbit | Friendly, approachable; badges and challenges | Badge spam and competitive leaderboards |
| Samsung Health | Rich tile dashboard covering everything | Dense, admin-like grids; equal weight for every tile |
| Lifesum | Warm food-first visuals, playful illustration | Calorie-centric pressure; diet-culture framing |

Principles we derived:

1. **One idea first.** Every screen opens with the single most relevant thing. Today reorders itself by time of day (morning: briefing and breakfast; evening: tomorrow's plan and wind-down).
2. **Colour means something.** Each data domain keeps one colour everywhere (energy terracotta, protein forest, carbs turmeric, fat lavender, fibre leaf, water lagoon, sleep dusk, movement amber, heart rose, mind teal).
3. **Warmth over clinic.** Cream paper, forest and turmeric; no hospital blues, no neon gradients, no glassmorphism except the tab bar's subtle blur.
4. **Kind gamification.** Gardens only grow, streaks never shame, no calorie or weight competitions, everything can be switched off.
5. **The companion is the voice of the app,** not a separate chatbot: Ojas briefs you on Today, has its own tab, and appears wherever it helps.

## Palette

| Token | Light | Dark | Use |
|---|---|---|---|
| `--bg` | `#f6f2ea` cream | `#0e1512` | app background |
| `--surface` | `#fffdf9` | `#151f1b` | cards |
| `--primary` | `#1f5c4a` forest | `#84cfae` mint | actions, brand |
| `--accent` | `#d98e1f` turmeric | `#f2b65a` | eyebrows, highlights, the drop |
| `--text` | `#1b2620` | `#edf1ec` | body text (contrast ≥ 12:1) |
| `--muted` | `#5e6a62` | `#a3b0a8` | secondary text (≥ 4.5:1 on surfaces) |

Domain colours: `--c-energy`, `--c-protein`, `--c-carbs`, `--c-fat`, `--c-fibre`, `--c-water`, `--c-sleep`, `--c-move`, `--c-heart`, `--c-mind`. Components accept `--c` to pick one.

## Typography

- **Fraunces** (600, soft optical setting) for page titles, hero numbers and moments of delight. Self-hosted Latin subset (~18 KB per weight).
- **Plus Jakarta Sans** (variable) for everything you read. Self-hosted (~27 KB).
- Telugu and Devanagari fall back to Noto system fonts.
- Scale: display 1.75–2.35 rem (fluid), section 1.08 rem, body 1 rem, small 0.875 rem, eyebrow 0.72 rem uppercase tracked.
- Numbers use tabular figures.

## Layout and shape

- 4-pt spacing grid; cards 22 px radius, hero 28 px, controls 14–16 px.
- Phone: floating tab bar (Today · Plan · + Log · Ojas · More) with safe-area insets; 48 px minimum touch targets.
- Tablet: wider single column with two-up grids. Desktop (≥ 960 px): sectioned side rail and a two-column card flow.
- Depth: two soft shadows (`--shadow`, `--shadow-lg`), never borders and heavy shadows together.

## Brand assets

- `web/public/logo.svg`: the mark: an almost-closed ring (your daily rhythm, and the progress rings inside the app) with a golden drop of vitality rising from the gap.
- `web/public/logo-fullbleed.svg`: full-bleed version for Android maskable and Apple touch icons.
- Regenerate icons from `web/`: `npx pwa-assets-generator && node scripts/icons.mjs`.
- Android companion: `android/app/src/main/res/drawable/ic_launcher_foreground.xml` uses the same geometry.
- Instant splash is inlined in `web/index.html`; the companion orb is `Orb` in `web/src/components/brand.tsx`.

## Illustration and icons

- Icons: Lucide, 2 px stroke, placed on tinted tiles (`.tile-icon`) using the domain colour.
- Illustrations: one family of inline SVGs (`Illustration` in `brand.tsx`): soft blob ground, rounded shapes, forest + turmeric + one domain colour, coloured by CSS variables so they theme automatically.

## Motion

- Page entrance 420 ms rise; sheets slide up with spring easing; rings and meters fill over ~1 s; numbers count up.
- Celebrations (confetti of leaves and drops) only for genuine milestones, never for routine taps.
- `prefers-reduced-motion` disables all animation, celebrations included.

## Design preview

`npm run dev:preview -w web` starts the app on port 5174 with an in-memory sample household, so every signed-in screen can be reviewed without an account. It exists only in that Vite mode; a production build in that mode is refused.
