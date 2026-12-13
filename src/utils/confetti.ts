// Lightweight celebratory burst on canvas (~900ms, non-blocking, respects reduced-motion)

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  alpha: number;
  rotation: number;
  vr: number;
}

const COLORS = ['#2563EB', '#059669', '#0EA5E9', '#F59E0B', '#38BDF8'];

export function triggerCelebrationBurst(): void {
  if (typeof window === 'undefined') return;
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
    return;
  }

  const canvas = document.createElement('canvas');
  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;
  canvas.style.position = 'fixed';
  canvas.style.inset = '0';
  canvas.style.width = '100%';
  canvas.style.height = '100%';
  canvas.style.pointerEvents = 'none';
  canvas.style.zIndex = '60';
  document.body.appendChild(canvas);

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    canvas.remove();
    return;
  }

  const originX = canvas.width * 0.5;
  const originY = canvas.height * 0.36;
  const particles: Particle[] = Array.from({ length: 44 }, (_, i) => {
    const angle = (Math.PI * 2 * i) / 44 + (Math.random() - 0.5) * 0.3;
    const speed = 4 + Math.random() * 6.5;
    return {
      x: originX,
      y: originY,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 3.5,
      size: 5 + Math.random() * 5,
      color: COLORS[i % COLORS.length],
      alpha: 1,
      rotation: Math.random() * Math.PI * 2,
      vr: (Math.random() - 0.5) * 0.25,
    };
  });

  const startTime = performance.now();
  const duration = 900;

  function tick(now: number) {
    const elapsed = now - startTime;
    const progress = elapsed / duration;
    if (progress >= 1 || !ctx) {
      canvas.remove();
      return;
    }

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    for (const p of particles) {
      p.x += p.vx;
      p.y += p.vy;
      p.vy += 0.22; // gravity
      p.vx *= 0.985;
      p.rotation += p.vr;
      p.alpha = Math.max(0, 1 - Math.pow(progress, 1.5));

      ctx.save();
      ctx.globalAlpha = p.alpha;
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rotation);
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * 0.6);
      ctx.restore();
    }

    requestAnimationFrame(tick);
  }

  requestAnimationFrame(tick);
}
