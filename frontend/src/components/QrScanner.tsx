import { useEffect, useEffectEvent, useRef, useState } from "react";
import { inviteCodeFrom } from "../lib/friends";

// Scans a friend's invite QR code with the camera (Add a friend → Scan a friend's code). Only Cohort invite
// codes are taken (inviteCodeFrom in lib/friends.ts): any other QR code says so and keeps scanning, and a
// scan never opens another site. Nothing from the camera is saved or sent anywhere; the picture stays on the
// phone and the camera turns off when this closes.
//
// Chrome on Android has a built-in QR reader (BarcodeDetector). Safari and Firefox don't, so jsQR is loaded
// for them, only once someone starts scanning.

type Detector = { detect: (source: CanvasImageSource) => Promise<{ rawValue: string }[]> };
type DetectorClass = {
  new (options: { formats: string[] }): Detector;
  getSupportedFormats?: () => Promise<string[]>;
};

// Frames are shrunk to this many pixels on the long side before jsQR reads them: plenty for a code held up
// to the camera, and quick enough on an older phone
const SCAN_SIZE = 640;
const SCAN_EVERY_MS = 250;

async function nativeDetector(): Promise<Detector | null> {
  const Native = (window as unknown as { BarcodeDetector?: DetectorClass }).BarcodeDetector;
  if (!Native) return null;
  // Desktop Chrome on some systems has the class but can't read QR codes
  const formats = await Native.getSupportedFormats?.().catch((): string[] => []);
  return formats?.includes("qr_code") ? new Native({ formats: ["qr_code"] }) : null;
}

function cameraError(e: unknown): string {
  const name = e instanceof DOMException ? e.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") {
    return "Cohort isn't allowed to use your camera. Allow it in your browser's settings, or ask your friend to send you their link.";
  }
  if (name === "NotFoundError" || name === "OverconstrainedError") return "No camera was found on this device.";
  return "Couldn't start the camera. Try again, or ask your friend to send you their link.";
}

function QrScanner({ onCode, onCancel }: { onCode: (code: string) => void; onCancel: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState("");
  // A QR code that isn't a Cohort invite was in view
  const [notInvite, setNotInvite] = useState(false);
  const found = useEffectEvent(onCode);

  useEffect(() => {
    let stopped = false;
    let stream: MediaStream | null = null;
    let timer = 0;
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d", { willReadFrequently: true });

    async function read(element: HTMLVideoElement, detector: Detector | null, jsQR: typeof import("jsqr").default | null) {
      if (element.readyState < 2 || !element.videoWidth) return null;
      if (detector) {
        const codes = await detector.detect(element).catch(() => []);
        return codes[0]?.rawValue ?? null;
      }
      if (!jsQR || !context) return null;
      const scale = Math.min(1, SCAN_SIZE / Math.max(element.videoWidth, element.videoHeight));
      canvas.width = Math.round(element.videoWidth * scale);
      canvas.height = Math.round(element.videoHeight * scale);
      context.drawImage(element, 0, 0, canvas.width, canvas.height);
      const image = context.getImageData(0, 0, canvas.width, canvas.height);
      return jsQR(image.data, image.width, image.height, { inversionAttempts: "attemptBoth" })?.data ?? null;
    }

    async function start() {
      if (!navigator.mediaDevices?.getUserMedia) {
        setError("This browser can't use the camera here. Ask your friend to send you their link instead.");
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
      } catch (e) {
        if (!stopped) setError(cameraError(e));
        return;
      }
      const element = video.current;
      if (stopped || !element) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      element.srcObject = stream;
      await element.play().catch(() => {});

      const detector = await nativeDetector();
      let jsQR: typeof import("jsqr").default | null = null;
      if (!detector) {
        try {
          jsQR = (await import("jsqr")).default;
        } catch {
          if (!stopped) setError("Couldn't load the scanner. Check your connection and try again.");
          return;
        }
      }

      const scan = async () => {
        if (stopped) return;
        const text = await read(element, detector, jsQR);
        if (stopped) return;
        if (text !== null) {
          const code = inviteCodeFrom(text);
          if (code) {
            found(code);
            return;
          }
          setNotInvite(true);
        }
        timer = window.setTimeout(scan, SCAN_EVERY_MS);
      };
      void scan();
    }

    void start();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      stream?.getTracks().forEach((track) => track.stop());
    };
  }, []);

  return (
    <div className="flex flex-col gap-3">
      {error ? (
        <p role="alert" className="notice notice-error">{error}</p>
      ) : (
        <>
          <div className="qr-scanner">
            <video ref={video} muted playsInline aria-label="Camera" />
          </div>
          <p role="status" className="muted text-center text-sm">
            {notInvite ? "That QR code isn't a Cohort invite. Point at your friend's code." : "Point your camera at your friend's QR code."}
          </p>
        </>
      )}
      <button type="button" className="btn btn-block" onClick={onCancel}>
        Back
      </button>
    </div>
  );
}

export default QrScanner;
