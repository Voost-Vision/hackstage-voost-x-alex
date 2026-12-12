// Classic worker: the installed MediaPipe loader calls importScripts for WASM.
async function start() {
  const {FilesetResolver, GestureRecognizer} = await import('./vision_bundle.mjs');
  const files = await FilesetResolver.forVisionTasks(new URL('./wasm', location.href).href);
  const model = await GestureRecognizer.createFromOptions(files, {
    baseOptions: {modelAssetPath: new URL('./gesture_recognizer.task', location.href).href, delegate:'CPU'},
    runningMode:'VIDEO', numHands:2,
  });
  let timestamp = -1;
  self.onmessage = ({data:{pixels, width, time}}) => {
    try {
      timestamp = Math.max(timestamp + 1, Math.round(time));
      const {landmarks, gestures} = model.recognizeForVideo(new ImageData(pixels, width), timestamp);
      self.postMessage({landmarks, gestures});
    } catch {
      self.postMessage({failed:true});
    }
  };
  self.postMessage({ready:true});
}

start().catch(() => self.postMessage({failed:true}));
