// Parse a JSON request body, returning 400 for malformed JSON like the Express server does.
export async function readJson(c) {
  const text = await c.req.text();
  if (!text.trim()) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw Object.assign(new Error('Malformed request body.'), { status: 400 });
  }
}
