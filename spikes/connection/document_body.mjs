const MAX_DOCUMENT = 2 * 1024 * 1024;
const REPLACED_HEADERS = new Set(['content-length', 'content-encoding', 'transfer-encoding', 'trailer']);

// Fetch is paused before delivery to the renderer. Chromium's response
// stream contains decoded bytes, so never reapply the original encoding.
export async function deliverDocument(cdp, event, limit = MAX_DOCUMENT) {
  const {requestId, responseStatusCode: responseCode, responseHeaders = []} = event;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_DOCUMENT ||
      !Number.isInteger(responseCode) || responseCode < 200 || responseCode > 599 ||
      [204, 205, 206, 304].includes(responseCode)) throw new Error('Unsupported document response.');
  const {stream} = await cdp.send('Fetch.takeResponseBodyAsStream', {requestId});
  let total = 0;
  const body = Buffer.alloc(limit);
  try {
    for (;;) {
      // Read at most one byte beyond the limit, even with no Content-Length.
      const size = Math.min(65536, limit - total + 1);
      const {data, base64Encoded, eof} = await cdp.send('IO.read', {handle:stream, size});
      const bytes = Buffer.from(data, base64Encoded ? 'base64' : 'utf8');
      total += bytes.length;
      if (total > limit || (!bytes.length && !eof)) throw new Error('Document exceeds the reader budget or stalled.');
      bytes.copy(body, total - bytes.length);
      if (eof) break;
    }
  } finally {
    await cdp.send('IO.close', {handle:stream});
  }
  const headers = responseHeaders.filter(h => !REPLACED_HEADERS.has(h.name.toLowerCase()));
  headers.push({name:'Content-Length', value:String(total)});
  await cdp.send('Fetch.fulfillRequest', {
    requestId, responseCode, responseHeaders:headers, body:body.toString('base64', 0, total),
  });
}
