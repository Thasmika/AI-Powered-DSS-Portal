import { testDatabaseUrl, testFileStoreRoot } from './test-database.js';

// Runs in every test worker before the tests. Values already in process.env
// win over .env in the API's ConfigModule, so the API uses the test database.
process.env.DATABASE_URL = testDatabaseUrl();
process.env.APP_ENV = 'test';
process.env.FILE_STORE_ROOT = testFileStoreRoot;
