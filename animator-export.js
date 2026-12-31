/* DYNARAIL Animator: saves the panels as MP4, GIF or PNG at 1920 x 1080. Every frame is drawn on its own, so the frame rate is exact. */
const AnimatorExport = (() => {
  const W = 1920, H = 1080, K = 4 / 3, P = AnimatorPanels; // K: canvas pixels per drawing unit
  const pause = () => new Promise(r => setTimeout(r));

  /** One full frame: a heading and every panel that is on. */
  function compose(g, ctx, scene, on, heading) {
    const { color } = ctx, w = W / K, h = H / K; g.setTransform(K, 0, 0, K, 0, 0); g.fillStyle = color.bg; g.fillRect(0, 0, w, h);
    P.text(g, heading[0], 12, 23, { color: color.ink, size: 16, weight: 600 }); P.text(g, heading[1], w - 12, 23, { color: color.soft, size: 13, align: 'right' });
    const boxes = P.layout(on, w - 20, h - 44); for (const [id, b] of Object.entries(boxes)) {
      const x = b.x + 10, y = b.y + 34; g.fillStyle = color.panel; g.fillRect(x, y, b.w, b.h); g.strokeStyle = color.line; g.lineWidth = 1; g.setLineDash([]); g.strokeRect(x, y, b.w, b.h); P.text(g, `${id}  ${ctx.titles[id]}`, x + 10, y + 18, { color: color.ink, size: 14, weight: 600 });
      const top = 26, bw = b.w - 2, bh = b.h - top - 1; g.save(); g.translate(x + 1, y + top); g.beginPath(); g.rect(0, 0, bw, bh); g.clip();
      if (id === 'p1') { if (scene) { scene.resize(bw, bh, K); scene.draw(ctx.frame, ctx.ui); g.drawImage(scene.canvas, 0, 0, bw, bh); } P.readout(g, bw, bh, ctx); } else P.draw[id](g, bw, bh, ctx);
      g.restore();
    }
  }

  async function videoSink(canvas, fps) {
    if (!window.VideoEncoder) throw new Error('This browser cannot write MP4. Use a current Chrome, Edge, Safari or Firefox, or choose GIF.');
    if (!window.Mp4Muxer) await new Promise((ok, no) => { const s = document.createElement('script'); s.src = 'mp4-muxer.js'; s.onload = ok; s.onerror = () => no(new Error('The MP4 writer did not load. Reload the page and try again.')); document.head.append(s); });
    let use = null; for (const [codec, track] of [['avc1.640033', 'avc'], ['avc1.4d0033', 'avc'], ['avc1.42e033', 'avc'], ['vp09.00.51.08', 'vp9'], ['av01.0.12M.08', 'av1']]) { const config = { codec, width: W, height: H, bitrate: 12e6, framerate: fps, ...(track === 'avc' ? { avc: { format: 'avc' } } : {}) }; try { if ((await VideoEncoder.isConfigSupported(config)).supported) { use = { config, track }; break; } } catch (e) { /* try the next */ } }
    if (!use) throw new Error('This browser has no video encoder for 1920 × 1080. Choose GIF, or try another browser.');
    const target = new Mp4Muxer.ArrayBufferTarget(), muxer = new Mp4Muxer.Muxer({ target, video: { codec: use.track, width: W, height: H, frameRate: fps }, fastStart: 'in-memory' }); let bad = null;
    const enc = new VideoEncoder({ output: (c, m) => muxer.addVideoChunk(c, m), error: e => { bad = e; } }); enc.configure(use.config);
    return {
      codec: use.config.codec, async add(i) { if (bad) throw bad; const f = new VideoFrame(canvas, { timestamp: Math.round(i * 1e6 / fps), duration: Math.round(1e6 / fps) }); enc.encode(f, { keyFrame: i % (2 * fps) === 0 }); f.close(); while (enc.encodeQueueSize > 6) await pause(); },
      async end() { await enc.flush(); if (bad) throw bad; muxer.finalize(); enc.close(); return new Blob([target.buffer], { type: 'video/mp4' }); }, stop() { try { enc.close(); } catch (e) { /* closed already */ } },
    };
  }
  async function gifSink(g, fps) {
    const { GIFEncoder, quantize, applyPalette } = await import('./gifenc.esm.js'), gif = GIFEncoder(); let before = null, shown = 0;
    return {
      codec: 'gif', async add(i) {
        const data = g.getImageData(0, 0, W, H).data, now = new Uint32Array(data.buffer), palette = quantize(sample(now), 255, { format: 'rgb565' }), index = applyPalette(data, palette, 'rgb565');
        while (palette.length < 256) palette.push([0, 0, 0]); if (before) for (let k = 0; k < now.length; k++) if (now[k] === before[k]) index[k] = 255; // unchanged pixels stay
        const end = Math.round((i + 1) * 100 / fps), delay = (end - shown) * 10; shown = end; // GIF counts in hundredths of a second
        gif.writeFrame(index, W, H, { palette, delay, transparent: !!before, transparentIndex: 255, dispose: before ? 1 : 0, repeat: 0 }); before = now.slice(); await pause();
      },
      async end() { gif.finish(); return new Blob([gif.bytes()], { type: 'image/gif' }); }, stop() {},
    };
  }
  /** Every ninth pixel, enough to choose the colours. */
  function sample(px) { const o = new Uint32Array(Math.ceil(px.length / 9)); for (let i = 0, j = 0; i < px.length; i += 9) o[j++] = px[i]; return new Uint8Array(o.buffer); }

  /** times: run time of each frame. step(t) -> [ctx, heading]. Returns {blob, codec} or null when cancelled. */
  async function film({ type, fps, times, step, scene, on, progress, cancelled }) {
    const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H; const g = canvas.getContext('2d', { willReadFrequently: type === 'gif' });
    if (type === 'png') { const [ctx, head] = step(times[0]); compose(g, ctx, scene, on, head); return { blob: await new Promise(r => canvas.toBlob(r, 'image/png')), codec: 'png' }; }
    const sink = await (type === 'gif' ? gifSink(g, fps) : videoSink(canvas, fps));
    for (let i = 0; i < times.length; i++) { if (cancelled()) { sink.stop(); return null; } const [ctx, head] = step(times[i]); compose(g, ctx, scene, on, head); await sink.add(i); progress((i + 1) / times.length); if (i % 4 === 0) await pause(); }
    return { blob: await sink.end(), codec: sink.codec };
  }
  return { film, W, H };
})();
