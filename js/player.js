// YouTube IFrame player wrapper
let apiPromise = null;
function loadAPI() {
  if (window.YT?.Player) return Promise.resolve();
  apiPromise ??= new Promise((resolve) => {
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => { prev?.(); resolve(); };
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    document.head.appendChild(s);
  });
  return apiPromise;
}

export class Player {
  constructor(el, videoId, { onTime, onState } = {}) {
    this.el = el; this.videoId = videoId;
    this.onTime = onTime; this.onState = onState;
    this.ready = false; this.playing = false; this.dead = false;
    this.init();
  }
  async init() {
    await loadAPI();
    if (this.dead) return;
    this.yt = new YT.Player(this.el, {
      videoId: this.videoId,
      playerVars: { rel: 0, playsinline: 1, modestbranding: 1 },
      events: {
        onReady: () => { this.ready = true; this.onState?.(this); },
        onStateChange: (e) => {
          this.playing = e.data === YT.PlayerState.PLAYING;
          this.onState?.(this);
        },
      },
    });
    // อัปเดตทุกเฟรม (~60 ครั้ง/วินาที) ให้ไฮไลต์ตรงจังหวะ
    const loop = () => {
      if (this.dead) return;
      if (this.ready && this.yt?.getCurrentTime) this.onTime?.(this.yt.getCurrentTime() || 0, this);
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }
  get time() { return this.ready ? this.yt.getCurrentTime() || 0 : 0; }
  // เวลาในเพลง ณ จังหวะที่นิ้วกดจริง (ใช้ timeStamp ของ event ไม่ใช่เวลาที่โค้ดเริ่มทำงาน)
  timeAt(ts) {
    if (!this.ready) return 0;
    const lag = ts != null ? Math.max(0, performance.now() - ts) / 1000 : 0;
    const rate = this.playing ? this.yt.getPlaybackRate() || 1 : 0;
    return Math.max(0, this.time - lag * rate);
  }
  get duration() { return this.ready ? this.yt.getDuration() || 0 : 0; }
  play() { this.ready && this.yt.playVideo(); }
  pause() { this.ready && this.yt.pauseVideo(); }
  toggle() { this.playing ? this.pause() : this.play(); }
  seek(t, play = false) { if (!this.ready) return; this.yt.seekTo(Math.max(0, t), true); if (play) this.play(); }
  nudge(d) { this.seek(this.time + d); }
  setRate(r) { this.ready && this.yt.setPlaybackRate(r); }
  destroy() {
    this.dead = true;
    cancelAnimationFrame(this.raf);
    try { this.yt?.destroy(); } catch {}
  }
}
