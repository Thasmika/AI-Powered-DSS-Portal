/**
 * Where the web app is served from (Vite `base`): '/' when it runs on its own,
 * '/m3/' when it runs as Module 3 of the DSS Portal (CT_BASE_PATH=/m3/ at build time).
 */
export const BASE_PATH = import.meta.env.BASE_URL;

/** Start of every API address: /api on its own, /m3/api inside the DSS Portal. */
export const API_BASE = `${BASE_PATH.replace(/\/$/, '')}/api`;

/** True when the app runs as Module 3 inside the EFL DSS Portal. */
export const IN_PORTAL = BASE_PATH !== '/';

/** The DSS Portal's own pages (hash addresses): home, and Module 3, which signs the person in here. */
export const PORTAL_HOME_URL = '/#/';
export const PORTAL_SIGN_IN_URL = '/#/m3';
