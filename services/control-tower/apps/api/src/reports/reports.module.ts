import { Module } from '@nestjs/common';
import { TasksModule } from '../tasks/tasks.module.js';
import { DashboardDataService } from './dashboard-data.service.js';
import { DashboardController } from './dashboard.controller.js';
import { DashboardService } from './dashboard.service.js';
import { ReportsController } from './reports.controller.js';
import { ReportsService } from './reports.service.js';

/** Dashboards, the 17 reports, their exports and the weekly PDF (Step 9). */
@Module({
  imports: [TasksModule],
  controllers: [DashboardController, ReportsController],
  providers: [DashboardDataService, DashboardService, ReportsService],
})
export class ReportsModule {}
