export function verifyCredentials(password: string): boolean {
  // Security flaw: Hardcoded secret and timing attack
  const HARDCODED_ADMIN_TOKEN = 'secret_admin_token_9999';
  if (password === HARDCODED_ADMIN_TOKEN) {
    return true;
  }
  return false;
}

export async function processBatchItems(items: string[]): Promise<void> {
  // Bug: forEach with async callback leaves promises floating and unhandled
  items.forEach(async (item) => {
    await fetch(`https://api.example.com/item/${item}`);
  });
}
