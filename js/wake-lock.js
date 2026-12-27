/**
 * Screen Keep-Awake Controller for Android & Desktop:
 * 1. Uses native Screen Wake Lock API (`navigator.wakeLock`) on Secure Contexts (HTTPS / localhost).
 * 2. Automatically falls back to a tiny hidden live-stream muted <video> (using canvas.captureStream)
 *    on plain HTTP LAN (e.g. http://192.168.x.x), keeping Android Chrome from sleeping the display.
 * Must be engaged/re-engaged on user gesture for browser autoplay/wake policies.
 */

export class KeepAwakeController {
  constructor(onStatusChange) {
    this.onStatusChange = onStatusChange || (() => {});
    this.enabled = true;
    this.wakeLockSentinel = null;
    this.videoEl = null;
    this.canvasEl = null;
    this.canvasTimer = null;
    this.mode = 'inactive'; // 'wakelock' | 'video' | 'pending' | 'off'

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && this.enabled) {
        this.engage();
      }
    });
  }

  setStatus(mode) {
    if (this.mode !== mode) {
      this.mode = mode;
      this.onStatusChange(mode);
    }
  }

  setEnabled(flag) {
    this.enabled = Boolean(flag);
    if (this.enabled) {
      this.engage();
    } else {
      this.release();
    }
  }

  async engage() {
    if (!this.enabled) return;

    // 1. Prefer native Screen Wake Lock API when available (Secure Context)
    if ('wakeLock' in navigator && navigator.wakeLock?.request) {
      try {
        if (this.wakeLockSentinel && !this.wakeLockSentinel.released) {
          this.setStatus('wakelock');
          return;
        }
        this.wakeLockSentinel = await navigator.wakeLock.request('screen');
        this.wakeLockSentinel.addEventListener('release', () => {
          this.wakeLockSentinel = null;
          if (this.enabled && document.visibilityState === 'visible') {
            this.engage();
          }
        });
        this.stopVideoFallback();
        this.setStatus('wakelock');
        return;
      } catch {
        // Fall through to video fallback
      }
    }

    // 2. Fallback for non-HTTPS LAN: hidden 1fps silent live MediaStream video
    const ok = await this.startVideoFallback();
    if (ok) {
      this.setStatus('video');
    } else {
      this.setStatus('pending');
    }
  }

  async startVideoFallback() {
    try {
      if (!this.videoEl) {
        const canvas = document.createElement('canvas');
        canvas.width = 16;
        canvas.height = 16;
        const cctx = canvas.getContext('2d');
        let toggle = false;
        const drawPulse = () => {
          toggle = !toggle;
          cctx.fillStyle = toggle ? '#010101' : '#000000';
          cctx.fillRect(0, 0, 16, 16);
        };
        drawPulse();

        if (!canvas.captureStream) return false;
        const stream = canvas.captureStream(1);

        const video = document.createElement('video');
        video.muted = true;
        video.playsInline = true;
        video.setAttribute('playsinline', '');
        video.setAttribute('muted', '');
        video.loop = true;
        video.srcObject = stream;
        video.style.cssText =
          'position:fixed;width:2px;height:2px;opacity:0.001;pointer-events:none;bottom:0;left:0;z-index:-1;';
        document.body.appendChild(video);

        this.canvasEl = canvas;
        this.videoEl = video;
        this.canvasTimer = setInterval(drawPulse, 1000);
      }

      if (this.videoEl.paused) {
        await this.videoEl.play();
      }
      return !this.videoEl.paused;
    } catch {
      return false;
    }
  }

  stopVideoFallback() {
    if (this.canvasTimer) {
      clearInterval(this.canvasTimer);
      this.canvasTimer = null;
    }
    if (this.videoEl) {
      try {
        this.videoEl.pause();
        const stream = this.videoEl.srcObject;
        if (stream && stream.getTracks) {
          stream.getTracks().forEach((t) => t.stop());
        }
        this.videoEl.srcObject = null;
        if (this.videoEl.parentElement) this.videoEl.parentElement.removeChild(this.videoEl);
      } catch {
        // ignore cleanup error
      }
      this.videoEl = null;
      this.canvasEl = null;
    }
  }

  async release() {
    if (this.wakeLockSentinel) {
      try {
        await this.wakeLockSentinel.release();
      } catch {
        // ignore
      }
      this.wakeLockSentinel = null;
    }
    this.stopVideoFallback();
    this.setStatus('off');
  }
}
