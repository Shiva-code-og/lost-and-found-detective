'use client';

import { useEffect, useRef, useState } from 'react';
import { Camera, ImagePlus, X } from 'lucide-react';
import { photoLimit } from '../shared/catalog.ts';
import { ErrorNote } from './ui.tsx';

const formats = 'image/jpeg,image/png,image/webp';

export function PhotoPicker({ file, existing, disabled, onChange, alt = 'Attached item' }: {
  file: File | null; existing?: string | null; disabled?: boolean; onChange: (file: File | null) => void; alt?: string;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const cameraBox = useRef<HTMLDivElement>(null);
  const cameraTrigger = useRef<HTMLButtonElement>(null);
  const cameraClose = useRef<HTMLButtonElement>(null);
  const restoreCameraFocus = useRef(false);
  const stream = useRef<MediaStream | null>(null);
  const request = useRef(0);
  const nativeCamera = useRef<HTMLInputElement>(null);
  const [phase, setPhase] = useState<'idle' | 'requesting' | 'preview'>('idle');
  const [preview, setPreview] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const cameraActive = phase !== 'idle';

  useEffect(() => {
    if (!file) { setPreview(null); return; }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  useEffect(() => () => {
    request.current++;
    stream.current?.getTracks().forEach((track) => track.stop());
  }, []);

  useEffect(() => {
    if (phase === 'preview' && ready) cameraBox.current?.scrollIntoView({ block: 'nearest' });
  }, [phase, ready]);

  useEffect(() => {
    if (cameraActive) cameraClose.current?.focus();
    else if (restoreCameraFocus.current) {
      restoreCameraFocus.current = false;
      cameraTrigger.current?.focus();
    }
  }, [cameraActive]);

  function stop() {
    request.current++;
    stream.current?.getTracks().forEach((track) => track.stop());
    stream.current = null;
    if (video.current) video.current.srcObject = null;
    setPhase('idle'); setReady(false);
  }

  function useFile(photo: File | undefined) {
    if (!photo) return;
    if (!formats.split(',').includes(photo.type) || photo.size > photoLimit) {
      setError('Choose a JPEG, PNG, or WebP photo up to 5 MB.');
      return;
    }
    stop(); setError(''); onChange(photo);
  }

  async function openCamera() {
    setError('');
    if (!navigator.mediaDevices?.getUserMedia) {
      if (/Android|iPhone|iPad/i.test(navigator.userAgent)) nativeCamera.current?.click();
      else setError('This browser needs HTTPS or localhost for camera access. You can upload a photo instead.');
      return;
    }
    const id = ++request.current;
    restoreCameraFocus.current = true;
    setPhase('requesting');
    try {
      const started = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
      if (id !== request.current) { started.getTracks().forEach((track) => track.stop()); return; }
      stream.current = started;
      if (video.current) video.current.srcObject = started;
      setPhase('preview');
    } catch (failure) {
      if (id !== request.current) return;
      stop();
      const name = failure instanceof DOMException ? failure.name : '';
      setError(name === 'NotAllowedError' ? 'Camera permission was declined. You can upload a photo instead.'
        : 'The camera is unavailable. You can upload a photo instead.');
    }
  }

  function capture() {
    const source = video.current;
    if (!source?.videoWidth || !source.videoHeight) return;
    const id = request.current;
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, 1400 / Math.max(source.videoWidth, source.videoHeight));
    canvas.width = Math.round(source.videoWidth * scale);
    canvas.height = Math.round(source.videoHeight * scale);
    const context = canvas.getContext('2d');
    if (!context) { setError('The photo could not be captured. Try again or upload a photo.'); return; }
    context.drawImage(source, 0, 0, canvas.width, canvas.height);
    canvas.toBlob((blob) => {
      if (id !== request.current) return;
      if (!blob) { setError('The photo could not be captured. Try again or upload a photo.'); return; }
      useFile(new File([blob], 'camera-photo.jpg', { type: 'image/jpeg' }));
    }, 'image/jpeg', .86);
  }

  const photo = file ? preview : existing;
  return <div className="photo-picker">
    {photo && phase === 'idle' && <div className="upload-preview"><img src={photo} alt={alt} /><div><strong>{file?.name || 'Current photo'}</strong><span>Photo attached</span></div>
      <button type="button" className="icon-button" aria-label="Remove photo" disabled={disabled} onClick={() => onChange(null)}><X size={17} /></button></div>}
    <div className="photo-actions" hidden={cameraActive}>
      <label className="upload-zone"><ImagePlus size={21} /><span><strong>{photo ? 'Replace photo' : 'Upload a photo'}</strong><small>JPEG, PNG, or WebP · up to 5 MB</small></span>
        <input aria-label="Attach a photo" type="file" accept={formats} disabled={disabled} onChange={(event) => { useFile(event.target.files?.[0]); event.target.value = ''; }} /></label>
      <button ref={cameraTrigger} type="button" className="button button-outline" disabled={disabled} onClick={() => void openCamera()}><Camera size={17} />{photo ? 'Retake photo' : 'Take a photo'}</button>
    </div>
    <input ref={nativeCamera} type="file" accept={formats} capture="environment" hidden onChange={(event) => { useFile(event.target.files?.[0]); event.target.value = ''; }} />
    <div className="camera-box" ref={cameraBox} hidden={!cameraActive} onKeyDown={(event) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      stop();
    }}>
      <video ref={video} autoPlay muted playsInline aria-label="Camera preview" hidden={phase !== 'preview'} onCanPlay={() => setReady(true)} />
      {phase === 'requesting' && <p role="status">Waiting for camera permission…</p>}
      <div className="camera-controls"><button ref={cameraClose} type="button" className="button button-outline button-small" onClick={stop}>Close camera</button>
        {phase === 'preview' && <button type="button" className="button button-primary button-small" disabled={!ready || disabled} onClick={capture}><Camera size={16} />Capture photo</button>}</div>
    </div>
    <ErrorNote message={error} />
  </div>;
}
