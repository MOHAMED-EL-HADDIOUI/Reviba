// Negative control for the eval harness: intentionally benign code.
// No rule in packages/analyzers/rules/security.yaml should fire here.
export function add(a: number, b: number): number {
  return a + b;
}

export function greet(name: string): string {
  return `hello ${name}`;
}
