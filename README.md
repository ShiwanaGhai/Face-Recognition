# Face Memory Assistant v2

Scans your face once, remembers you (name + info by text or speech), greets you next time and chats using what it knows.

**v2 upgrades**
1. Cross-device memory: Supabase (Postgres + login) stores faces and notes in your private account.
2. Smarter chat: an LLM answers using the person's saved facts, called from a serverless function so the key stays secret.
3. Better accuracy: guided multi-angle scan (5 poses), quality filter, stricter threshold (0.45), 3-frame stable match, "Improve my face data" button.
4. Hindi: language switch for speech input, spoken replies, greetings and AI chat.

## How it fits together
```
Browser (index.html + app.js)  --login/data-->  Supabase (Auth + people table, protected by RLS)
Browser  --/api/chat (with login token)-->  Vercel function api/chat.js  -->  LLM provider
```
Face detection and matching still run **in the browser**; no photos are uploaded, only the 128-number descriptors.

> Important: the "account" is the owner of the app. After signing in, the app recognises the people **that account registered**. Each account's data is isolated by Row Level Security.

## Files
| File | Purpose |
|---|---|
| `index.html`, `style.css` | Page and looks |
| `config.js` | Public settings (Supabase URL + anon key, threshold) |
| `app.js` | Camera, recognition, storage, chat, speech |
| `api/chat.js` | Server function that calls the LLM (secret keys live here) |
| `supabase/schema.sql` | Database table + security rules |
| `.env.example` | List of secret variables to set on Vercel |

## Setup (step by step)

### 1. Supabase (database + login)
1. Create a free project at supabase.com.
2. Open **SQL Editor -> New query**, paste `supabase/schema.sql`, click **Run**.
3. Open **Project Settings -> API**. Copy the **Project URL** and the **anon public** key.
4. Paste them into `config.js`. (The anon key is meant to be public; the security rules protect the data. Never use the `service_role` key anywhere in this project.)
5. Optional for testing: **Authentication -> Providers -> Email**, turn off "Confirm email" so sign-up works instantly. For real users keep it on.
6. After deploying, add your site URL in **Authentication -> URL Configuration**.

### 2. LLM key
Pick any provider with an OpenAI-compatible chat API. Examples:
- OpenAI: base URL `https://api.openai.com/v1`.
- Google Gemini (key from Google AI Studio): base URL `https://generativelanguage.googleapis.com/v1beta/openai/`, documented in Google's [OpenAI compatibility guide](https://ai.google.dev/gemini-api/docs/openai).

Copy a current model name from the provider's docs for `LLM_MODEL`; free-tier limits and model names change over time. Keep the key private.

### 3. Deploy on Vercel
1. Put this folder in a GitHub repository (the `.gitignore` keeps secrets out).
2. At vercel.com choose **Add New -> Project**, import the repo, leave build settings empty and deploy.
3. Open **Settings -> Environment Variables** and add everything from `.env.example`. Anything in the `api/` folder becomes a serverless function (`api/chat.js` -> `/api/chat`), and environment variables are only visible to those functions, not to front-end files.
4. **Redeploy** so the variables take effect.

### 4. Test locally (optional)
Install Node.js, then in the folder run `npx vercel dev` and open the address it prints. Plain Live Server also works, but `/api/chat` won't exist, so chat falls back to the simple built-in replies.

## Using it
1. Sign in (or continue without account for device-only mode, where AI chat is off).
2. Allow camera and microphone and start.
3. A new face triggers registration: enter name and info, then follow the spoken head-turn instructions (about 15 seconds).
4. Next time, after about 2 seconds of recognition it greets you and chat begins.
5. If it misses you, press **Improve my face data** to add more angles/lighting.

## Tuning accuracy
| Setting (`config.js`) | Effect |
|---|---|
| `MATCH_THRESHOLD: 0.40` | Very strict: fewer wrong matches, more "new face" mistakes |
| `0.45` (default) | Balanced |
| `0.55-0.6` | Lenient: may confuse look-alikes |

Register in the lighting you expect users to be in. Multiple samples per person (up to 40) matter more than any single setting.

## Hindi
Use the language dropdown. Speech recognition uses `hi-IN` and spoken replies use `hi-IN` voices; whether a Hindi voice exists depends on the user's device. In AI mode the model replies in Hindi (or Hinglish if the user writes that way). The offline fallback replies are English only.

## Privacy and safety
- Face descriptors and notes are personal data. They live in your Supabase project; messages and notes go to your chosen LLM provider. Get consent from every person you register and say so in your privacy policy (India's DPDP Act 2023 applies to personal data).
- `api/chat.js` verifies the login token, limits message/fact sizes, and treats saved facts as data, but add rate limiting (e.g. Vercel firewall or a per-user counter) before public launch to control costs.
- Do not use face matching for security decisions.

## Troubleshooting
- *Sign up works but can't sign in:* confirm the email, or disable confirmation in Supabase.
- *"new row violates row-level security":* you didn't run the full `schema.sql`.
- *Chat says AI server error 404:* you're not running on Vercel/`vercel dev`; or env vars missing -> redeploy.
- *Error 502:* wrong `LLM_MODEL`, `LLM_BASE_URL` or key.
- *Camera blocked:* use https or localhost.
