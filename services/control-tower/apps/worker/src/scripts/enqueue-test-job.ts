import { config } from 'dotenv';
import { createPrismaClient } from '@dss/db';
import { JOB_TYPES } from '@dss/shared';

config({ path: '../../.env', quiet: true });

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error('Missing required setting in .env: DATABASE_URL');
  process.exit(1);
}

const prisma = createPrismaClient(databaseUrl);
const shouldFail = process.argv.includes('--fail');

const job = await prisma.job.create({
  data: {
    type: JOB_TYPES.SYSTEM_PING,
    payload: { message: 'Hello from the test script', fail: shouldFail },
    maxAttempts: shouldFail ? 3 : 5,
  },
});

console.log(`Created job ${job.id} (type ${job.type}${shouldFail ? ', set to fail' : ''})`);
await prisma.$disconnect();
