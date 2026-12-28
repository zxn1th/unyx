# Unyx — Voice Assistant Guide

**Status:** user and operator guide for the current local implementation. Voice features depend on external browser/service availability and are **not** guaranteed offline or production-grade.
**Basis:** `src/lib/voice.ts`, `src/lib/tts-pool.ts`, `src/app/api/tts/route.ts`, `src/app/api/stt/route.ts`, `src/app/api/voice/biometric/route.ts`, `src/components/SystemBridge.tsx`, `src/lib/store.ts`, `README.md`. Source inspected on 2026-11-27; baseline checks are recorded in `PRODUCTION_READINESS_AUDIT.md`.

---

## 1. What you can do

- **Hands-free conversation:** open chat and select **Start voice conversation**. The wake word is armed automatically and you can keep speaking without repeating it. Say **“stop”** to interrupt, or **“end conversation”**, **“stop listening”** or **“goodbye”** to exit.
- **Wake word:** say “Hey Unyx” (the recognizer also tolerates a bare “Unyx” and several legacy aliases). When the wake word is heard without a command, Unyx says “Yes?” and waits briefly for the command.
- **Push-to-talk (PTT):** hold **Space** or **Alt+Z** anywhere in the app (except while typing in a text field). Release to submit.
- **Barge-in:** while Unyx is speaking, recognized speech can interrupt playback so you can change direction. Turn-end pause and barge-in are configurable in Settings → Voice.
- **Spoken replies:** streaming neural text-to-speech starts after the first few tokens; transcript text is revealed as audio plays. Markdown, raw URLs, code blocks and math are converted or omitted for natural speech.

No wake word is needed in conversation mode; in normal mode a recognized command must follow the wake word (or arrive during the short “Yes?” window).

---

## 2. Speech engines

### Text-to-speech (output)

- Primary: `msedge-tts` neural voices via `POST /api/tts`. The route allowlists four voice ids; the client exposes two in its preference type. Defaults exist in source (`en-GB-RyanNeural`, rate `+6%`, pitch `-2Hz`) and are not credentials.
- `GET /api/tts?voice=<allowed-voice>` pre-warms a pooled client. `src/components/SystemBridge.tsx` calls this on load and periodically while the tab is visible.
- The server pool keeps at most a few warm clients per voice, recycles old sockets, applies a handshake timeout and a stream timeout, retries once on a dead socket, and rejects empty audio.
- The client synthesizes short clauses while later tokens are still arriving, decoding MP3 into an `AudioContext` where possible and falling back to an `<audio>` element for undecodable chunks.
- **Fallback:** if Edge TTS is unavailable or fails repeatedly, the browser Web Speech synthesis voice is used and a `Voice engine` toast appears. Browser voice quality and availability vary by OS/browser.
- **Authentication and limits (hardened after baseline):** both TTS routes now require a session cookie and apply in-process rate limits (`tts:warm` 10/min, `tts:speak` 40/min). `POST /api/tts` validates `text` (≤2500 chars), `voice` (allowlist), `rate` (clamped 0.5–2) and `pitch` (pattern-checked); upstream failures return a generic message plus request ID. Keep the app loopback-only regardless: a signed-in local user can still consume TTS/network resources.

### Speech-to-text (input)

- PTT with a Groq key present records microphone audio (`MediaRecorder`, Opus WebM or MP4 depending on browser support) and posts it to `POST /api/stt`. That route requires a session and the named `GROQ_API_KEY`; it uses Groq Whisper (`whisper-large-v3-turbo`) with a fixed English language prompt and a request timeout. Errors return `503` (not configured) or `502` (upstream/timeout) with a `fallback: "browser"` hint.
- Otherwise (and for the wake-word loop), the browser's `SpeechRecognition` / `webkitSpeechRecognition` API is used. It must be supported by the browser — Chrome or Edge are recommended. Browser recognition may send audio to the browser vendor's speech service; this is a privacy consideration on a "local" app.
- The client sets recognition language from voice preferences (default in source is an English-Indian locale), while the browser recognizer object starts with an English-UK locale before preferences are applied. Groq STT is called with English. A recognizer error for permission, missing mic, or network stops the wake loop and emits a user-visible error.

### Preferences and storage

- Preferences live in browser `localStorage` under `unyx.voice` (legacy `zorvex.voice` is read as a fallback) and are mirrored best-effort to the signed-in user's settings row under **`UNYX_VOICE_PREFS`** via `/api/settings`.
- On bootstrap, the server copy wins over the local cache; if no server copy exists, the local cache is uploaded. Voice preferences are per user once signed in.
- The legacy system setting `UNYX_VOICE` (or `ZORVEX_VOICE`) still supplies the voice name shown in bootstrap. Other configuration names used here: `GROQ_API_KEY` (for server STT) and `VOICE_BIOMETRIC_PROFILE` (see §5). No values are stored in this document.

---

## 3. Operator checks and failure modes

