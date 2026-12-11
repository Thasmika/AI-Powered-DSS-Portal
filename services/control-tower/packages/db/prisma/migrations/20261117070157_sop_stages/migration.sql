-- AlterTable
ALTER TABLE `stage_tasks` ADD COLUMN `details` JSON NULL;

-- AlterTable
ALTER TABLE `stored_files` MODIFY `kind` ENUM('SOP_DOCUMENT', 'EVIDENCE', 'ADDENDUM', 'REFERENCE', 'SIGNATURE') NOT NULL;

-- CreateTable
CREATE TABLE `reviewer_nominations` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `sopId` INTEGER NOT NULL,
    `stageTaskId` INTEGER NOT NULL,
    `reviewerUserId` INTEGER NOT NULL,
    `nominatedById` INTEGER NOT NULL,
    `nominatedAt` DATETIME(3) NOT NULL,
    `response` ENUM('APPROVED', 'APPROVED_WITH_CHANGES', 'REJECTED') NULL,
    `comment` TEXT NULL,
    `respondedAt` DATETIME(3) NULL,
    `removedAt` DATETIME(3) NULL,
    `removedById` INTEGER NULL,

    INDEX `reviewer_nominations_reviewerUserId_removedAt_idx`(`reviewerUserId`, `removedAt`),
    UNIQUE INDEX `reviewer_nominations_stageTaskId_reviewerUserId_key`(`stageTaskId`, `reviewerUserId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `reviewer_nominations` ADD CONSTRAINT `reviewer_nominations_sopId_fkey` FOREIGN KEY (`sopId`) REFERENCES `sops`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `reviewer_nominations` ADD CONSTRAINT `reviewer_nominations_stageTaskId_fkey` FOREIGN KEY (`stageTaskId`) REFERENCES `stage_tasks`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `reviewer_nominations` ADD CONSTRAINT `reviewer_nominations_reviewerUserId_fkey` FOREIGN KEY (`reviewerUserId`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `reviewer_nominations` ADD CONSTRAINT `reviewer_nominations_nominatedById_fkey` FOREIGN KEY (`nominatedById`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `reviewer_nominations` ADD CONSTRAINT `reviewer_nominations_removedById_fkey` FOREIGN KEY (`removedById`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
