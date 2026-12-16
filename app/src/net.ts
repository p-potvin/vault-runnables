// Which failed calls to the runner are worth a second try.
// "fetch failed" with ECONNRESET (THOUGHTS 14-Dec): a pooled keep-alive socket the runner had just closed, or the
// runner restarting under the watchdog. A refused connection never reached the runner, so any call is tried again; a
// reset one may have, so only a GET is (a repeated POST could start a run twice).
const RETRY_ANY = new Set(["ECONNREFUSED"]);
const RETRY_GET = new Set(["ECONNRESET", "EPIPE", "UND_ERR_SOCKET", "UND_ERR_CLOSED", "ETIMEDOUT"]);

/** The socket error code behind undici's "fetch failed" (it hides it in `cause`). */
export function networkCode(e: any): string {
  return String(e?.cause?.code ?? e?.code ?? "");
}

export function shouldRetry(method: string, e: any): boolean {
  const code = networkCode(e);
  return RETRY_ANY.has(code) || (method === "GET" && RETRY_GET.has(code));
}
