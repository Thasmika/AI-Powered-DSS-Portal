import { Controller, Get, Header, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { PrismaService } from '../database/prisma.service.js';
import type { ApiHealth, DatabaseHealth } from '@dss/shared';
import { Public } from '../common/decorators.js';

@Public()
@ApiTags('Health')
@Controller('health')
export class HealthController {
  private readonly logger = new Logger(HealthController.name);

  constructor(private readonly prisma: PrismaService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Check that the API is running' })
  live(): ApiHealth {
    return {
      status: 'ok',
      service: 'dss-api',
      time: new Date().toISOString(),
      uptimeSeconds: Math.round(process.uptime()),
    };
  }

  @Get('db')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Check that MySQL is reachable' })
  async database(): Promise<DatabaseHealth> {
    const startedAt = Date.now();
    try {
      await this.prisma.client.$queryRaw`SELECT 1`;
      return {
        status: 'ok',
        database: 'reachable',
        responseMs: Date.now() - startedAt,
      };
    } catch (error) {
      this.logger.error(
        'Database health check failed',
        error instanceof Error ? error.stack : String(error),
      );
      throw new ServiceUnavailableException({
        status: 'error',
        database: 'unreachable',
      });
    }
  }
}
