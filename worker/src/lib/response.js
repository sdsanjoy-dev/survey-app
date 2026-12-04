export function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers },
  });
}

export function noContent(headers = {}) {
  return new Response(null, { status: 204, headers });
}

export function badRequest(message = 'Bad request.') {
  return json({ error: message }, 400);
}
