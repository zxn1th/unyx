// Modern globals must be injected explicitly into `vm` contexts: transpiled
// modules reference them by name and a new context does not inherit them.
// `fetch` defaults to a loud failure so an unstubbed network boundary cannot
// silently turn a test into a pass; every test that expects HTTP overrides it.
const host = globalThis;

function unexpectedFetch(url) {
  throw new Error(`Unexpected fetch in vm test: ${String(url)} (add an explicit fetch stub)`);
}

module.exports = {
  AbortController: host.AbortController,
  AbortSignal: host.AbortSignal,
  Blob: host.Blob,
  Buffer: host.Buffer,
  Date: host.Date,
  File: host.File,
  FormData: host.FormData,
  Headers: host.Headers,
  Intl: host.Intl,
  ReadableStream: host.ReadableStream,
  Request: host.Request,
  Response: host.Response,
  TextDecoder: host.TextDecoder,
  TextEncoder: host.TextEncoder,
  URL: host.URL,
  URLSearchParams: host.URLSearchParams,
  console: host.console,
  crypto: host.crypto,
  fetch: unexpectedFetch,
  performance: host.performance,
  queueMicrotask: host.queueMicrotask,
  setImmediate: host.setImmediate,
  setInterval: host.setInterval,
  setTimeout: host.setTimeout,
  clearInterval: host.clearInterval,
  clearTimeout: host.clearTimeout,
};
