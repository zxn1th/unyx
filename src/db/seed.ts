import { db } from "@/db";
import { and, eq, sql } from "drizzle-orm";
import { documents, notifications, settings, tasks } from "@/db/schema";

const INITIALIZED_KEY = "SYSTEM_INITIALIZED";
const MANUAL_TITLE = "Unyx Research & Study Manual";
const LEGACY_MANUAL_TITLE = "Zorvex Research & Study Manual";

const MANUAL_CONTENT = `# Unyx Research & Study Manual

This workspace starts empty by design. Unyx creates projects, tasks, study plans, research notes, flashcards, alarms, and calendar blocks only when you request them.

## Research workflow

1. **Define the question.** State the decision, claim, or concept you need to understand. Add constraints such as date range, discipline, population, or implementation environment.
2. **Choose a research focus.**
   - **Academic** prioritizes peer-reviewed literature, Google Scholar, arXiv, and biomedical sources.
   - **Technical** prioritizes primary documentation, specifications, repositories, and implementation evidence.
   - **General** balances authoritative reporting, primary sources, and high-quality explanatory material.
3. **Request a deep synthesis.** Ask Unyx to run deep research, compare sources, identify consensus and disagreement, assess methodological limitations, and cite every externally verifiable claim.
4. **Save the result.** Unyx can create a new document or append a synthesis, critique, or flashcard set to an existing note.

## Epistemic standards

- Separate **observed evidence**, **reasoned inference**, and **speculation**.
- Prefer primary sources and systematic reviews over summaries when available.
- Never treat a search snippet as proof; inspect the source context represented in the research results.
- Report uncertainty, conflicting findings, study limitations, and missing evidence.
- Never invent a citation, author, paper, statistic, quotation, or URL.

## Study workflow

1. Ask Unyx to create a structured study plan for a topic, objective, and timeline.
2. A study plan creates one **Study** project, sequential module tasks, and a master syllabus document.
3. Use **Synthesize & Critique** to test a note's structure, assumptions, evidence, and knowledge gaps.
4. Use **Generate Flashcards** to append active-recall questions and answers to a note.
5. Use **Voice Quiz Me** for a Socratic quiz. Unyx asks one question at a time, waits for your answer, gives corrective feedback, and adapts the next question.
6. Start a 25-minute deep-work sprint when you are ready to execute rather than merely admire the syllabus.

## Useful commands

- “Run a deep academic research synthesis on causal inference in observational studies.”
- “Create a six-module study plan for distributed systems over eight weeks.”
- “Read my latest study note, identify weak assumptions, and append a gap analysis.”
- “Generate active-recall flashcards from this document and append them to the note.”
- “Quiz me aloud on my latest study notes.”

## Voice controls

- Say **“Hey Unyx”** or **“Unyx”** when wake-word mode is enabled.
- Hold **Space** or **Alt+Z** for push-to-talk.
- Speaking while Unyx is talking triggers barge-in and stops playback.
- Voice answers omit markdown, raw URLs, code blocks, and mathematical markup so explanations remain natural when spoken.
`;

let initializedInProcess = false;

/**
 * Performs one-time system initialization without using user-data counts.
 * The durable marker means an intentionally empty workspace stays empty forever.
 */
export async function ensureSeeded(): Promise<void> {
  if (initializedInProcess) return;

  await db.transaction(async (tx) => {
    // Prevent duplicate manuals when several route handlers initialize concurrently.
    // Keep the established lock name so old and new app processes still coordinate.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('zorvex_system_initialization'))`);

    await tx
      .update(documents)
      .set({
        title: MANUAL_TITLE,
        content: sql`replace(${documents.content}, 'Zorvex', 'Unyx')`,
        tags: sql`coalesce((select jsonb_agg(case when value = '"zorvex"'::jsonb then '"unyx"'::jsonb else value end) from jsonb_array_elements(${documents.tags}) as value), '[]'::jsonb)`,
        updatedAt: new Date(),
      })
      .where(eq(documents.title, LEGACY_MANUAL_TITLE));

    await tx.update(tasks).set({ assignedTo: "user" }).where(eq(tasks.assignedTo, "zenith"));
    await tx.update(tasks).set({ assignedTo: "unyx" }).where(eq(tasks.assignedTo, "zorvex"));
    await tx.update(notifications).set({ kind: "unyx" }).where(eq(notifications.kind, "zorvex"));

    const [newVoice] = await tx.select().from(settings).where(eq(settings.key, "UNYX_VOICE")).limit(1);
    if (!newVoice) {
      const [legacyVoice] = await tx.select().from(settings).where(eq(settings.key, "ZORVEX_VOICE")).limit(1);
      await tx.insert(settings).values({ key: "UNYX_VOICE", value: legacyVoice?.value || "en-GB-RyanNeural", updatedAt: new Date() }).onConflictDoNothing({ target: settings.key });
    }

    const [marker] = await tx.select().from(settings).where(eq(settings.key, INITIALIZED_KEY)).limit(1);
    if (marker?.value === "true") return;

    const [manual] = await tx.select({ id: documents.id }).from(documents).where(eq(documents.title, MANUAL_TITLE)).limit(1);
    if (!manual) {
      await tx.insert(documents).values({
        title: MANUAL_TITLE,
        content: MANUAL_CONTENT,
        tags: ["unyx", "research", "study", "manual"],
      });
    }

    // Write the marker last: a failed transaction can be retried safely.
    await tx
      .insert(settings)
      .values({ key: INITIALIZED_KEY, value: "true", updatedAt: new Date() })
      .onConflictDoUpdate({ target: settings.key, set: { value: "true", updatedAt: new Date() } });
  });

  initializedInProcess = true;
}

/** Best-effort: give the seeded manual document a semantic-index entry for its owner. */
export async function indexManualDocument(userId: number): Promise<void> {
  try {
    const [manual] = await db
      .select({ id: documents.id, title: documents.title, content: documents.content })
      .from(documents)
      .where(and(eq(documents.userId, userId), eq(documents.title, MANUAL_TITLE)))
      .limit(1);
    if (!manual || !manual.content.trim()) return;
    const { ingestDocumentChunks } = await import("@/lib/rag");
    await ingestDocumentChunks(userId, manual.id, manual.title, manual.content);
  } catch {
    /* lexical-only search remains available */
  }
}
