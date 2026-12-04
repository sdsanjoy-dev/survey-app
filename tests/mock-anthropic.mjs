// Local stand-in for the Anthropic Messages API and Cloudflare Turnstile siteverify.
// Used only by integration tests.
import http from 'node:http';
const port = Number(process.env.MOCK_PORT || 4100);

http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    if (req.url === '/siteverify') {
      // Turnstile: "good" passes, anything else fails.
      const params = new URLSearchParams(body);
      res.setHeader('content-type', 'application/json');
      return res.end(JSON.stringify({ success: params.get('response') === 'good' }));
    }
    const prompt = JSON.parse(body).messages[0].content;
    const ids = [...prompt.matchAll(/^\[(\d+)\] /gm)].map((m) => Number(m[1]));
    const reply = { themes: [
      { name: 'Food quality', description: 'Comments about taste and temperature', response_ids: [ids[0], ids[1], 99] },
      { name: 'Service', description: 'Comments about staff', response_ids: [ids[2]].filter((x) => x !== undefined) },
    ] };
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ content: [{ type: 'text', text: '```json\n' + JSON.stringify(reply) + '\n```' }] }));
  });
}).listen(port, () => console.log('mock on ' + port));
