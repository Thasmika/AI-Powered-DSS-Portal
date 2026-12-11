import { Controller, Get, Param, ParseIntPipe, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type ClientDashboardView,
  type HomeQuery,
  homeQuerySchema,
  type HomeView,
  MODULE_KEYS,
  PERMISSIONS,
  type SopDashboardQuery,
  sopDashboardQuerySchema,
  type SopDashboardView,
  type WarehouseDashboardView,
} from '@dss/shared';
import { type Caller, CurrentCaller, ForModule, RequirePermissions } from '../common/decorators.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { DashboardService } from './dashboard.service.js';

/** The DSS home (BRS 4) and the SOP dashboard pages (BRS 5.6), within the caller's scope. */
@ApiTags('Dashboards')
@Controller('dashboard')
export class DashboardController {
  constructor(private readonly dashboards: DashboardService) {}

  @Get('home')
  @ApiOperation({ summary: 'KPI tiles, warehouses, teams, alerts, my tasks and module health' })
  home(
    @CurrentCaller() caller: Caller,
    @Query(new ZodValidationPipe(homeQuerySchema)) query: HomeQuery,
  ): Promise<HomeView> {
    return this.dashboards.home(caller, query);
  }

  @Get('sop')
  @ForModule(MODULE_KEYS.SOP)
  @RequirePermissions(PERMISSIONS.SOPS_VIEW)
  @ApiOperation({
    summary: 'SOP overview: tiles, pipeline, heatmap, workload, register [sops.view]',
  })
  sop(
    @CurrentCaller() caller: Caller,
    @Query(new ZodValidationPipe(sopDashboardQuerySchema)) query: SopDashboardQuery,
  ): Promise<SopDashboardView> {
    return this.dashboards.sop(caller, query);
  }

  @Get('warehouses/:id')
  @ForModule(MODULE_KEYS.SOP)
  @RequirePermissions(PERMISSIONS.SOPS_VIEW)
  @ApiOperation({
    summary: 'One warehouse: KPIs, clients with SOP status, acknowledgements [sops.view]',
  })
  warehouse(
    @CurrentCaller() caller: Caller,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<WarehouseDashboardView> {
    return this.dashboards.warehouse(caller, id);
  }

  @Get('clients/:id')
  @ForModule(MODULE_KEYS.SOP)
  @RequirePermissions(PERMISSIONS.SOPS_VIEW)
  @ApiOperation({
    summary: 'One client: SOPs, Active and Obsolete versions, addendum, history [sops.view]',
  })
  client(
    @CurrentCaller() caller: Caller,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<ClientDashboardView> {
    return this.dashboards.client(caller, id);
  }
}
