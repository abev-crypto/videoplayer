/** Inject with page.evaluate. Tauri's invoke is immutable; observe its HTTP IPC
 * transport without replacing commands, callbacks, responses, or native state. */
export function observeNativeIpc() {
  if (window.__frameIpcObserved) return;
  window.__frameIpcObserved = true;
  const original = window.fetch;
  const wrapper = function(input, init) {
    const response = original.call(this, input, init);
    const url = new URL(typeof input === "string" ? input : input.url, location.href);
    if (url.origin === "http://ipc.localhost") {
      const body = init?.body;
      let args = {};
      try {
        if (typeof body === "string") args = JSON.parse(body);
        else if (body instanceof ArrayBuffer || ArrayBuffer.isView(body)) args = JSON.parse(new TextDecoder().decode(body));
      } catch { /* Binary exports are deliberately not recorded as JSON. */ }
      window.dispatchEvent(new CustomEvent("frame-test-ipc", { detail: {
        command: decodeURIComponent(url.pathname.slice(1)), args, at: performance.now(), promise: response,
      } }));
    }
    return response;
  };
  window.fetch = wrapper;
  if (window.fetch !== wrapper) throw new Error("Could not attach native IPC observation.");
}
