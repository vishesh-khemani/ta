// Streams newline-delimited JSON events so long bulk operations (clone, test
// runs) can report per-repo progress. Writes after the client disconnects are
// dropped; the operation itself keeps running to completion.
export function startNdjson(res) {
  res.writeHead(200, {
    'Content-Type': 'application/x-ndjson',
    'Cache-Control': 'no-cache',
    'X-Accel-Buffering': 'no',
  });
  return {
    send(event) {
      if (res.destroyed || res.writableEnded) return;
      res.write(JSON.stringify(event) + '\n');
    },
    end(event) {
      if (res.destroyed || res.writableEnded) return;
      res.end(JSON.stringify(event) + '\n');
    },
  };
}
