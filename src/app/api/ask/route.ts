import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { accountsActive, checkAccess, limitReason, recordQuestion, startRun, recordTokens } from '@/lib/ask/access';
import { claudeStreamTurn, friendlyClaudeError } from '@/lib/ask/claude';
import { runAsk, type AskEvent, type AskUsage } from '@/lib/ask/engine';
import { logAsk } from '@/lib/ask/log';
import { mockStreamTurn } from '@/lib/ask/mock';
import { buildSystemPrompt } from '@/lib/ask/prompt';
import { hydrateUsage, persistUsage } from '@/lib/ask/usage-db';
import { currentUser, rejectUnsafeWrite } from '@/lib/auth-request';

// Endpoint for the AI assistant. OFF (404) unless it is configured, and it checks on every request that the caller
// is a signed-in account that is allowed (the owner, or anyone when ASK_OPEN_TO_ALL=1) or holds the access code. It is in PUBLIC_API_PATHS because it does its own check.

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 120;

const Body = z.object({
  messages: z
    .array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().min(1).max(4000) }))
    .min(1)
    .max(12),
});

export async function POST(request: NextRequest) {
  const user = accountsActive() ? await currentUser(request) : null;
  const access = checkAccess(request.headers, user?.email);
  if (!access.ok) return NextResponse.json({ ok: false, error: access.error }, { status: access.status });

  const unsafe = rejectUnsafeWrite(request);
  if (unsafe) return unsafe;

  try {
    await hydrateUsage();
  } catch (error) {
    // If the spending record cannot be read, stop rather than spend without a cap.
    console.error('[ask] usage check failed:', error);
    return NextResponse.json({ ok: false, error: 'Could not check the usage limit. Try again shortly.' }, { status: 503 });
  }
  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success || parsed.data.messages[parsed.data.messages.length - 1].role !== 'user') {
    return NextResponse.json({ ok: false, error: 'Send the conversation, ending with a question.' }, { status: 400 });
  }
  // Nothing may be awaited between this check and startRun, or parallel requests all pass it.
  const limited = limitReason(access.who, Date.now(), access.audience);
  if (limited) return NextResponse.json({ ok: false, error: limited }, { status: 429 });

  const history = parsed.data.messages;
  recordQuestion(access.who);
  const endRun = startRun(access.who);

  const mock = process.env.ASK_MOCK === '1';
  const started = Date.now();
  const encoder = new TextEncoder();
  let answer = '';
  let usage: AskUsage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  let rounds = 0;
  let tools: string[] = [];
  let failure: string | undefined;

  const stream = new ReadableStream({
    async start(controller) {
      // The reader may have gone. The run carries on so that what it costs is still counted.
      const send = (e: AskEvent) => {
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(e)}\n`));
        } catch {
          /* disconnected */
        }
      };
      let spent = 0;
      try {
        await runAsk({
          system: buildSystemPrompt(new Date().toISOString().slice(0, 10), access.audience),
          audience: access.audience,
          history,
          streamTurn: mock ? mockStreamTurn() : claudeStreamTurn(),
          onUsage: (u) => {
            spent += u.input + u.output + u.cacheWrite;
            usage = { input: usage.input + u.input, output: usage.output + u.output, cacheRead: usage.cacheRead + u.cacheRead, cacheWrite: usage.cacheWrite + u.cacheWrite };
          },
          onEvent: (e) => {
            if (e.type === 'text') answer += e.text;
            if (e.type === 'done') ({ rounds, tools } = e);
            if (e.type === 'error') failure = e.message;
            send(e);
          },
        });
      } catch (error) {
        failure = error instanceof Error ? error.message : String(error);
        console.error('[ask] failed:', failure);
        send({ type: 'error', message: friendlyClaudeError(error, access.audience) });
      } finally {
        recordTokens(access.who, spent);
        endRun();
        await persistUsage(spent).catch((e) => console.error('[ask] could not store usage:', e));
        logAsk({
          at: new Date().toISOString(),
          question: history[history.length - 1].content,
          tools,
          rounds,
          usage,
          ms: Date.now() - started,
          audience: access.audience,
          answerChars: answer.length,
          ...(failure ? { error: failure } : {}),
          ...(mock ? { mock: true } : {}),
        });
        try {
          controller.close();
        } catch {
          /* already closed by the disconnect */
        }
      }
    },
  });

  return new Response(stream, {
    headers: { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store', 'x-accel-buffering': 'no' },
  });
}
