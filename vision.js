import {fromLandmarks} from './detector.js';

// Evaluate every pose and every competing joint in the same monitor pixels.
// Input size changes must not change visibility thresholds or track positions.
export function poseResult(landmarks, monitor) {
  const poses = fromLandmarks(landmarks,monitor.videoWidth || monitor.width,monitor.videoHeight || monitor.height);
  return {landmarks,people:landmarks.length,poses};
}

export async function makeCameraModel(maxPeople=4){
  const {FilesetResolver,PoseLandmarker}=await import('./vision_bundle.mjs');
  const files=await FilesetResolver.forVisionTasks(new URL('./wasm',location.href).href);
  const api=await PoseLandmarker.createFromOptions(files,{
    baseOptions:{modelAssetPath:new URL('./pose.task',location.href).href,delegate:'CPU'},
    runningMode:'VIDEO',numPoses:maxPeople,minPoseDetectionConfidence:.5,
    minPosePresenceConfidence:.5,minTrackingConfidence:.5,
  });
  let stamp=-1;
  return {
    run(frame,time,monitor=frame){
      stamp=Math.max(stamp+1,Math.round(time*1000));
      const {landmarks}=api.detectForVideo(frame,stamp);
      return poseResult(landmarks,monitor);
    },
    close(){api.close()}
  };
}
