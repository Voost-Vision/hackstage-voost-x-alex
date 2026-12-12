// Classic worker: the installed MediaPipe loader calls importScripts for WASM.
async function start() {
  const {FilesetResolver, GestureRecognizer} = await import('./vision_bundle.mjs');
  const files = await FilesetResolver.forVisionTasks(new URL('./wasm', location.href).href);
  const model = await GestureRecognizer.createFromOptions(files, {
    baseOptions: {modelAssetPath: new URL('./gesture_recognizer.task', location.href).href, delegate:'CPU'},
    // Search more broadly for partially hidden hands. Pose remains the
    // sole source of automatic events. Review still checks both hands.
    runningMode:'VIDEO', numHands:2,
    minHandDetectionConfidence:.35, minHandPresenceConfidence:.4,
  });
  let timestamp = -1;
  self.onmessage = ({data:{pixels, width, time, review}}) => {
    try {
      timestamp = Math.max(timestamp + 1, Math.round(time));
      const {landmarks, gestures, handedness} = model.recognizeForVideo(new ImageData(pixels, width), timestamp);
      if (review && landmarks.length===2) {
        self.postMessage({time, landmarks, gestures, handedness, pixels, width}, [pixels.buffer]);
      } else self.postMessage({time, landmarks, gestures, handedness});
    } catch {
      self.postMessage({failed:true});
    }
  };
  self.postMessage({ready:true});
}

start().catch(() => self.postMessage({failed:true}));
