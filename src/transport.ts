/**
 * Transport abstraction for Arcady Web worlds (`API_VERSION = 1`).
 *
 * The exact same compiled game bundle runs unchanged across:
 * 1. Native Godot WebView bridge (`window.__arcadyHost`)
 * 2. iOS WKWebView (`window.webkit.messageHandlers.arcady`)
 * 3. Android WebView (`window.ArcadyAndroid`)
 * 4. Browser sandboxed `<iframe sandbox="allow-scripts">` (`window.parent.postMessage`)
 */

export type TransportKind = 'godot' | 'ios-wkwebview' | 'android-webview' | 'iframe' | 'memory';

export interface WorldTransport {
  readonly kind: TransportKind;
  send(message: unknown): void;
  onMessage(handler: (message: unknown) => void): () => void;
  dispose(): void;
}

export interface HostTransport {
  readonly kind: TransportKind;
  send(message: unknown): void;
  onMessage(handler: (message: unknown) => void): () => void;
  dispose(): void;
}

interface NativeHostWindow {
  __arcadyHost?: { postMessage(payload: string | unknown): void };
  __arcadyReceive?: (payload: string | unknown) => void;
  webkit?: { messageHandlers?: { arcady?: { postMessage(payload: unknown): void } } };
  ArcadyAndroid?: { postMessage(payload: string): void };
}

function decodePayload(payload: unknown): unknown {
  if (typeof payload !== 'string') return payload;
  try {
    return JSON.parse(payload) as unknown;
  } catch {
    return payload;
  }
}

/**
 * Installs `window.__arcadyReceive` so native shells (Godot / WKWebView / Android WebView)
 * can deliver JSON messages into the WebView via `evaluateJavaScript`.
 */
function createNativeReceiver(win: NativeHostWindow): {
  subscribe(fn: (msg: unknown) => void): () => void;
  dispose(): void;
} {
  const listeners = new Set<(msg: unknown) => void>();
  const previous = win.__arcadyReceive;
  const receiver = (payload: string | unknown) => {
    const decoded = decodePayload(payload);
    for (const fn of listeners) fn(decoded);
  };
  win.__arcadyReceive = receiver;
  return {
    subscribe(fn) {
      listeners.add(fn);
      return () => { listeners.delete(fn); };
    },
    dispose() {
      listeners.clear();
      if (win.__arcadyReceive === receiver) {
        win.__arcadyReceive = previous;
      }
    },
  };
}

/**
 * Auto-detects the active runtime environment and returns the matching transport.
 * Priority: Godot native WebView → iOS WKWebView → Android WebView → sandboxed iframe.
 */
export function autoTransport(win: Window & NativeHostWindow = window): WorldTransport {
  if (win.__arcadyHost && typeof win.__arcadyHost.postMessage === 'function') {
    const host = win.__arcadyHost;
    const rx = createNativeReceiver(win);
    return {
      kind: 'godot',
      send(message) { host.postMessage(JSON.stringify(message)); },
      onMessage: rx.subscribe,
      dispose: rx.dispose,
    };
  }

  const wk = win.webkit?.messageHandlers?.arcady;
  if (wk && typeof wk.postMessage === 'function') {
    const rx = createNativeReceiver(win);
    return {
      kind: 'ios-wkwebview',
      send(message) { wk.postMessage(message); },
      onMessage: rx.subscribe,
      dispose: rx.dispose,
    };
  }

  const android = win.ArcadyAndroid;
  if (android && typeof android.postMessage === 'function') {
    const rx = createNativeReceiver(win);
    return {
      kind: 'android-webview',
      send(message) { android.postMessage(JSON.stringify(message)); },
      onMessage: rx.subscribe,
      dispose: rx.dispose,
    };
  }

  return createIframeWorldTransport(win);
}

/** Browser sandboxed `<iframe sandbox="allow-scripts">` transport (world side). */
export function createIframeWorldTransport(win: Window = window): WorldTransport {
  const listeners = new Set<(msg: unknown) => void>();
  const onWindowMessage = (ev: MessageEvent) => {
    if (ev.source !== win.parent) return;
    for (const fn of listeners) fn(ev.data);
  };
  win.addEventListener('message', onWindowMessage);
  return {
    kind: 'iframe',
    send(message) {
      win.parent.postMessage(message, '*');
    },
    onMessage(handler) {
      listeners.add(handler);
      return () => { listeners.delete(handler); };
    },
    dispose() {
      win.removeEventListener('message', onWindowMessage);
      listeners.clear();
    },
  };
}

/** Browser sandboxed `<iframe sandbox="allow-scripts">` transport (host side). */
export function createIframeHostTransport(
  iframe: HTMLIFrameElement,
  targetOrigin = '*',
  win: Window = window,
): HostTransport {
  const listeners = new Set<(msg: unknown) => void>();
  const onWindowMessage = (ev: MessageEvent) => {
    if (ev.source !== iframe.contentWindow) return;
    for (const fn of listeners) fn(ev.data);
  };
  win.addEventListener('message', onWindowMessage);
  return {
    kind: 'iframe',
    send(message) {
      iframe.contentWindow?.postMessage(message, targetOrigin);
    },
    onMessage(handler) {
      listeners.add(handler);
      return () => { listeners.delete(handler); };
    },
    dispose() {
      win.removeEventListener('message', onWindowMessage);
      listeners.clear();
    },
  };
}

/** Deterministic in-memory transport pair for headless tests and simulators. */
export function createMemoryTransportPair(): { host: HostTransport; world: WorldTransport } {
  const hostListeners = new Set<(msg: unknown) => void>();
  const worldListeners = new Set<(msg: unknown) => void>();

  const clone = (msg: unknown) =>
    typeof structuredClone === 'function' ? structuredClone(msg) : JSON.parse(JSON.stringify(msg));

  const host: HostTransport = {
    kind: 'memory',
    send(message) {
      const payload = clone(message);
      for (const fn of worldListeners) fn(payload);
    },
    onMessage(handler) {
      hostListeners.add(handler);
      return () => { hostListeners.delete(handler); };
    },
    dispose() { hostListeners.clear(); },
  };

  const world: WorldTransport = {
    kind: 'memory',
    send(message) {
      const payload = clone(message);
      for (const fn of hostListeners) fn(payload);
    },
    onMessage(handler) {
      worldListeners.add(handler);
      return () => { worldListeners.delete(handler); };
    },
    dispose() { worldListeners.clear(); },
  };

  return { host, world };
}
