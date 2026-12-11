import { z } from 'zod';

/** The JSON schema Swagger shows for a request body, made from the shared zod schema. */
export const bodySchema = (schema: z.ZodType) => z.toJSONSchema(schema, { io: 'input' }) as object;
