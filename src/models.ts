// Choosing among local models (RFC 0008). Pure functions, shared by the window and the tests.
// The model chosen first: the smallest one of about 7B or more (quick, and usually able to call tools for agents);
// without sizes in the names, the first one. The person can pick another.
export function pickModel(models: string[]) {
  const size = (m: string) => Number(/[:-](\d+(?:\.\d+)?)b\b/i.exec(m)?.[1] ?? NaN)
  const sized = models.filter((m) => !Number.isNaN(size(m))).sort((a, b) => size(a) - size(b))
  return sized.find((m) => size(m) >= 7) ?? sized[sized.length - 1] ?? models[0] ?? ''
}
