import type { ReviewPhase } from '@reviba/core';

const FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];

const PHASE_LABELS: Record<ReviewPhase, string> = {
  diff: 'Reading diff',
  static: 'Running static analyzers',
  context: 'Extracting code context',
  llm: 'Consulting LLM',
  verify: 'Verifying findings',
  done: 'Done',
};

export interface PhaseSpinner {
  phase(phase: ReviewPhase): void;
  stop(): void;
}

/**
 * Minimal stderr spinner for long review phases. Writes ONLY to stderr so
 * piped stdout reports stay clean; fully inert when disabled (non-TTY,
 * --quiet) or after stop().
 */
export function createPhaseSpinner(enabled: boolean): PhaseSpinner {
  if (!enabled) {
    return { phase: () => undefined, stop: () => undefined };
  }

  let timer: NodeJS.Timeout | undefined;
  let frame = 0;
  let current = '';

  const render = (): void => {
    if (!current) {
      return;
    }
    try {
      process.stderr.write(`\r${FRAMES[frame % FRAMES.length]} ${current}...`);
    } catch {
      // Display must never break a review.
    }
    frame++;
  };

  const clearLine = (): void => {
    try {
      process.stderr.write('\r\x1b[K');
    } catch {
      // Display must never break a review.
    }
  };

  return {
    phase(phaseName: ReviewPhase): void {
      if (phaseName === 'done') {
        this.stop();
        return;
      }
      current = PHASE_LABELS[phaseName] ?? phaseName;
      frame = 0;
      if (timer === undefined) {
        timer = setInterval(render, 80);
      }
      render();
    },
    stop(): void {
      if (timer !== undefined) {
        clearInterval(timer);
        timer = undefined;
      }
      current = '';
      clearLine();
    },
  };
}
