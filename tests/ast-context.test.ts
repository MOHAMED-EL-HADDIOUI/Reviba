import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { ASTContextExtractor } from '../packages/analyzers/src/ast-context.js';

describe('ASTContextExtractor', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'reviba-ast-test-'));
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('extracts enclosing function for TypeScript files', () => {
    const tsCode = `
import { db } from './db';

export function calculateDiscount(price: number, role: string): number {
  if (role === 'admin') {
    return price * 0.5;
  }
  return price * 0.9;
}
`;
    const filePath = path.join(tempDir, 'discount.ts');
    fs.writeFileSync(filePath, tsCode, 'utf-8');

    const extractor = new ASTContextExtractor();
    const contexts = extractor.extractContext('discount.ts', tempDir, [{ start: 6, end: 6 }]);

    expect(contexts).toHaveLength(1);
    expect(contexts[0].name).toBe('calculateDiscount');
    expect(contexts[0].kind).toBe('function');
    expect(contexts[0].content).toContain('export function calculateDiscount');
  });

  it('extracts enclosing def for Python files', () => {
    const pyCode = `
import os

def authenticate_user(username, password):
    if not username:
        return False
    return check_hash(password)
`;
    const filePath = path.join(tempDir, 'auth.py');
    fs.writeFileSync(filePath, pyCode, 'utf-8');

    const extractor = new ASTContextExtractor();
    const contexts = extractor.extractContext('auth.py', tempDir, [{ start: 6, end: 6 }]);

    expect(contexts).toHaveLength(1);
    expect(contexts[0].name).toBe('authenticate_user');
    expect(contexts[0].kind).toBe('function');
    expect(contexts[0].content).toContain('def authenticate_user');
  });

  it('extracts enclosing method for Go files', () => {
    const goCode = `
package main

type Service struct{}

func (s *Service) ProcessPayment(amount int) bool {
    if amount <= 0 {
        return false
    }
    return true
}
`;
    const filePath = path.join(tempDir, 'payment.go');
    fs.writeFileSync(filePath, goCode, 'utf-8');

    const extractor = new ASTContextExtractor();
    const contexts = extractor.extractContext('payment.go', tempDir, [{ start: 7, end: 7 }]);

    expect(contexts).toHaveLength(1);
    expect(contexts[0].name).toBe('ProcessPayment');
    expect(contexts[0].kind).toBe('method');
    expect(contexts[0].content).toContain('func (s *Service) ProcessPayment');
  });

  it('extracts enclosing method for Java files', () => {
    const javaCode = `
package com.example;

public class OrderProcessor {
    public void processOrder(String orderId) {
        if (orderId == null) {
            throw new IllegalArgumentException();
        }
    }
}
`;
    const filePath = path.join(tempDir, 'OrderProcessor.java');
    fs.writeFileSync(filePath, javaCode, 'utf-8');

    const extractor = new ASTContextExtractor();
    const contexts = extractor.extractContext('OrderProcessor.java', tempDir, [{ start: 6, end: 6 }]);

    expect(contexts).toHaveLength(1);
    expect(contexts[0].name).toBe('processOrder');
    expect(contexts[0].kind).toBe('method');
    expect(contexts[0].content).toContain('public void processOrder');
  });

  it('finds async defs (not the enclosing class) in Python', () => {
    const pyCode = `import asyncio

class Svc:
    async def handle(self):
        await go()
`;
    const filePath = path.join(tempDir, 'svc.py');
    fs.writeFileSync(filePath, pyCode, 'utf-8');

    const extractor = new ASTContextExtractor();
    const contexts = extractor.extractContext('svc.py', tempDir, [{ start: 5, end: 5 }]);

    expect(contexts).toHaveLength(1);
    expect(contexts[0].name).toBe('handle');
    expect(contexts[0].kind).toBe('function');
  });

  it('finds module-level async def in Python', () => {
    const pyCode = `import asyncio

async def fetch(url):
    await get(url)
`;
    const filePath = path.join(tempDir, 'fetch.py');
    fs.writeFileSync(filePath, pyCode, 'utf-8');

    const extractor = new ASTContextExtractor();
    const contexts = extractor.extractContext('fetch.py', tempDir, [{ start: 4, end: 4 }]);

    expect(contexts).toHaveLength(1);
    expect(contexts[0].name).toBe('fetch');
  });

  it('finds the innermost nested function in TypeScript', () => {
    const tsCode = `function outer() {
  function inner() {
    return 1;
  }
  return inner();
}
`;
    const filePath = path.join(tempDir, 'nested.ts');
    fs.writeFileSync(filePath, tsCode, 'utf-8');

    const extractor = new ASTContextExtractor();
    const contexts = extractor.extractContext('nested.ts', tempDir, [{ start: 3, end: 3 }]);

    expect(contexts).toHaveLength(1);
    expect(contexts[0].name).toBe('inner');
  });

  it('names class-property arrow functions in TypeScript', () => {
    const tsCode = `class A {
  handler = async () => {
    await go();
  };
}
`;
    const filePath = path.join(tempDir, 'props.ts');
    fs.writeFileSync(filePath, tsCode, 'utf-8');

    const extractor = new ASTContextExtractor();
    const contexts = extractor.extractContext('props.ts', tempDir, [{ start: 3, end: 3 }]);

    expect(contexts).toHaveLength(1);
    expect(contexts[0].name).toBe('handler');
  });

  it('finds generic functions in Go', () => {
    const goCode = `package m

func Map[T any](s []T) []T {
  return s
}
`;
    const filePath = path.join(tempDir, 'gen.go');
    fs.writeFileSync(filePath, goCode, 'utf-8');

    const extractor = new ASTContextExtractor();
    const contexts = extractor.extractContext('gen.go', tempDir, [{ start: 4, end: 4 }]);

    expect(contexts).toHaveLength(1);
    expect(contexts[0].name).toBe('Map');
    expect(contexts[0].kind).toBe('function');
  });

  it('finds record declarations in Java', () => {
    const javaCode = `public record Point(int x, int y) {
}
`;
    const filePath = path.join(tempDir, 'Point.java');
    fs.writeFileSync(filePath, javaCode, 'utf-8');

    const extractor = new ASTContextExtractor();
    const contexts = extractor.extractContext('Point.java', tempDir, [{ start: 1, end: 1 }]);

    expect(contexts).toHaveLength(1);
    expect(contexts[0].name).toBe('Point');
    expect(contexts[0].kind).toBe('class');
  });

  it('extracts enclosing fn for Rust files', () => {
    const rsCode = `fn main() {
    println!("hi");
}
`;
    const filePath = path.join(tempDir, 'main.rs');
    fs.writeFileSync(filePath, rsCode, 'utf-8');

    const extractor = new ASTContextExtractor();
    const contexts = extractor.extractContext('main.rs', tempDir, [{ start: 2, end: 2 }]);

    expect(contexts).toHaveLength(1);
    expect(contexts[0].name).toBe('main');
    expect(contexts[0].kind).toBe('function');
    expect(contexts[0].content).toContain('fn main()');
  });

  it('marks fns inside impl blocks as methods in Rust', () => {
    const rsCode = `struct Svc;

impl Svc {
    pub fn handle(&self, x: i32) -> i32 {
        x + 1
    }
}
`;
    const filePath = path.join(tempDir, 'svc.rs');
    fs.writeFileSync(filePath, rsCode, 'utf-8');

    const extractor = new ASTContextExtractor();
    const contexts = extractor.extractContext('svc.rs', tempDir, [{ start: 5, end: 5 }]);

    expect(contexts).toHaveLength(1);
    expect(contexts[0].name).toBe('handle');
    expect(contexts[0].kind).toBe('method');
  });

  it('extracts struct context and closure bindings in Rust', () => {
    const rsCode = `pub struct Config {
    pub retries: u32,
}

fn main() {
    let run = |x: i32| {
        x + 1
    };
    println!("{}", run(1));
}
`;
    const structPath = path.join(tempDir, 'cfg.rs');
    fs.writeFileSync(structPath, rsCode, 'utf-8');

    const extractor = new ASTContextExtractor();
    const structCtx = extractor.extractContext('cfg.rs', tempDir, [{ start: 2, end: 2 }]);
    expect(structCtx).toHaveLength(1);
    expect(structCtx[0].name).toBe('Config');
    expect(structCtx[0].kind).toBe('class');

    const closureCtx = extractor.extractContext('cfg.rs', tempDir, [{ start: 7, end: 7 }]);
    expect(closureCtx).toHaveLength(1);
    expect(closureCtx[0].name).toBe('run');
    expect(closureCtx[0].kind).toBe('function');
  });
});
