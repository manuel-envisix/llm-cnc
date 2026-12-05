import { callEnvisix } from './client.js';

/**
 * A chat message that asks to stop the machine ("stop", "stop machine", "halt", "Stopp",
 * "anhalten", "Maschine stoppen", …). Short messages only: a sentence that merely mentions
 * stopping ("how do I stop a job?") is a question for the model, not a command.
 */
const STOP_WORDS =
  /^(?:please\s+|bitte\s+)?(?:(?:stop|stopp|halt|hold|pause|anhalten|abbrechen|stoppen)(?:\s+(?:the\s+|die\s+)?(?:machine|maschine|job|cnc|now|sofort|jetzt|it|everything|alles))*|(?:(?:the\s+|die\s+)?(?:machine|maschine)\s+(?:stop|stopp|stoppen|anhalten)))\s*[.!]*$/i;

export function isStopRequest(message: string): boolean {
  const text = message.trim();
  return text.length > 0 && text.length <= 60 && STOP_WORDS.test(text);
}

/**
 * Sends a feed hold before the model runs, so "stop" in the chat does not wait for the model or
 * for a slow tool loop (a run once ended at its step limit without stopping anything). Feed hold
 * keeps the position and can be resumed; the model then reports and offers software_stop.
 */
export async function holdOnStopRequest(message: string): Promise<'held' | 'not-held' | null> {
  if (!isStopRequest(message)) return null;
  try {
    await callEnvisix('feed_hold', {});
    return 'held';
  } catch {
    // Not connected, or nothing to hold: the model still handles the message.
    return 'not-held';
  }
}
