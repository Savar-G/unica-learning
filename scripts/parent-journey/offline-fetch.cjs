// Preloaded into the app server (NODE_OPTIONS=--require) for the parent-journey fixture. The server may fetch only the
// two loopback origins. Its one provider call, Resend's send endpoint, goes to the fixture's local mail sink instead.
const APP = "http://127.0.0.1:34120";
const GATEWAY = "http://127.0.0.1:34121";
const RESEND = "https://api.resend.com/emails";
const MAIL_KEY = "re_parent_journey_local";
const original = globalThis.fetch;
globalThis.fetch = function fixtureFetch(input, options) {
  const href = input instanceof Request ? input.url : String(input);
  const url = new URL(href);
  if (url.href === RESEND) {
    const headers = new Headers(options?.headers ?? (input instanceof Request ? input.headers : undefined));
    if (headers.get("authorization") !== `Bearer ${MAIL_KEY}`) throw new Error("Fixture refused a Resend request without the local key");
    return original(`${GATEWAY}/fixture/mail`, { ...options, method: "POST", redirect: "error" });
  }
  if ((url.origin !== APP && url.origin !== GATEWAY) || url.username || url.password) {
    return Promise.reject(new Error(`Fixture refused a request to ${url.origin}`));
  }
  return original(input, options);
};
