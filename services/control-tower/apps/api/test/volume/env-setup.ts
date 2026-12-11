import { volumeDatabaseUrl, volumeFileStoreRoot } from './volume-database.js';

process.env.DATABASE_URL = volumeDatabaseUrl();
process.env.APP_ENV = 'test';
process.env.FILE_STORE_ROOT = volumeFileStoreRoot;
