/* Reads a *.out file off the main thread: {file, name} -> {progress} ... {out} or {error}. */
importScripts('animator-core.js');
onmessage = async e => {
  let shown = 0;
  try {
    const out = await AnimatorCore.readOut(e.data.file, e.data.name, p => { if (p - shown > 0.02) postMessage({ progress: shown = p }); });
    postMessage({ out }, out.blocks.map(b => b.buffer));
  } catch (err) { postMessage({ error: String(err && err.message || err) }); }
};
