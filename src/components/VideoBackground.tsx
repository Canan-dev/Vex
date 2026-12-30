import { useEffect, useRef } from 'react';

interface VideoBackgroundProps {
  variant?: 'gate' | 'app';
}

export function VideoBackground({ variant = 'app' }: VideoBackgroundProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const ensurePlaying = () => {
      video.muted = true;
      const promise = video.play();
      if (promise && typeof promise.catch === 'function') {
        promise.catch(() => {
          // Autoplay blocked by browser policy; will retry on first user gesture
        });
      }
    };

    ensurePlaying();

    const onVisibility = () => {
      if (document.visibilityState === 'visible') ensurePlaying();
    };
    const onGesture = () => {
      if (video.paused) ensurePlaying();
    };

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pointerdown', onGesture, { passive: true });
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pointerdown', onGesture);
    };
  }, []);

  return (
    <div
      className={`gate-video-bg ${variant === 'app' ? 'app-video-bg' : ''}`}
      aria-hidden="true"
    >
      <video
        ref={videoRef}
        className="gate-video"
        src="/videos/lock-bg.mp4"
        autoPlay
        loop
        muted
        playsInline
        preload="auto"
        disablePictureInPicture
      />
      <div className={`gate-video-scrim ${variant === 'app' ? 'app-video-scrim' : ''}`} />
    </div>
  );
}
