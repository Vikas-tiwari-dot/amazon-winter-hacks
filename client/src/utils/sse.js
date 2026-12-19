// Minimal, dependency-free Server-Sent-Events parser (fetch streaming; EventSource cannot POST). Handles chunks split anywhere,
// CRLF, multi-line data, comments and unknown fields.
export function createSseParser(onEvent) {
  let buf = ''; let event = 'message'; let data = [];
  const dispatch = () => {
    if (data.length) { let parsed; const raw = data.join('\n'); try { parsed = JSON.parse(raw); } catch { parsed = raw; } onEvent(event, parsed); }
    event = 'message'; data = [];
  };
  return {
    push(text) {
      buf += text;
      let i;
      while ((i = buf.search(/\r\n|\n|\r/)) >= 0) {
        const nl = buf.slice(i).startsWith('\r\n') ? 2 : 1;
        if (buf[i] === '\r' && i + 1 === buf.length) break; // could be the first half of \r\n
        const line = buf.slice(0, i); buf = buf.slice(i + nl);
        if (line === '') dispatch();
        else if (line.startsWith(':')) continue;
        else { const c = line.indexOf(':'); const field = c < 0 ? line : line.slice(0, c); let value = c < 0 ? '' : line.slice(c + 1); if (value.startsWith(' ')) value = value.slice(1); if (field === 'event') event = value; else if (field === 'data') data.push(value); }
      }
    },
    end() { if (buf) { this.push('\n'); } dispatch(); },
  };
}

export async function parseSseStream(body, onEvent) {
  const reader = body.getReader(); const dec = new TextDecoder(); const p = createSseParser(onEvent);
  for (;;) { const { done, value } = await reader.read(); if (done) break; p.push(dec.decode(value, { stream: true })); }
  p.end();
}
