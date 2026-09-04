import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { logger, setLogLevel, resetLogLevel, getLogLevel } from '../packages/core/src/log.js';

describe('logger levels', () => {
  const savedEnv = process.env.REVIBA_LOG_LEVEL;

  beforeEach(() => {
    resetLogLevel();
    delete process.env.REVIBA_LOG_LEVEL;
  });

  afterEach(() => {
    resetLogLevel();
    if (savedEnv === undefined) delete process.env.REVIBA_LOG_LEVEL;
    else process.env.REVIBA_LOG_LEVEL = savedEnv;
  });

  it('defaults to warn and routes through stderr', () => {
    expect(getLogLevel()).toBe('warn');
    // console.* need spies too since logger calls console.debug/log/warn/error
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const debugSpy = vi.spyOn(console, 'debug').mockImplementation(() => undefined);
    try {
      logger.warn('visible');
      logger.debug('hidden');
      expect(warnSpy).toHaveBeenCalledTimes(1);
      expect(debugSpy).not.toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
      debugSpy.mockRestore();
    }
  });

  it('honors explicit level and env override', () => {
    setLogLevel('silent');
    expect(getLogLevel()).toBe('silent');
    resetLogLevel();
    process.env.REVIBA_LOG_LEVEL = 'debug';
    expect(getLogLevel()).toBe('debug');
    process.env.REVIBA_LOG_LEVEL = 'nonsense';
    expect(getLogLevel()).toBe('warn');
  });

  it('never throws from emit failures', () => {
    setLogLevel('debug');
    const errSpy = vi.spyOn(console, 'debug').mockImplementation(() => {
      throw new Error('stderr broken');
    });
    try {
      expect(() => logger.debug('x')).not.toThrow();
    } finally {
      errSpy.mockRestore();
    }
  });
});
