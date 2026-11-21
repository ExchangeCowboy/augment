/* Procedural smoke in a rotating 3D field, projected onto a lightweight canvas.
 * No video generation, downloaded textures, face, or additional model required. */
class AugmentPresence {
  constructor(canvas, getState, getVoiceLevel) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.getState = getState;
    this.getVoiceLevel = getVoiceLevel;
    this.energy = 0;
    this.focus = 0;
    this.thought = 0;
    this.time = 0;
    this.last = 0;
    this.reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
    this.puff = document.createElement('canvas');
    this.puff.width = this.puff.height = 96;
    const brush = this.puff.getContext('2d');
    const glow = brush.createRadialGradient(48, 48, 0, 48, 48, 48);
    glow.addColorStop(0, 'rgba(136,205,239,.22)');
    glow.addColorStop(.28, 'rgba(98,160,206,.10)');
    glow.addColorStop(1, 'rgba(62,110,178,0)');
    brush.fillStyle = glow; brush.fillRect(0, 0, 96, 96);
    requestAnimationFrame(ms => this.draw(ms));
  }
  project(x, y, z, turn, scale, cx, cy) {
    const xx = x * Math.cos(turn) + z * Math.sin(turn);
    const zz = z * Math.cos(turn) - x * Math.sin(turn);
    const perspective = 3.8 / (3.8 + zz);
    return [cx + xx * scale * perspective, cy + y * scale * perspective, perspective];
  }
  profile(u) {
    const shape = [[0,0],[.04,.07],[.08,.09],[.13,.23],[.22,.37],[.31,.27],[.36,.12],
      [.40,.13],[.43,.32],[.48,.20],[.55,.15],[.65,.21],[.76,.34],[.83,.48],[.89,.65],[.94,.58],[1,0]];
    for (let i = 1; i < shape.length; i++) if (u <= shape[i][0]) {
      const [a, ra] = shape[i - 1], [b, rb] = shape[i];
      return ra + (rb - ra) * (.5 - .5 * Math.cos((u - a) / (b - a) * Math.PI));
    }
    return 0;
  }
  draw(ms) {
    requestAnimationFrame(next => this.draw(next));
    const delta = Math.min(.05, (ms - (this.last || ms)) / 1000);
    if (ms - this.last < 32) return; // 30 fps is enough for drifting smoke.
    this.last = ms;
    if (document.hidden || this.canvas.closest('.closed')) return;
    const state = this.getState();
    const smoothing = 1 - Math.exp(-delta * 9);
    this.energy += (this.getVoiceLevel() - this.energy) * smoothing;
    this.focus += ((state === 'listening' ? 1 : 0) - this.focus) * smoothing;
    this.thought += ((state === 'thinking' ? 1 : 0) - this.thought) * smoothing;
    this.time += delta * (this.reducedMotion.matches ? .16 : 1);
    const t = this.time, ctx = this.ctx;
    const box = this.canvas.getBoundingClientRect(), dpr = Math.min(devicePixelRatio || 1, 2);
    const width = Math.round(box.width * dpr), height = Math.round(box.height * dpr);
    if (!width || !height) return;
    if (this.canvas.width !== width || this.canvas.height !== height) { this.canvas.width = width; this.canvas.height = height; }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const w = box.width, h = box.height, cx = w * .5, cy = h * .50;
    ctx.clearRect(0, 0, w, h);
    const breath = Math.sin(t * .65) * .035;
    const scale = Math.min(w * .47, h * .36) * (1 + breath + this.energy * .08 - this.focus * .04);
    const turn = Math.sin(t * .12) * .20;
    // Feathered contrast on bright desktops, without a rectangular panel.
    const shade = ctx.createRadialGradient(cx, cy, 0, cx, cy, scale * 1.55);
    shade.addColorStop(0, 'rgba(4,10,20,.65)'); shade.addColorStop(.65, 'rgba(4,10,20,.32)'); shade.addColorStop(1, 'rgba(4,10,20,0)');
    ctx.fillStyle = shade; ctx.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'lighter';
    // An almost invisible halo gives the vapor depth without a solid orb.
    const halo = ctx.createRadialGradient(cx, cy, 0, cx, cy, scale * 2.1);
    halo.addColorStop(0, `rgba(79,149,199,${.05 + this.energy * .07})`);
    halo.addColorStop(.55, 'rgba(81,102,170,.025)'); halo.addColorStop(1, 'rgba(20,35,70,0)');
    ctx.fillStyle = halo; ctx.fillRect(0, 0, w, h);
    const strands = [];
    for (let ribbon = 0; ribbon < 66; ribbon++) {
      const seed = ribbon * 2.399963, points = [];
      const gold = ribbon === 9 || ribbon === 41;
      const stray = ribbon >= 54;
      let depth = 0;
      for (let step = 0; step < 68; step++) {
        const u = step / 67, y = (u - .5) * (2.48 + (stray ? .28 * Math.sin(seed) : .035 * Math.sin(seed)));
        const envelope = Math.pow(Math.max(0, Math.sin(u * Math.PI)), .7);
        const curl = seed + u * (6.8 + this.thought * 2) - t * (gold ? 1.7 : .18 + this.thought * .16);
        const turbulence = Math.sin(u * 15 + seed * .8 + t * .31) * .028 + Math.sin(u * 31 - seed + t * .24) * .018;
        const radius = this.profile(u) * (.78 + .22 * Math.sin(seed * 1.7) ** 2) + turbulence * envelope + (stray ? .20 * envelope : 0);
        const drift = Math.sin(u * 7.5 + t * .22) * (stray ? .16 : .025);
        const x = Math.cos(curl) * radius + drift;
        const z = Math.sin(curl) * radius;
        const p = this.project(x, y, z, turn, scale, cx, cy);
        // A broken diagonal in the mitre suggests the chess augment without a solid surface.
        p[3] = !stray && u > .12 && u < .32 && Math.abs(x - (y + .92) * .75) < .04 && z < .15;
        depth += z; points.push(p);
      }
      strands.push({ points, depth: depth / 68, seed, ribbon, gold, stray });
    }
    strands.sort((a, b) => b.depth - a.depth);
    // Soft volumes between strands prevent the effect reading as a wire mesh.
    for (let i = 0; i < 28; i++) {
      const u = i / 27, angle = i * 2.4 - t * .22;
      const p = this.project(Math.sin(angle) * this.profile(u) * .7,
        (u - .5) * 2.4, Math.cos(angle) * this.profile(u) * .7, turn, scale, cx, cy);
      const radius = scale * (.12 + this.profile(u) * .42) * p[2];
      ctx.globalAlpha = .6 + this.energy * .25;
      ctx.drawImage(this.puff, p[0] - radius, p[1] - radius, radius * 2, radius * 2);
    }
    ctx.globalAlpha = 1;
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    for (const strand of strands) {
      const { points, depth, seed, ribbon, gold, stray } = strand;
      const violet = ribbon % 7 === 0;
      const rgb = gold ? '255,204,113' : violet ? '158,141,238' : ribbon % 3 === 0 ? '195,224,236' : '105,202,230';
      const alpha = (.043 + (1 - depth) * .022) * (1 + this.energy * .7 + this.focus * .2) * (stray ? .45 : 1);
      const fade = ctx.createLinearGradient(points[0][0], points[0][1], points[67][0], points[67][1]);
      fade.addColorStop(0, `rgba(${rgb},0)`); fade.addColorStop(.2, `rgba(${rgb},${alpha * .8})`);
      fade.addColorStop(.5, `rgba(${rgb},${alpha})`); fade.addColorStop(.8, `rgba(${rgb},${alpha * .8})`); fade.addColorStop(1, `rgba(${rgb},0)`);
      ctx.beginPath(); let broken = true;
      points.forEach(p => { if (p[3]) { broken = true; return; } if (broken) ctx.moveTo(p[0], p[1]); else ctx.lineTo(p[0], p[1]); broken = false; });
      ctx.strokeStyle = fade; ctx.globalAlpha = gold ? 0 : .32; ctx.lineWidth = 5.5; ctx.stroke();
      ctx.globalAlpha = gold ? 0 : 1; ctx.lineWidth = 1.3; ctx.stroke(); ctx.globalAlpha = 1;
      // A moving highlight rolls along each translucent fold.
      const at = Math.floor(((t * (gold ? .48 : .045) + seed * .07) % 1) * 51) + 8;
      ctx.beginPath();
      for (let i = at - 5; i <= at + 5 && i < points.length; i++) {
        const p = points[i]; if (i === at - 5) ctx.moveTo(p[0], p[1]); else ctx.lineTo(p[0], p[1]);
      }
      ctx.strokeStyle = `rgba(${rgb},${alpha * (gold ? 7 : 1.4) * Math.sin(at / 67 * Math.PI) ** 2})`; ctx.lineWidth = gold ? 1.15 : .65; ctx.stroke();
    }
    // Sparse motes trace the outside of the presence; no eyes or facial geometry.
    for (let i = 0; i < 42; i++) {
      const phase = i * 2.39996, rise = ((i * .137 + t * .032) % 1);
      const p = this.project(Math.cos(phase + t * .08) * (.7 + .3 * Math.sin(i)),
        (rise - .5) * 2.8, Math.sin(phase + t * .08) * .7, turn, scale, cx, cy);
      ctx.fillStyle = `rgba(173,215,239,${Math.sin(rise * Math.PI) * (.13 + this.energy * .1)})`;
      ctx.beginPath(); ctx.arc(p[0], p[1], .5 * p[2], 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalCompositeOperation = 'source-over';
  }
}
window.AugmentPresence = AugmentPresence;
