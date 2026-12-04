import { Camera, ImageUp, Video, VideoOff } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/envisix/components/ui/button';
import { api, MACHINE_API } from '@/envisix/lib/api';
import { useStore } from '@/envisix/state/store';

interface SnapshotMeta {
  id: string;
  source: string;
  width: number;
  height: number;
  capturedAt: string;
  description: string;
}

/** Webcam (browser), simulated camera and uploaded test images — one snapshot pipeline. */
export function CameraPanel() {
  const { state, act } = useStore();
  const video = useRef<HTMLVideoElement>(null);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [latest, setLatest] = useState<SnapshotMeta | null>(null);
  const upload = useRef<HTMLInputElement>(null);

  useEffect(() => () => stream?.getTracks().forEach((t) => t.stop()), [stream]);
  useEffect(() => {
    if (video.current) video.current.srcObject = stream;
  }, [stream]);

  const startWebcam = async () => {
    try {
      setStream(await navigator.mediaDevices.getUserMedia({ video: true }));
    } catch (err) {
      await act(() =>
        Promise.reject(err instanceof Error ? err : new Error('No webcam available')),
      );
    }
  };
  const captureWebcam = async () => {
    const v = video.current;
    if (!v) return;
    const canvas = document.createElement('canvas');
    canvas.width = v.videoWidth;
    canvas.height = v.videoHeight;
    canvas.getContext('2d')?.drawImage(v, 0, 0);
    const meta = await act(() =>
      api.action<SnapshotMeta>('upload_camera_image', {
        source: 'webcam',
        dataUrl: canvas.toDataURL('image/jpeg', 0.85),
        width: canvas.width,
        height: canvas.height,
      }),
    );
    if (meta) setLatest(meta);
  };
  const captureSim = async () => {
    const meta = await act(() =>
      api.action<SnapshotMeta>('capture_camera_snapshot', { source: 'simulated' }),
    );
    if (meta) setLatest(meta);
  };
  const uploadImage = async (file: File) => {
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result));
      r.onerror = () => reject(new Error('Could not read file'));
      r.readAsDataURL(file);
    });
    const meta = await act(() =>
      api.action<SnapshotMeta>('upload_camera_image', { source: 'uploaded', dataUrl }),
    );
    if (meta) setLatest(meta);
  };

  return (
    <div className="space-y-2 p-3 text-sm">
      <div className="flex flex-wrap gap-2">
        {state?.simulation && (
          <Button size="sm" onClick={captureSim}>
            <Camera /> Simulated snapshot
          </Button>
        )}
        {stream ? (
          <>
            <Button size="sm" onClick={captureWebcam}>
              <Camera /> Capture webcam
            </Button>
            <Button size="sm" variant="outline" onClick={() => setStream(null)}>
              <VideoOff /> Stop
            </Button>
          </>
        ) : (
          <Button size="sm" variant="outline" onClick={startWebcam}>
            <Video /> Webcam
          </Button>
        )}
        <input
          ref={upload}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          hidden
          onChange={(e) => e.target.files?.[0] && void uploadImage(e.target.files[0])}
        />
        <Button size="sm" variant="outline" onClick={() => upload.current?.click()}>
          <ImageUp /> Upload image
        </Button>
      </div>
      {stream && <video ref={video} autoPlay muted playsInline className="w-full rounded border" />}
      {latest ? (
        <figure className="space-y-1">
          <img
            src={`${MACHINE_API}/camera/snapshots/${latest.id}`}
            alt={latest.description}
            className="w-full rounded border"
          />
          <figcaption className="text-[11px] text-muted-foreground">
            {latest.source} · {new Date(latest.capturedAt).toLocaleTimeString()} — available to the
            assistant via capture_camera_snapshot
          </figcaption>
        </figure>
      ) : (
        <p className="text-xs text-muted-foreground">
          No snapshot yet. Continuous AI video analysis is out of scope; snapshots are taken on
          request.
        </p>
      )}
    </div>
  );
}
