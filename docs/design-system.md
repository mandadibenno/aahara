# Ojas brand and design system

> **Current look (2026-12-03, user decision): glass and colour.** Black and white carry the structure: text, primary buttons and the logo tile. Colour is for joy and meaning.
>
> - **Glass:** cards, lists, the tab dock and sheets are frosted glass (`backdrop-filter: blur(22px) saturate(180%)`, translucent fill, bright top edge) floating over slowly drifting colour blobs.
> - **Palette:** violet `#7c5cff` (accent), pink `#ff4fa3`, coral `#ff5e57`, sun `#ffb020`, mint `#19c98f`, sky `#2f9bff`, lime `#8bd534`. Each area keeps its own hue: Today violet, Food mint, Move sky, Health coral; water sky, protein pink, carbs sun, fat violet, fibre lime, energy orange.
> - **Icons:** Phosphor duotone (two-tone). `npm run gen:icons -w web` generates them into `web/src/components/icon-shapes.ts`, so only the one weight we draw is bundled. To add an icon, add it to the map in `web/scripts/gen-icons.mjs`, regenerate, and export it from `components/icons.tsx`.
> - **Logo:** a black glass tile with a violet→pink→sun ring and a white spark. The Ojas orb is a glossy gradient ball with the same spark. `npm run icons -w web` regenerates the app icons from `public/favicon.svg` and `public/logo-fullbleed.svg`.
> - **Fun:** springy presses, staggered card entrances, glowing priority dots, colour confetti.
> - **Premium layer (2026-12-03, "advanced, premium" request):**
>   - Jewel-tone palette: iris `#6d5dfc`, rose `#f2577f`, coral `#ff6a55`, amber `#f5a524`, emerald `#12b886`, azure `#3d8bfd`.
>   - Glass cards get a 1px light-catching gradient rim, and a faint film grain sits over the colour field.
>   - Blur is applied once only: nothing blurred sits inside another blurred surface, which also keeps scrolling smooth.
>   - Each key screen has one dark "signature" card (deep ink with a moving aurora). Today's Ojas briefing is the first; add `.brief-hero` to a card to use it.
>   - Icon chips are solid gradient "jewels" with white glyphs.
>   - Rings and meters use gradient fills with a soft glow.
>   - Primary buttons have a lit top edge, and the mobile tab dock shows the active place as a tinted pill.
> - **Fallbacks:** solid surfaces when `backdrop-filter` is unsupported or `prefers-reduced-transparency` is set; nothing drifts under `prefers-reduced-motion`.
> - **Type:** the system font (SF Pro on Apple devices; Apple's licence doesn't allow bundling it), with Inter as the bundled fallback.
>
> Tokens live in `web/src/styles.css` (the "Glass and colour layer" is at the end). Later sections describe earlier looks and are kept for history.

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
