-- CreateIndex
CREATE INDEX `stage_tasks_status_completedAt_idx` ON `stage_tasks`(`status`, `completedAt`);

-- CreateIndex
CREATE INDEX `stage_tasks_stageNo_completedAt_idx` ON `stage_tasks`(`stageNo`, `completedAt`);

-- CreateIndex
CREATE INDEX `workflows_startedAt_idx` ON `workflows`(`startedAt`);

-- CreateIndex
CREATE INDEX `workflows_completedAt_idx` ON `workflows`(`completedAt`);
