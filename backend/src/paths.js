/**
 * The one place that decides where the portal keeps its data.
 * Default: backend/data (in Docker this folder is the persistent `dss-data` volume).
 * Override with DATA_DIR in backend/.env.
 *
 * Every module MUST save its files through dataPath(); anything written elsewhere
 * is lost when the Docker container is rebuilt.
 *   dataPath('reports.json')            -> <data>/reports.json
 *   dataPath('m3', 'forecasts.json')    -> <data>/m3/forecasts.json   (new modules: own sub-folder)
 */
const path = require('path');

const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, '..', 'data'));

const dataPath = (...parts) => path.join(DATA_DIR, ...parts);

module.exports = { DATA_DIR, dataPath };
