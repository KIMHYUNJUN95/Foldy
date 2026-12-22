import jsQR from "jsqr";

self.onmessage = ({ data }: MessageEvent<ImageData>) => {
  const code = jsQR(data.data, data.width, data.height, { inversionAttempts: "dontInvert" });
  self.postMessage(code?.data ?? null);
};
