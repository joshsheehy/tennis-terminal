import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { checkAccess, limitReason, recordQuestion, recordTokens } from '@/lib/ask/access';
import { claudeStreamTurn, friendlyClaudeError } from '@/lib/ask/claude';
import { runAsk, type AskEvent, type AskUsage } from '@/lib/ask/engine';
import { logAsk } from '@/lib/ask/log';
import { mockStreamTurn } from '@/lib/ask/mock';
import { buildSystemPrompt } from '@/lib/ask/prompt';
import { rejectUnsafeWrite } from '@/lib/auth-request';

// Private test endpoint for the AI assistant. OFF unless ASK_ACCESS_CODE is set (answers 404), and it checks that
// code on every request. In production src/middleware.ts keeps every /api route behind the admin secret, so this
// stays shut there until it is deliberately added to PUBLIC_API_PATHS.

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
  const access = checkAccess(request.headers);
  if (!access.ok) return NextResponse.json({ ok: false, error: access.error }, { status: access.status });

  const unsafe = rejectUnsafeWrite(request);
  if (unsafe) return unsafe;

  const limited = limitReason(access.who);
  if (limited) return NextResponse.json({ ok: false, error: limited }, { status: 429 });

  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success || parsed.data.messages[parsed.data.messages.length - 1].role !== 'user') {
    return NextResponse.json({ ok: false, error: 'Send the conversation, ending with a question.' }, { status: 400 });
  }
  const history = parsed.data.messages;
  recordQuestion(access.who);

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
      const send = (e: AskEvent) => controller.enqueue(encoder.encode(`${JSON.stringify(e)}\n`));
      try {
        await runAsk({
          system: buildSystemPrompt(new Date().toISOString().slice(0, 10)),
          history,
          streamTurn: mock ? mockStreamTurn() : claudeStreamTurn(),
          onEvent: (e) => {
            if (e.type === 'text') answer += e.text;
            if (e.type === 'done') ({ usage, rounds, tools } = e);
            if (e.type === 'error') failure = e.message;
            send(e);
          },
        });
      } catch (error) {
        failure = error instanceof Error ? error.message : String(error);
        console.error('[ask] failed:', failure);
        send({ type: 'error', message: friendlyClaudeError(error) });
      } finally {
        recordTokens(access.who, usage.input + usage.output + usage.cacheWrite);
        logAsk({
          at: new Date().toISOString(),
          question: history[history.length - 1].content,
          tools,
          rounds,
          usage,
          ms: Date.now() - started,
          answerChars: answer.length,
          ...(failure ? { error: failure } : {}),
          ...(mock ? { mock: true } : {}),
        });
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store', 'x-accel-buffering': 'no' },
  });
}
