# Limitations, permissions and costs

## Third-party limitations

| Area | Limitation | What the app does |
|---|---|---|
| Fitbit Web API | Legacy API turned off in autumn 2026; the Google Health API needs a restricted-scope security review | Reads Fitbit and Pixel Watch data through Health Connect instead |
| Samsung stress | Not shared to Health Connect | Marked "Not available" with the reason |
| Health Connect background reads | Depends on the Health Connect version on the phone; Android may delay hourly work | Syncs whenever the companion is opened; shows last sync time everywhere |
| Health Connect history | Older data needs the history permission; first read covers 30 days | Requests history access where offered |
| iPhone | No Health Connect; Galaxy and Pixel watches don't pair with iPhone | Everything except automatic watch sync works in the web app |
| Web Push on iPhone | Needs iOS 16.4+ and the app added to the Home Screen | In-app inbox always works |
| Voice input | Web Speech API; best in Chrome on Android | Typed input as fallback |
| Supabase free plan | Projects can pause after inactivity; 150 s Edge Function limit; built-in email sender rate-limited | Pro plan recommended; `AI_EFFORT_PLAN=low` if plans time out; custom SMTP |
| AI estimates | Food photos of mixed dishes and thalis are hard to estimate | Mandatory review step, confidence shown, clarifying question |
| Food table | ~150 reference foods (IFCT 2017 / USDA), plus custom foods | Plans use only known foods; unknown items in logs are labelled AI estimates |

## Features that need native mobile code

| Feature | Where |
|---|---|
| Reading Health Connect (all watch data) | Android companion |
| Background watch sync | Android companion (WorkManager) |
| Everything else | Web app (PWA) |

## Permissions

| Platform | Permission | Why |
|---|---|---|
| Web | Notifications | Reminders and agent updates (optional) |
| Web | Camera / photos | Food photos and report uploads (on use) |
| Web | Microphone | Voice logging (on use) |
| Android | `health.READ_*` for 16 data types | Read-only watch data, chosen by the user |
| Android | `READ_HEALTH_DATA_IN_BACKGROUND` | Hourly sync without opening the app |
| Android | `READ_HEALTH_DATA_HISTORY` | Data older than 30 days |
| Android | Internet | Upload to your backend |

## Monthly running costs (estimate)

| Service | Cost |
|---|---|
| GitHub (public repo, Pages, Actions) | Free |
| Supabase | Free to start; Pro ~$25/month recommended for daily use |
| Claude API | ~$18-25/month for two active users with the default model (see [AI setup](ai-setup.md)); capped per person by the in-app budget |
| Custom domain | Optional, ~₹800-1,500/year |
| SMTP (e.g. Resend or Brevo free tiers) | Usually free at this volume |

Prices change. Check each provider's current pricing.
