-- AlterTable
ALTER TABLE `sop_versions` MODIFY `documentStatus` ENUM('DRAFT', 'IN_APPROVAL', 'ACTIVE', 'OBSOLETE', 'CANCELLED') NOT NULL DEFAULT 'DRAFT';

-- AlterTable
ALTER TABLE `stored_files` ADD COLUMN `stageTaskId` INTEGER NULL;

-- AlterTable
ALTER TABLE `work_items` ADD COLUMN `assigneeUserId` INTEGER NULL,
    ADD COLUMN `clientId` INTEGER NULL,
    ADD COLUMN `teamKey` VARCHAR(10) NULL,
    ADD COLUMN `warehouseId` INTEGER NULL;

-- CreateTable
CREATE TABLE `workflow_definitions` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `key` VARCHAR(30) NOT NULL,
    `name` VARCHAR(100) NOT NULL,
    `moduleId` INTEGER NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `updatedById` INTEGER NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `workflow_definitions_key_key`(`key`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `stage_definitions` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `definitionId` INTEGER NOT NULL,
    `stageNo` INTEGER NOT NULL,
    `key` VARCHAR(40) NOT NULL,
    `name` VARCHAR(100) NOT NULL,
    `teamKey` ENUM('DSS', 'MBD', 'OPS') NOT NULL,
    `slaDays` INTEGER NOT NULL,
    `evidence` VARCHAR(500) NOT NULL,
    `applies` BOOLEAN NOT NULL DEFAULT true,
    `allowReturn` BOOLEAN NOT NULL DEFAULT false,

    UNIQUE INDEX `stage_definitions_definitionId_stageNo_key`(`definitionId`, `stageNo`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `workflows` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `sopId` INTEGER NOT NULL,
    `versionId` INTEGER NOT NULL,
    `definitionId` INTEGER NOT NULL,
    `snapshot` JSON NOT NULL,
    `status` ENUM('IN_PROGRESS', 'COMPLETED', 'CANCELLED') NOT NULL DEFAULT 'IN_PROGRESS',
    `runningKey` INTEGER NULL,
    `currentStageNo` INTEGER NULL,
    `draftNo` INTEGER NOT NULL,
    `published` BOOLEAN NOT NULL DEFAULT false,
    `cancelRequestedAt` DATETIME(3) NULL,
    `cancelRequestedById` INTEGER NULL,
    `cancelReason` VARCHAR(1000) NULL,
    `rowVersion` INTEGER NOT NULL DEFAULT 0,
    `workItemId` INTEGER NOT NULL,
    `startedById` INTEGER NOT NULL,
    `startedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `completedAt` DATETIME(3) NULL,
    `cancelledAt` DATETIME(3) NULL,
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `workflows_versionId_key`(`versionId`),
    UNIQUE INDEX `workflows_runningKey_key`(`runningKey`),
    UNIQUE INDEX `workflows_workItemId_key`(`workItemId`),
    INDEX `workflows_sopId_idx`(`sopId`),
    INDEX `workflows_status_idx`(`status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `stage_tasks` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `workflowId` INTEGER NOT NULL,
    `stageNo` INTEGER NOT NULL,
    `draftNo` INTEGER NOT NULL,
    `teamKey` ENUM('DSS', 'MBD', 'OPS') NOT NULL,
    `assigneeUserId` INTEGER NULL,
    `status` ENUM('NOT_STARTED', 'IN_PROGRESS', 'AWAITING_INPUT', 'REWORK_REQUIRED', 'ON_HOLD', 'COMPLETED', 'CANCELLED', 'SKIPPED') NOT NULL,
    `startedAt` DATETIME(3) NULL,
    `dueAt` DATETIME(3) NULL,
    `completedAt` DATETIME(3) NULL,
    `completedById` INTEGER NULL,
    `outcome` VARCHAR(40) NULL,
    `comment` TEXT NULL,
    `statusChangedAt` DATETIME(3) NULL,
    `holdSeconds` INTEGER NOT NULL DEFAULT 0,
    `awaitingSeconds` INTEGER NOT NULL DEFAULT 0,
    `pausedRemainingSeconds` INTEGER NULL,
    `statusBeforeHold` ENUM('NOT_STARTED', 'IN_PROGRESS', 'AWAITING_INPUT', 'REWORK_REQUIRED', 'ON_HOLD', 'COMPLETED', 'CANCELLED', 'SKIPPED') NULL,
    `rowVersion` INTEGER NOT NULL DEFAULT 0,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `stage_tasks_assigneeUserId_status_idx`(`assigneeUserId`, `status`),
    INDEX `stage_tasks_status_dueAt_idx`(`status`, `dueAt`),
    UNIQUE INDEX `stage_tasks_workflowId_stageNo_draftNo_key`(`workflowId`, `stageNo`, `draftNo`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `stage_intervals` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `stageTaskId` INTEGER NOT NULL,
    `kind` ENUM('HOLD', 'AWAITING') NOT NULL,
    `startedAt` DATETIME(3) NOT NULL,
    `endedAt` DATETIME(3) NULL,
    `reason` VARCHAR(1000) NULL,
    `startedById` INTEGER NOT NULL,
    `endedById` INTEGER NULL,

    INDEX `stage_intervals_stageTaskId_kind_idx`(`stageTaskId`, `kind`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `stage_events` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `workflowId` INTEGER NOT NULL,
    `stageTaskId` INTEGER NULL,
    `stageNo` INTEGER NULL,
    `draftNo` INTEGER NOT NULL,
    `action` VARCHAR(30) NOT NULL,
    `fromStatus` ENUM('NOT_STARTED', 'IN_PROGRESS', 'AWAITING_INPUT', 'REWORK_REQUIRED', 'ON_HOLD', 'COMPLETED', 'CANCELLED', 'SKIPPED') NULL,
    `toStatus` ENUM('NOT_STARTED', 'IN_PROGRESS', 'AWAITING_INPUT', 'REWORK_REQUIRED', 'ON_HOLD', 'COMPLETED', 'CANCELLED', 'SKIPPED') NULL,
    `outcome` VARCHAR(40) NULL,
    `reason` TEXT NULL,
    `actorUserId` INTEGER NULL,
    `occurredAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `stage_events_workflowId_occurredAt_idx`(`workflowId`, `occurredAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE INDEX `stored_files_stageTaskId_idx` ON `stored_files`(`stageTaskId`);

-- CreateIndex
CREATE INDEX `work_items_assigneeUserId_status_idx` ON `work_items`(`assigneeUserId`, `status`);

-- CreateIndex
CREATE INDEX `work_items_teamKey_status_idx` ON `work_items`(`teamKey`, `status`);

-- CreateIndex
CREATE INDEX `work_items_warehouseId_idx` ON `work_items`(`warehouseId`);

-- CreateIndex
CREATE INDEX `work_items_clientId_idx` ON `work_items`(`clientId`);

-- AddForeignKey
ALTER TABLE `work_items` ADD CONSTRAINT `work_items_warehouseId_fkey` FOREIGN KEY (`warehouseId`) REFERENCES `warehouses`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `work_items` ADD CONSTRAINT `work_items_clientId_fkey` FOREIGN KEY (`clientId`) REFERENCES `clients`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `work_items` ADD CONSTRAINT `work_items_assigneeUserId_fkey` FOREIGN KEY (`assigneeUserId`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `stored_files` ADD CONSTRAINT `stored_files_stageTaskId_fkey` FOREIGN KEY (`stageTaskId`) REFERENCES `stage_tasks`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `workflow_definitions` ADD CONSTRAINT `workflow_definitions_moduleId_fkey` FOREIGN KEY (`moduleId`) REFERENCES `modules`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `workflow_definitions` ADD CONSTRAINT `workflow_definitions_updatedById_fkey` FOREIGN KEY (`updatedById`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `stage_definitions` ADD CONSTRAINT `stage_definitions_definitionId_fkey` FOREIGN KEY (`definitionId`) REFERENCES `workflow_definitions`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `workflows` ADD CONSTRAINT `workflows_sopId_fkey` FOREIGN KEY (`sopId`) REFERENCES `sops`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `workflows` ADD CONSTRAINT `workflows_versionId_fkey` FOREIGN KEY (`versionId`) REFERENCES `sop_versions`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `workflows` ADD CONSTRAINT `workflows_definitionId_fkey` FOREIGN KEY (`definitionId`) REFERENCES `workflow_definitions`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `workflows` ADD CONSTRAINT `workflows_cancelRequestedById_fkey` FOREIGN KEY (`cancelRequestedById`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `workflows` ADD CONSTRAINT `workflows_workItemId_fkey` FOREIGN KEY (`workItemId`) REFERENCES `work_items`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `workflows` ADD CONSTRAINT `workflows_startedById_fkey` FOREIGN KEY (`startedById`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `stage_tasks` ADD CONSTRAINT `stage_tasks_workflowId_fkey` FOREIGN KEY (`workflowId`) REFERENCES `workflows`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `stage_tasks` ADD CONSTRAINT `stage_tasks_assigneeUserId_fkey` FOREIGN KEY (`assigneeUserId`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `stage_tasks` ADD CONSTRAINT `stage_tasks_completedById_fkey` FOREIGN KEY (`completedById`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `stage_intervals` ADD CONSTRAINT `stage_intervals_stageTaskId_fkey` FOREIGN KEY (`stageTaskId`) REFERENCES `stage_tasks`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `stage_intervals` ADD CONSTRAINT `stage_intervals_startedById_fkey` FOREIGN KEY (`startedById`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `stage_intervals` ADD CONSTRAINT `stage_intervals_endedById_fkey` FOREIGN KEY (`endedById`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `stage_events` ADD CONSTRAINT `stage_events_workflowId_fkey` FOREIGN KEY (`workflowId`) REFERENCES `workflows`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `stage_events` ADD CONSTRAINT `stage_events_stageTaskId_fkey` FOREIGN KEY (`stageTaskId`) REFERENCES `stage_tasks`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `stage_events` ADD CONSTRAINT `stage_events_actorUserId_fkey` FOREIGN KEY (`actorUserId`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
