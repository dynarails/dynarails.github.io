/* Runs simulations and analyses off the main thread. Streams the rows back as
 * {ws: [rows of each wheelset], body}, or with `summary` returns only the key
 * figures (parameter study), or with `analysis` calls that function of analysis.js. */
importScripts('strips.js', 'sim.js', 'analysis.js');
onmessage = e => {
  const { id, profiles, options, summary, analysis, args } = e.data;
  try {
    if (analysis) postMessage({ id, result: RailAnalysis[analysis](profiles, ...args) });
    else if (summary) postMessage({ id, summary: RailSim.simulateSummary(profiles, options) });
    else if (options.vehicle) RailSim.simulateVehicle(profiles, options, (r, info) => postMessage({ id, ...r, info }, [...r.ws.map(q => q.buffer), r.body.buffer]));
    else RailSim.simulate(profiles, options, (rows, info) => postMessage({ id, ws: [rows], info }, [rows.buffer]));
  } catch (err) {
    postMessage({ id, error: String(err && err.message || err) });
  }
};
