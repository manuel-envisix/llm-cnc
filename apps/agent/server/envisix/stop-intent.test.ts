import { describe, expect, it } from 'vitest';

import { isStopRequest } from './stop-intent.js';

describe('stop requests in the chat', () => {
  it('recognises short stop commands in English and German', () => {
    for (const text of [
      'stop',
      'Stop!',
      'stop machine',
      'stop the machine',
      'please stop',
      'halt',
      'pause',
      'Stopp',
      'anhalten',
      'Maschine stoppen',
      'die Maschine anhalten',
      'stop now',
      'bitte stopp sofort',
    ]) {
      expect(isStopRequest(text), text).toBe(true);
    }
  });

  it('leaves questions and longer sentences to the model', () => {
    for (const text of [
      'how do I stop a job?',
      'what does software stop do',
      'stop motion study for the engraving',
      'Wie stoppe ich die Maschine?',
      '',
    ]) {
      expect(isStopRequest(text), text).toBe(false);
    }
  });
});
