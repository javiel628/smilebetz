import { useEffect, useRef, useState } from 'react';
import { Music, Volume2, VolumeX } from 'lucide-react';
import type { PublicGameSnapshot } from '../types';
import { soundFx } from '../utils/sound';

interface FlightCanvasProps {
  game: PublicGameSnapshot;
  mode: 'real' | 'demo';
}

const STAR_COORDS = [
  { x: 0.14, y: 0.18, r: 1.1 },
  { x: 0.27, y: 0.11, r: 1.5 },
  { x: 0.39, y: 0.24, r: 1.0 },
  { x: 0.52, y: 0.14, r: 1.4 },
  { x: 0.66, y: 0.22, r: 1.2 },
  { x: 0.78, y: 0.12, r: 1.6 },
  { x: 0.88, y: 0.28, r: 1.1 },
  { x: 0.21, y: 0.37, r: 1.3 },
  { x: 0.45, y: 0.35, r: 1.0 },
  { x: 0.71, y: 0.39, r: 1.3 },
  { x: 0.92, y: 0.16, r: 1.2 },
  { x: 0.58, y: 0.08, r: 1.5 },
];

export function FlightCanvas({ game, mode }: FlightCanvasProps) {
  const isDemo = mode === 'demo';
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const prevPhaseRef = useRef(game.phase);
  const lastCountdownSecRef = useRef<number | null>(null);
  const crashStartedAtRef = useRef<number | null>(null);
  const lastFlyPosRef = useRef<{ x: number; y: number; angle: number } | null>(null);
  const trailRef = useRef<Array<{ x: number; y: number; alpha: number }>>([]);

  const [muted, setMuted] = useState(soundFx.muted);
  const [musicMuted, setMusicMuted] = useState(soundFx.musicMuted);

  // Unlock browser Web Audio & start ambient music on first interaction
  useEffect(() => {
    soundFx.unlock(true);
    const unlockAudio = () => soundFx.unlock(true);
    window.addEventListener('pointerdown', unlockAudio, { passive: true });
    window.addEventListener('keydown', unlockAudio, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', unlockAudio);
      window.removeEventListener('keydown', unlockAudio);
    };
  }, []);

  // Sound cues & continuous engine hum pitch modulation
  useEffect(() => {
    const prev = prevPhaseRef.current;
    if (prev !== game.phase) {
      if (game.phase === 'FLYING') {
        lastCountdownSecRef.current = null;
        soundFx.playTakeoff();
      } else if (game.phase === 'CRASHED') {
        lastCountdownSecRef.current = null;
        soundFx.playCrash();
      } else if (game.phase === 'WAITING') {
        lastCountdownSecRef.current = null;
        soundFx.stopEngineHum();
      }
      prevPhaseRef.current = game.phase;
    }
  }, [game.phase]);

  // Pre-launch countdown radar ticks (3s, 2s, 1s)
  useEffect(() => {
    if (game.phase !== 'WAITING') return;
    const secLeft = Math.ceil(game.countdownMs / 1000);
    if (secLeft >= 1 && secLeft <= 3 && lastCountdownSecRef.current !== secLeft) {
      lastCountdownSecRef.current = secLeft;
      soundFx.playCountdownTick(secLeft === 1);
    }
  }, [game.phase, game.countdownMs]);

  useEffect(() => {
    if (game.phase === 'FLYING') {
      soundFx.updateEnginePitch(game.multiplier);
    }
  }, [game.phase, game.multiplier]);

  // Cleanup audio & music on unmount
  useEffect(() => {
    return () => {
      soundFx.stopEngineHum();
      soundFx.stopMusic();
    };
  }, []);

  // Track crash start for fly-away departure animation and contrail history
  useEffect(() => {
    if (game.phase === 'CRASHED') {
      crashStartedAtRef.current = Date.now();
    } else {
      crashStartedAtRef.current = null;
      if (game.phase === 'WAITING') {
        trailRef.current = [];
        lastFlyPosRef.current = null;
      }
    }
  }, [game.phase]);

  // 60fps Realistic Flight Canvas with Runway, Stratosphere Stars & 3D Jet
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;

    const drawRealisticJet = (
      x: number,
      y: number,
      angle: number,
      dpr: number,
      nowMs: number,
      boostFactor = 1
    ) => {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(angle);
      const scale = dpr * 1.18;
      ctx.scale(scale, scale);

      const halo = ctx.createRadialGradient(-24, 2, 2, -24, 2, 34);
      halo.addColorStop(0, isDemo ? 'rgba(245, 158, 11, 0.36)' : 'rgba(244, 63, 94, 0.36)');
      halo.addColorStop(0.5, 'rgba(245, 158, 11, 0.14)');
      halo.addColorStop(1, 'rgba(244, 63, 94, 0)');
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(-24, 2, 34, 0, Math.PI * 2);
      ctx.fill();

      const flicker = Math.sin(nowMs * 0.045) * 4 + Math.cos(nowMs * 0.08) * 2.5;
      const flameLen = (24 + flicker) * boostFactor;
      const outerFlame = ctx.createLinearGradient(-22 - flameLen, 2, -18, 2);
      outerFlame.addColorStop(0, 'rgba(244, 63, 94, 0)');
      outerFlame.addColorStop(0.45, 'rgba(249, 115, 22, 0.72)');
      outerFlame.addColorStop(0.85, 'rgba(251, 191, 36, 0.95)');
      outerFlame.addColorStop(1, '#FFFBEB');
      ctx.fillStyle = outerFlame;
      ctx.beginPath();
      ctx.moveTo(-19, -2.2);
      ctx.quadraticCurveTo(-22 - flameLen * 0.55, -4, -22 - flameLen, 2);
      ctx.quadraticCurveTo(-22 - flameLen * 0.55, 8, -19, 6.2);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = 'rgba(224, 242, 254, 0.92)';
      ctx.beginPath();
      ctx.moveTo(-19, 0.4);
      ctx.lineTo(-19 - flameLen * 0.42, 2);
      ctx.lineTo(-19, 3.6);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = '#334155';
      ctx.beginPath();
      ctx.moveTo(4, -3);
      ctx.lineTo(-10, -24);
      ctx.lineTo(-16, -23);
      ctx.lineTo(-7, -2);
      ctx.closePath();
      ctx.fill();

      const strobe = (Math.sin(nowMs * 0.012) + 1) * 0.5;
      ctx.fillStyle = `rgba(16, 185, 129, ${0.45 + strobe * 0.55})`;
      ctx.beginPath();
      ctx.arc(-13, -23.5, 1.8, 0, Math.PI * 2);
      ctx.fill();

      const tailGrad = ctx.createLinearGradient(-26, -18, -14, 0);
      tailGrad.addColorStop(0, isDemo ? '#92400E' : '#9F1239');
      tailGrad.addColorStop(1, isDemo ? '#F59E0B' : '#E11D48');
      ctx.fillStyle = tailGrad;
      ctx.beginPath();
      ctx.moveTo(-13, -2);
      ctx.lineTo(-24, -17);
      ctx.lineTo(-29, -16);
      ctx.lineTo(-22, -1);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.22)';
      ctx.lineWidth = 0.6;
      ctx.stroke();

      ctx.fillStyle = `rgba(251, 113, 133, ${0.4 + strobe * 0.6})`;
      ctx.beginPath();
      ctx.arc(-26.5, -16.5, 1.6, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#475569';
      ctx.beginPath();
      ctx.moveTo(-16, 2);
      ctx.lineTo(-26, 9);
      ctx.lineTo(-29, 8);
      ctx.lineTo(-22, 1);
      ctx.closePath();
      ctx.fill();

      const bodyGrad = ctx.createLinearGradient(0, -8, 0, 8);
      if (isDemo) {
        bodyGrad.addColorStop(0, '#FDE68A');
        bodyGrad.addColorStop(0.25, '#F59E0B');
        bodyGrad.addColorStop(0.6, '#B45309');
        bodyGrad.addColorStop(1, '#451A03');
      } else {
        bodyGrad.addColorStop(0, '#FDA4AF');
        bodyGrad.addColorStop(0.22, '#F43F5E');
        bodyGrad.addColorStop(0.55, '#BE123C');
        bodyGrad.addColorStop(1, '#4C0519');
      }
      ctx.fillStyle = bodyGrad;
      ctx.beginPath();
      ctx.moveTo(30, 1);
      ctx.quadraticCurveTo(22, -6.5, 6, -6.5);
      ctx.lineTo(-14, -4.5);
      ctx.lineTo(-22, -1.5);
      ctx.lineTo(-22, 4.5);
      ctx.lineTo(-12, 6.2);
      ctx.quadraticCurveTo(14, 7.2, 30, 1);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = '#1E293B';
      ctx.beginPath();
      ctx.moveTo(30, 1);
      ctx.quadraticCurveTo(25, -2.5, 22, -3);
      ctx.lineTo(22, 3.8);
      ctx.quadraticCurveTo(25, 3.2, 30, 1);
      ctx.closePath();
      ctx.fill();

      ctx.strokeStyle = 'rgba(248, 250, 252, 0.78)';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(18, 0.5);
      ctx.lineTo(-19, 1.5);
      ctx.stroke();

      const glassGrad = ctx.createLinearGradient(6, -6, 17, 0);
      glassGrad.addColorStop(0, '#E0F2FE');
      glassGrad.addColorStop(0.45, '#38BDF8');
      glassGrad.addColorStop(1, '#0F172A');
      ctx.fillStyle = glassGrad;
      ctx.beginPath();
      ctx.moveTo(19, -1.5);
      ctx.quadraticCurveTo(14, -6.2, 6, -5.2);
      ctx.lineTo(7, -1.2);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = 'rgba(224, 242, 254, 0.85)';
      for (let wIdx = 0; wIdx < 4; wIdx++) {
        ctx.beginPath();
        ctx.ellipse(2 - wIdx * 4.2, -1.3, 1.3, 1.0, 0, 0, Math.PI * 2);
        ctx.fill();
      }

      const engGrad = ctx.createLinearGradient(0, -1, 0, 6);
      engGrad.addColorStop(0, '#94A3B8');
      engGrad.addColorStop(0.5, '#334155');
      engGrad.addColorStop(1, '#0F172A');
      ctx.fillStyle = engGrad;
      ctx.beginPath();
      ctx.roundRect(-20, -0.5, 13, 5.5, 2);
      ctx.fill();

      const wingGrad = ctx.createLinearGradient(-4, 2, -14, 22);
      wingGrad.addColorStop(0, '#CBD5E1');
      wingGrad.addColorStop(0.4, '#64748B');
      wingGrad.addColorStop(1, '#1E293B');
      ctx.fillStyle = wingGrad;
      ctx.beginPath();
      ctx.moveTo(6, 3);
      ctx.lineTo(-9, 23);
      ctx.lineTo(-16, 22);
      ctx.lineTo(-6, 3.5);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.28)';
      ctx.lineWidth = 0.7;
      ctx.stroke();

      ctx.fillStyle = isDemo ? '#F59E0B' : '#E11D48';
      ctx.beginPath();
      ctx.moveTo(-9, 23);
      ctx.lineTo(-13, 25);
      ctx.lineTo(-16, 22);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = `rgba(244, 63, 94, ${0.5 + strobe * 0.5})`;
      ctx.beginPath();
      ctx.arc(-13, 24.2, 1.8, 0, Math.PI * 2);
      ctx.fill();

      ctx.restore();
    };

    const renderFrame = () => {
      const nowMs = Date.now();
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const targetW = Math.max(300, Math.floor(rect.width * dpr));
      const targetH = Math.max(240, Math.floor(rect.height * dpr));
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      const w = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, w, h);

      const isStratosphere = game.phase === 'FLYING' && game.multiplier >= 5;
      const isGoldenOrbit = game.phase === 'FLYING' && game.multiplier >= 10;

      const bgGrad = ctx.createRadialGradient(w * 0.25, h * 0.85, 10, w * 0.5, h * 0.35, w * 0.95);
      if (isGoldenOrbit) {
        bgGrad.addColorStop(0, 'rgba(245, 158, 11, 0.22)');
        bgGrad.addColorStop(0.5, 'rgba(30, 27, 75, 0.92)');
        bgGrad.addColorStop(1, '#05070D');
      } else if (isStratosphere) {
        bgGrad.addColorStop(0, 'rgba(56, 189, 248, 0.16)');
        bgGrad.addColorStop(0.5, 'rgba(17, 24, 39, 0.95)');
        bgGrad.addColorStop(1, '#060911');
      } else {
        bgGrad.addColorStop(
          0,
          game.phase === 'FLYING'
            ? isDemo
              ? 'rgba(245, 158, 11, 0.18)'
              : 'rgba(225, 29, 72, 0.18)'
            : game.phase === 'CRASHED'
              ? 'rgba(225, 29, 72, 0.08)'
              : 'rgba(30, 41, 59, 0.24)'
        );
        bgGrad.addColorStop(0.55, 'rgba(13, 18, 28, 0.96)');
        bgGrad.addColorStop(1, '#080B11');
      }
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, w, h);

      if (game.phase === 'FLYING' && game.multiplier >= 4) {
        const starAlphaBase = Math.min(0.75, (game.multiplier - 4) * 0.2);
        STAR_COORDS.forEach((s, idx) => {
          const twinkle = 0.55 + Math.sin(nowMs * 0.004 + idx) * 0.45;
          ctx.fillStyle = `rgba(248, 250, 252, ${starAlphaBase * twinkle})`;
          ctx.beginPath();
          ctx.arc(s.x * w, s.y * h, s.r * dpr, 0, Math.PI * 2);
          ctx.fill();
        });
      }

      const cloudShift = game.phase === 'FLYING' ? (game.elapsedMs * 0.04) % w : 0;
      ctx.fillStyle = 'rgba(148, 163, 184, 0.045)';
      for (let c = 0; c < 4; c++) {
        const cx = ((w * (0.22 + c * 0.28) - cloudShift + w * 2) % (w + 180 * dpr)) - 90 * dpr;
        const cy = h * (0.2 + (c % 3) * 0.22);
        ctx.beginPath();
        ctx.ellipse(cx, cy, 85 * dpr, 18 * dpr, 0, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.strokeStyle = 'rgba(255, 255, 255, 0.045)';
      ctx.lineWidth = 1 * dpr;
      const gridCols = 8;
      const gridRows = 5;
      for (let i = 1; i < gridCols; i++) {
        const x = (w / gridCols) * i;
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, h);
        ctx.stroke();
      }
      for (let j = 1; j < gridRows; j++) {
        const y = (h / gridRows) * j;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
      }

      const padL = 36 * dpr;
      const padB = 26 * dpr;

      const runwayOpacity =
        game.phase === 'WAITING'
          ? 1
          : game.phase === 'FLYING' && game.multiplier < 1.45
            ? Math.max(0, 1 - (game.multiplier - 1) / 0.45)
            : 0;
      if (runwayOpacity > 0.02) {
        ctx.save();
        ctx.globalAlpha = runwayOpacity;
        ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
        ctx.fillRect(padL, h - padB, w - padL - 18 * dpr, padB - 4 * dpr);

        const scroll = game.phase === 'FLYING' ? (game.elapsedMs * 0.25) % (42 * dpr) : 0;
        ctx.strokeStyle = 'rgba(226, 232, 240, 0.45)';
        ctx.lineWidth = 2 * dpr;
        ctx.setLineDash([18 * dpr, 24 * dpr]);
        ctx.lineDashOffset = scroll;
        ctx.beginPath();
        ctx.moveTo(padL + 8 * dpr, h - padB / 2 - 2 * dpr);
        ctx.lineTo(w - 24 * dpr, h - padB / 2 - 2 * dpr);
        ctx.stroke();
        ctx.setLineDash([]);

        for (let lx = padL + 16 * dpr; lx < w - 24 * dpr; lx += 56 * dpr) {
          const rx = lx - (scroll % (56 * dpr));
          if (rx > padL) {
            ctx.fillStyle = 'rgba(245, 158, 11, 0.7)';
            ctx.beginPath();
            ctx.arc(rx, h - padB + 2 * dpr, 1.8 * dpr, 0, Math.PI * 2);
            ctx.fill();
          }
        }
        ctx.restore();
      }

      ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
      ctx.beginPath();
      ctx.moveTo(padL, 18 * dpr);
      ctx.lineTo(padL, h - padB);
      ctx.lineTo(w - 18 * dpr, h - padB);
      ctx.stroke();

      ctx.fillStyle = 'rgba(148, 163, 184, 0.45)';
      ctx.font = `${10 * dpr}px "JetBrains Mono", monospace`;
      ctx.textAlign = 'right';
      ['10x', '5x', '2x'].forEach((lbl, idx) => {
        const ty = h - padB - (h - padB - 48 * dpr) * [0.92, 0.65, 0.3][idx];
        ctx.fillText(lbl, padL - 6 * dpr, ty + 3 * dpr);
      });

      if (game.phase === 'WAITING') {
        drawRealisticJet(padL + 36 * dpr, h - padB - 14 * dpr, -0.06, dpr, nowMs, 0.45);
      }

      if (game.phase === 'FLYING') {
        const elapsedSec = Math.max(0.05, game.elapsedMs / 1000);
        const progress = Math.min(1, elapsedSec / 12);
        const cruiseWaveY = Math.sin(elapsedSec * 2.4) * 5 * dpr * Math.min(1, elapsedSec / 3);
        const endX = padL + (w - padL - 62 * dpr) * Math.min(0.92, 0.14 + progress * 0.78);
        const altitudeNorm = Math.min(1, Math.log(Math.max(1, game.multiplier)) / Math.log(12));
        const endY =
          h -
          padB -
          (h - padB - 54 * dpr) * Math.max(0.09, Math.pow(altitudeNorm, 0.78)) +
          cruiseWaveY;

        const startX = padL;
        const startY = h - padB;
        const ctrlX = startX + (endX - startX) * 0.56;
        const ctrlY = startY - (startY - endY) * 0.15;

        const curveColor = isDemo || isGoldenOrbit ? '#F59E0B' : '#F43F5E';
        const areaGrad = ctx.createLinearGradient(0, endY, 0, startY);
        areaGrad.addColorStop(
          0,
          isDemo || isGoldenOrbit ? 'rgba(245, 158, 11, 0.34)' : 'rgba(225, 29, 72, 0.34)'
        );
        areaGrad.addColorStop(1, 'rgba(225, 29, 72, 0.02)');
        ctx.beginPath();
        ctx.moveTo(startX, startY);
        ctx.quadraticCurveTo(ctrlX, ctrlY, endX, endY);
        ctx.lineTo(endX, startY);
        ctx.closePath();
        ctx.fillStyle = areaGrad;
        ctx.fill();

        ctx.beginPath();
        ctx.moveTo(startX, startY);
        ctx.quadraticCurveTo(ctrlX, ctrlY, endX, endY);
        ctx.strokeStyle = curveColor;
        ctx.lineWidth = 3.2 * dpr;
        ctx.lineCap = 'round';
        ctx.stroke();

        const tangentX = 2 * (endX - ctrlX);
        const tangentY = 2 * (endY - ctrlY);
        const baseAngle = Math.atan2(tangentY, tangentX);
        const pitchBob = Math.sin(elapsedSec * 3.1) * 0.035;
        const angle = baseAngle + pitchBob;

        lastFlyPosRef.current = { x: endX, y: endY, angle };
        trailRef.current.push({
          x: endX - Math.cos(angle) * 20 * dpr,
          y: endY - Math.sin(angle) * 20 * dpr,
          alpha: 0.5,
        });
        if (trailRef.current.length > 24) trailRef.current.shift();

        trailRef.current.forEach((pt, idx) => {
          const fade = ((idx + 1) / trailRef.current.length) * 0.25;
          ctx.fillStyle = `rgba(248, 250, 252, ${fade})`;
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, (1.5 + (1 - idx / 24) * 3) * dpr, 0, Math.PI * 2);
          ctx.fill();
        });

        drawRealisticJet(endX, endY, angle, dpr, nowMs, 1.0);
      }

      if (game.phase === 'CRASHED' && lastFlyPosRef.current && crashStartedAtRef.current) {
        const sinceCrashSec = (nowMs - crashStartedAtRef.current) / 1000;
        if (sinceCrashSec < 1.1) {
          const flyDist = sinceCrashSec * sinceCrashSec * 900 * dpr + sinceCrashSec * 380 * dpr;
          const departAngle = lastFlyPosRef.current.angle - 0.18;
          const fx = lastFlyPosRef.current.x + Math.cos(departAngle) * flyDist;
          const fy = lastFlyPosRef.current.y + Math.sin(departAngle) * flyDist;
          drawRealisticJet(fx, fy, departAngle, dpr, nowMs, 1.45);
        }
      }

      rafId = requestAnimationFrame(renderFrame);
    };

    rafId = requestAnimationFrame(renderFrame);
    return () => cancelAnimationFrame(rafId);
  }, [game.phase, game.elapsedMs, game.multiplier, isDemo]);

  function toggleMute() {
    const nextMuted = !soundFx.muted;
    soundFx.setMuted(nextMuted);
    setMuted(nextMuted);
  }

  function toggleMusic() {
    const nextMusicMuted = !soundFx.musicMuted;
    soundFx.setMusicMuted(nextMusicMuted);
    setMusicMuted(nextMusicMuted);
  }

  return (
    <div
      className={`relative h-[300px] sm:h-[360px] w-full overflow-hidden rounded-xl border bg-[#0A0D14] ${
        isDemo ? 'border-amber-500/30' : 'border-white/[0.08]'
      }`}
    >
      <canvas ref={canvasRef} className="h-full w-full block" />

      {/* Subtle watermark on Demo stage */}
      {isDemo && (
        <div className="pointer-events-none absolute bottom-3 right-4 font-mono text-[11px] font-bold tracking-widest text-amber-400/50">
          DEMO PRACTICE · NO WITHDRAWAL
        </div>
      )}

      {/* Top-left Round Identifier & REAL / DEMO Indicator */}
      <div className="absolute left-4 top-3.5 flex items-center gap-2 text-xs text-slate-400">
        <span className="font-mono font-semibold text-slate-200">{game.roundCode}</span>
        <span
          className={`rounded-md border px-2 py-0.5 text-[10px] font-extrabold tracking-wider ${
            isDemo
              ? 'border-amber-400/50 bg-amber-500/20 text-amber-300'
              : 'border-emerald-400/50 bg-emerald-500/20 text-emerald-300'
          }`}
        >
          {isDemo ? 'DEMO' : 'REAL'}
        </span>
      </div>

      {/* Top-right Music & Sound Controls */}
      <div className="absolute right-4 top-3 flex items-center gap-2">
        <button
          type="button"
          onClick={toggleMusic}
          aria-label={musicMuted ? 'Turn music on' : 'Turn music off'}
          className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
            musicMuted
              ? 'border-white/10 bg-[#111622]/85 text-slate-400 hover:text-white'
              : 'border-amber-500/35 bg-[#111622]/85 text-amber-300 hover:text-white'
          }`}
        >
          <Music className="h-3.5 w-3.5" />
          <span>{musicMuted ? 'Music Off' : 'Music On'}</span>
        </button>
        <button
          type="button"
          onClick={toggleMute}
          aria-label={muted ? 'Unmute sound' : 'Mute sound'}
          className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
            muted
              ? 'border-white/10 bg-[#111622]/85 text-slate-400 hover:text-white'
              : 'border-emerald-500/35 bg-[#111622]/85 text-emerald-300 hover:text-white'
          }`}
        >
          {muted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
          <span>{muted ? 'SFX Off' : 'SFX On'}</span>
        </button>
      </div>

      {/* Center Multiplier HUD */}
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-4 text-center">
        {game.phase === 'WAITING' && (
          <div className="flex flex-col items-center">
            <div className="font-display text-xl sm:text-2xl font-bold text-slate-200">
              {isDemo ? 'Preparing Demo Flight' : 'Preparing Takeoff'}
            </div>
            <div className="mt-2 font-mono text-3xl sm:text-4xl font-bold text-white tabular-nums">
              {(game.countdownMs / 1000).toFixed(1)}s
            </div>
            <div className="mt-4 h-1.5 w-48 overflow-hidden rounded-full bg-white/10">
              <div
                className={`h-full transition-all duration-75 ${isDemo ? 'bg-amber-400' : 'bg-rose-500'}`}
                style={{ width: `${Math.max(4, Math.min(100, (game.countdownMs / 5500) * 100))}%` }}
              />
            </div>
            <p className="mt-2 text-xs text-slate-400">
              {isDemo
                ? `Place practice demo stakes for ${game.roundCode}`
                : `Place your stakes for ${game.roundCode}`}
            </p>
          </div>
        )}

        {game.phase === 'FLYING' && (
          <div className="flex flex-col items-center">
            <div className="font-mono text-5xl sm:text-7xl font-bold tracking-tight text-white tabular-nums drop-shadow-[0_4px_24px_rgba(225,29,72,0.35)]">
              {game.multiplier.toFixed(2)}x
            </div>
          </div>
        )}

        {game.phase === 'CRASHED' && (
          <div className="flex flex-col items-center">
            <span className="text-sm font-semibold tracking-wide text-rose-400">FLEW AWAY</span>
            <div className="mt-1 font-mono text-5xl sm:text-6xl font-bold text-rose-500 tabular-nums">
              {(game.lastCrashPoint ?? game.multiplier).toFixed(2)}x
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
