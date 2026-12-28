# Unyx — Personal Productivity Workspace

Unyx brings the existing planner, tasks, calendar, alarms and timers, documents, file hub, voice assistant, research tools, and connected system controls into one personal workspace.

## First setup

Install Node.js and PostgreSQL, then set DATABASE_URL in .env. On a new database, install dependencies and apply the versioned migrations once:

    npm ci
    npm run db:migrate

For an existing `db:push`-managed database, see [DATABASE_OPERATIONS.md](docs/DATABASE_OPERATIONS.md) before upgrading.

After setup, launch Unyx with start_unyx.command on macOS or start_unyx.bat on Windows. The launcher builds the app, waits for the database-backed API to respond, and opens http://127.0.0.1:3000 when Unyx is ready. On macOS, the web app and available OpenJarvis scheduler run as per-user background services.

Add provider credentials in Settings → API Key Vault to enable cloud model or search services. The planner, calendar, notes, and other database-backed screens work without an AI provider key.

Unyx is a local app because its existing system-command and desktop-file integrations run with the current account's permissions. Keep it bound to loopback; do not expose it directly to the public internet.

## Architecture
- `src/lib/brain.ts` — BrainRouter: intent classification (voice / vision / code / research / chat), provider chains, 429/5xx/timeout failover across NVIDIA → OpenRouter Free → Groq → Cerebras → Gemini → Ollama, plus explicitly selected Hugging Face, OpenAI-compatible tool-calling loop.
- `src/lib/tools.ts` — Unyx tools plus the OpenJarvis bridge (tasks, projects, alarms, timers, events, goals, documents, memory, web search, deep research, telemetry).
- `src/lib/search.ts` — SerpApi primary → Tavily backup, multi-hop `deep_research`.
- `src/lib/context.ts` — millisecond clock + chronobiology context, workspace snapshot, PostgreSQL full-text episodic memory.
- `src/app/api/monitor` — proactive daemon polled every 15 s: alarms (with spoken wake-up briefing), timers, overdue tasks, 10-minute event warnings, CPU/RAM spikes.
- `src/app/api/tts` — Edge neural TTS (`en-GB-RyanNeural`, rate +6%, pitch −2Hz) streamed per sentence; browser Web Speech fallback.
- `src/app/api/stt` — Groq Whisper `whisper-large-v3-turbo`; browser recogniser fallback.
- `src/lib/voice.ts` — wake word ("Hey Unyx"), push-to-talk (Space / Alt+Z), VAD barge-in. Existing wake-word and voice preferences are preserved during the identity migration.

## Hands-free voice conversation
Open chat → **Start voice conversation**. Speak without repeating the wake word; say “stop” to interrupt or “stop listening” to end. Choose recognition language and pause timing in Settings → Voice. For no model API charges, select **Ollama · Local**; this selection never falls back to cloud providers. See [voice setup, commands, research and limitations](docs/VOICE-ASSISTANT.md).

## OpenJarvis and free gateway setup

OpenJarvis tools and its persistent scheduler are integrated into the existing chat. See [setup and key-entry guide](docs/OPENJARVIS.md) for Desktop access, daily tasks, NVIDIA, OpenRouter Free, Hugging Face, Cerebras, Groq, Gemini and local Ollama.
