// The web player requests one picture at a time. Read the canvas immediately after
// drawing, before WebGL discards its drawing buffer. Native rides use the app recorder.
export function filmFrames(canvas: HTMLCanvasElement) {
  if (typeof window === 'undefined' || window.parent === window || typeof createImageBitmap === 'undefined') return;
  const { port1, port2 } = new MessageChannel();
  let requested = false;
  port1.onmessage = () => { requested = true; };
  window.parent.postMessage({ type: 'film-port', v: 1, from: 'world' }, 'https://arcady.app', [port2]);
  return {
    draw() {
      if (!requested || !canvas.width || !canvas.height) return;
      requested = false;
      void createImageBitmap(canvas).then((image) => {
        try {
          port1.postMessage(image, [image]);
        } finally {
          image.close();
        }
      }).catch(() => port1.close());
    },
    close() {
      port1.close();
    },
  };
}
