/** What a model's thinking costs on a host that says its prices (GET /models?verbose=true), counted from its own usage. */
export interface Price { prompt: number; completion: number }
export interface Used { prompt: number; completion: number }

/** Dollars for one token, per model. A model without a price is left out rather than counted as free. */
export function prices(list: unknown): Map<string, Price> {
  const data = (list as { data?: { id?: string; pricing?: { prompt?: string; completion?: string } }[] } | null)?.data ?? [];
  const known = new Map<string, Price>();
  for (const m of data) {
    const prompt = Number(m.pricing?.prompt), completion = Number(m.pricing?.completion);
    if (m.id && prompt > 0 && completion > 0) known.set(m.id, { prompt, completion });
  }
  return known;
}

export function dollars(used: Used, price: Price | undefined): number | null {
  return price ? used.prompt * price.prompt + used.completion * price.completion : null;
}

/** Counts the tokens every answer reports, until `stop` is called. */
export function counting(used: Used): { stop: () => void } {
  const plain = globalThis.fetch;
  globalThis.fetch = async (...a: Parameters<typeof fetch>) => {
    const r = await plain(...a);
    const usage = ((await r.clone().json().catch(() => null)) as { usage?: { prompt_tokens?: number; completion_tokens?: number } } | null)?.usage;
    used.prompt += usage?.prompt_tokens ?? 0;
    used.completion += usage?.completion_tokens ?? 0;
    return r;
  };
  return { stop: () => { globalThis.fetch = plain; } };
}