| Symptom | Likely cause | What to check / do |
| --- | --- | --- |
| "Speech recognition is not supported in this browser" | No `SpeechRecognition` implementation | Use Chrome/Edge; wake word and browser-based PTT cannot work in browsers without the API |
| Microphone permission error / no mic | OS/browser permission denied or no device | Grant mic access, reconnect device, restart voice conversation |
| "Speech recognition lost its connection" | Browser recognition network failure | Restore network, then restart the wake loop. Neural TTS and Groq STT also need network |
| Silent replies / "Edge neural voice unreachable" toast | Edge speech endpoint or pool failure, slow handshake, or empty audio | Check network/proxy, `/api/tts` warm result, then expect browser fallback; repeated failures switch engines client-side |
| STT returns `GROQ_API_KEY not configured` | Named key absent from per-user vault/system settings/environment | Add the key in Settings → API Key Vault, or continue with the browser recognizer |
| STT returns upstream/timeout error | Groq unavailable, timeout, or rejected audio type | Check upstream status; browser fallback remains available |
| Audio starts only after a click | Browsers block `AudioContext` until a user gesture | The UI calls an audio unlock function; interact with the page once |
| Wake word fires on playback / self-interrupts | Speaker echo | Use headphones, keep barge-in enabled deliberately, or reduce sensitivity via configuration in Settings → Voice |
| Conversation does not end | Voice UI state or recognizer restart issue | Say “stop listening” / “end conversation” explicitly or use the **End conversation** button |
| No spoken reply at all | Empty text after speech sanitization, engine fallback unavailable, or tab throttling | Check text output first, then browser voice list and tab visibility; background tabs may throttle timers |

Client-side safeguards include an echo heuristic (recently spoken text vs. recognized transcript), a short post-playback guard before barge-in counts microphone energy, token-based cancellation of in-flight synthesis, and abortable TTS fetches. These are heuristics, not guarantees.

**Local model caveat:** selecting a local model provider avoids model API charges, but it does **not** make TTS or STT local. Edge neural TTS and Groq Whisper/browser recognition still involve external services unless you replace those components.

---

## 4. Endpoints and request shapes (source-derived)

| Endpoint | Auth at inspection | Behavior |
| --- | --- | --- |
| `GET /api/tts?voice=<allowed>` | Session cookie required (`tts:warm` 10/min) | Warms a pooled voice client; `200 {ok, voice}` or `503` when warm-up fails |
| `POST /api/tts` | Session cookie required (`tts:speak` 40/min) | Validated JSON `{text, voice?, rate?, pitch?}`; strips a few markdown characters, caps text length, returns `audio/mpeg` with `Cache-Control: no-store` and `X-Unyx-Voice`, or a generic error with request ID |
| `POST /api/stt` | Session cookie required | Multipart form field `audio`; requires `GROQ_API_KEY`; returns `{text, engine}` or `503`/`502` with `fallback: "browser"` |
| `POST /api/voice/biometric` | Session cookie required | `{mode: "enroll" | "verify" | "reset", transcript, features, phrase}` per §5 |
| `GET /api/voice/biometric` | Session cookie required | Enrollment metadata only (`enrolled`, timestamps, phrase length); no phrase hash or features |

All `/api/*` endpoints are subject to the loopback host and cross-site request checks in `src/proxy.ts`.

---

## 5. Voice biometric endpoint — explicit limitations

`POST /api/voice/biometric` stores a profile under per-user key **`VOICE_BIOMETRIC_PROFILE`** in `user_settings`.

- Enrollment requires a session, a transcript of at least three words and a client-supplied spectral feature vector (up to 32 finite values clamped to `0..1`). The phrase is normalized and hashed; the hash and features are stored as JSON.
- Verification requires the **exact normalized phrase** plus cosine similarity of at least `0.55` against the stored feature vector; the numeric `score` is a derived heuristic. `reset` deletes the profile row.
- The code explicitly documents this as a **passphrase check reinforced by a spectral fingerprint**, **not a cryptographically secure biometric**. It does not resist replay of a recording, cannot distinguish a determined impersonator reliably, and must not be used as authentication for sensitive operations.
- At inspection the endpoint existed, and bootstrap exposed a `biometricEnrolled` flag to the client store, but **no enrollment/verification UI or spatial-module gating call was found in the inspected components**. Do not assume the feature is active or enforced. Treat it as an unfinished building block.

---

## 6. Test and verification status

- Baseline: `npm run typecheck`, `npm run lint`, `npm run build` passed; `npm run test:voice` failed because the VM sandbox lacked `fetch`.
- After hardening: the VM sandbox globals were repaired, stale mocks updated, and `npm test` (including `test:voice`) passes. The tests exercise routing, barge-in/PTT, cancellation, search and voice dispatch in a sandbox.
- `POST /api/tts` now requires a session; the realtime-voice test stubs the `/api/settings` and `/api/tts` boundaries explicitly. A real browser/session still has to be available for TTS to succeed.
- No live microphone, browser speech engine, Edge TTS endpoint, Groq STT endpoint or database-backed session flow was exercised. Voice behavior described here is derived from source and sandboxed tests, not from an end-to-end run.
- Keep the app loopback-only when testing tools, since voice replies can trigger workspace/OS tools through the chat loop.
