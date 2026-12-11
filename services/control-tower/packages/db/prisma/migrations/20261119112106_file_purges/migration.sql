-- AlterTable
ALTER TABLE `stored_files` ADD COLUMN `purgedAt` DATETIME(3) NULL;

-- CreateTable
CREATE TABLE `file_purges` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `beforeDate` DATE NOT NULL,
    `status` ENUM('READY', 'DOWNLOADED', 'DELETED', 'CANCELLED') NOT NULL DEFAULT 'READY',
    `fileCount` INTEGER NOT NULL,
    `totalBytes` BIGINT NOT NULL,
    `backupNote` VARCHAR(500) NULL,
    `createdById` INTEGER NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `downloadedAt` DATETIME(3) NULL,
    `downloadedById` INTEGER NULL,
    `deletedAt` DATETIME(3) NULL,
    `deletedById` INTEGER NULL,

    INDEX `file_purges_createdById_idx`(`createdById`),
    INDEX `file_purges_downloadedById_idx`(`downloadedById`),
    INDEX `file_purges_deletedById_idx`(`deletedById`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `file_purge_items` (
    `purgeId` INTEGER NOT NULL,
    `storedFileId` INTEGER NOT NULL,

    INDEX `file_purge_items_storedFileId_idx`(`storedFileId`),
    PRIMARY KEY (`purgeId`, `storedFileId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `file_purges` ADD CONSTRAINT `file_purges_createdById_fkey` FOREIGN KEY (`createdById`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `file_purges` ADD CONSTRAINT `file_purges_downloadedById_fkey` FOREIGN KEY (`downloadedById`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `file_purges` ADD CONSTRAINT `file_purges_deletedById_fkey` FOREIGN KEY (`deletedById`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `file_purge_items` ADD CONSTRAINT `file_purge_items_purgeId_fkey` FOREIGN KEY (`purgeId`) REFERENCES `file_purges`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `file_purge_items` ADD CONSTRAINT `file_purge_items_storedFileId_fkey` FOREIGN KEY (`storedFileId`) REFERENCES `stored_files`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
