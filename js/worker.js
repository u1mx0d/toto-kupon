// Runs the calculation off the main thread so the screen never freezes.
import { summarise } from "./summary.js";

const ready = fetch(new URL("../data.json", import.meta.url)).then((r) => r.json());

onmessage = async ({ data: { id, week, budget, target, results, day, most } }) => {
  try {
    postMessage({ id, summary: summarise(await ready, week, budget, target, results, day, most) });
  } catch (error) {
    postMessage({ id, error: error.message });
  }
};
