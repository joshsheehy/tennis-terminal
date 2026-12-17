// Every question and what happened, one JSON line each, so misses can be found and fixed.
// Kept on this machine in .ask-logs/ (git-ignored). Best effort: logging never breaks an answer.

import { appendFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';

export type AskLogEntry = {
  at: string;
  question: string;
  tools: string[];
  rounds: number;
  usage: { input: number; output: number; cacheRead: number; cacheWrite: number };
  ms: number;
  answerChars: number;
  error?: string;
  mock?: boolean;
  audience?: 'owner' | 'public';
};

export function logAsk(entry: AskLogEntry): void {
  try {
    const dir = process.env.ASK_LOG_DIR ?? path.join(process.cwd(), '.ask-logs');
    mkdirSync(dir, { recursive: true });
    appendFileSync(path.join(dir, 'questions.jsonl'), `${JSON.stringify(entry)}\n`);
  } catch {
    /* ignore */
  }
}
