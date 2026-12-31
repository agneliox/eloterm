// Newline-delimited JSON over a stream: the message format between the window and the host
// (a Unix socket, RFC 0002) and inside the relay's encrypted frames (RFC 0009).
function attachReader(stream, onMessage) {
  let buffer = ''
  stream.setEncoding('utf8')
  stream.on('data', (chunk) => {
    buffer += chunk
    let newline = buffer.indexOf('\n')
    while (newline !== -1) {
      const line = buffer.slice(0, newline)
      buffer = buffer.slice(newline + 1)
      if (line.trim()) {
        try {
          onMessage(JSON.parse(line))
        } catch {
          // ignore a malformed line rather than dropping the connection
        }
      }
      newline = buffer.indexOf('\n')
    }
  })
}

function write(stream, message) {
  if (stream.destroyed || !stream.writable) return false
  // write() returning false only means the buffer is full: the message is still sent
  stream.write(`${JSON.stringify(message)}\n`)
  return true
}

module.exports = { attachReader, write }
